import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";

/**
 * End-to-end coverage for the money-touching rating + refund flows.
 *
 * These tests drive the real Express app against the real Postgres database
 * (the source of truth), mocking only the external boundaries the platform
 * cannot reach from a test: Firebase (auth + the mirrored Firestore docs the
 * mobile UI reads) and the Mercado Pago refund call. Everything in between —
 * route parsing, auth, the booking state machine, the reviews aggregate, the
 * reputation-pricing recompute, and the refund settlement — runs for real.
 */

// --- Mocked external boundaries -------------------------------------------------

// In-memory stand-in for Firestore. Records every mirrored doc so we can assert
// exactly what the mobile app would render (status label, reviewed flag, price).
const { firestore, getDoc } = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();

  function docRef(path: string) {
    return {
      async get() {
        const data = docs.get(path);
        return { exists: data !== undefined, data: () => data };
      },
      async set(value: Record<string, unknown>, options?: { merge?: boolean }) {
        const prev = docs.get(path) ?? {};
        docs.set(path, options?.merge ? { ...prev, ...value } : { ...value });
      },
      collection(sub: string) {
        return collectionRef(`${path}/${sub}`);
      },
    };
  }

  function collectionRef(prefix: string) {
    return {
      doc(id: string) {
        return docRef(`${prefix}/${id}`);
      },
      async add(value: Record<string, unknown>) {
        const id = randomUUID();
        docs.set(`${prefix}/${id}`, value);
        return { id };
      },
    };
  }

  return {
    firestore: {
      collection(name: string) {
        return collectionRef(name);
      },
    },
    getDoc: (path: string) => docs.get(path),
  };
});

vi.mock("../src/lib/firebaseAdmin", () => ({
  // The bearer token IS the caller uid (see authHeader below).
  verifyIdToken: async (token: string) => ({
    uid: token,
    name: `User ${token}`,
    email: `${token}@test.dev`,
  }),
  getAdminFirestore: () => firestore,
  getAdminAuth: () => ({}),
  getFirebaseApp: () => ({}),
  isFirebaseAdminConfigured: () => true,
}));

// Never hit Mercado Pago: capture the refund call and return a fake refund id.
const { refundMock } = vi.hoisted(() => ({
  refundMock: vi.fn(async () => "refund-test-id"),
}));
vi.mock("../src/lib/payments", async (orig) => ({
  ...(await orig<typeof import("../src/lib/payments")>()),
  refundSellerPayment: refundMock,
}));

// The teacher always has a usable connected seller account.
vi.mock("../src/lib/teacherAccounts", async (orig) => ({
  ...(await orig<typeof import("../src/lib/teacherAccounts")>()),
  getValidSellerAccessToken: async () => "seller-access-token",
  getSellerContext: async () => ({
    accessToken: "seller-access-token",
    mpUserId: "mp-seller-1",
  }),
}));

// Imported AFTER the mocks are registered (vi.mock is hoisted, so this is safe).
const { default: app } = await import("../src/app");
const { MAX_TEACHER_RATINGS_BATCH } = await import("../src/lib/reviews");
// The pricing lib both UIs use to turn a rating into a displayed price. Driving
// it here proves the list card and the detail page render the same number.
const { calculatePriceReais } = await import("@workspace/pricing");
const { db, bookingsTable, paymentsTable, reviewsTable, eq } = await import(
  "@workspace/db"
);
const { pool } = await import("@workspace/db");

// --- Helpers --------------------------------------------------------------------

const authHeader = (uid: string) => ({ Authorization: `Bearer ${uid}` });

type SeedBookingOptions = {
  status?: string;
  parentId?: string;
  teacherId?: string;
  date?: string;
  time?: string;
  amountCents?: number;
};

// Tracks every id we create so afterEach can clean the shared database.
const createdBookingIds: string[] = [];

async function seedBooking(opts: SeedBookingOptions = {}): Promise<string> {
  const id = randomUUID();
  const amountCents = opts.amountCents ?? 6000;
  const commissionCents = Math.round(amountCents * 0.2);
  await db.insert(bookingsTable).values({
    id,
    parentId: opts.parentId ?? "parent-1",
    parentName: "Responsável Teste",
    teacherId: opts.teacherId ?? "teacher-1",
    teacherName: "Professor Teste",
    subject: "Matemática",
    content: "Equações do segundo grau",
    date: opts.date ?? "2099-01-01",
    time: opts.time ?? "10:00",
    currency: "brl",
    amountCents,
    commissionCents,
    teacherAmountCents: amountCents - commissionCents,
    status: opts.status ?? "completed",
  });
  createdBookingIds.push(id);
  return id;
}

async function seedApprovedPayment(
  bookingId: string,
  teacherId: string,
  parentId: string,
): Promise<string> {
  const id = randomUUID();
  await db.insert(paymentsTable).values({
    id,
    bookingId,
    parentId,
    teacherId,
    sellerMpUserId: "mp-seller-1",
    currency: "brl",
    amountCents: 6000,
    commissionCents: 1200,
    teacherAmountCents: 4800,
    status: "approved",
    mpPaymentId: `mp-pay-${id}`,
  });
  return id;
}

afterEach(async () => {
  refundMock.mockClear();
  for (const id of createdBookingIds) {
    await db.delete(reviewsTable).where(eq(reviewsTable.bookingId, id));
    await db.delete(paymentsTable).where(eq(paymentsTable.bookingId, id));
    await db.delete(bookingsTable).where(eq(bookingsTable.id, id));
  }
  createdBookingIds.length = 0;
});

afterAll(async () => {
  await pool.end();
});

// --- Tests ----------------------------------------------------------------------

describe("Rating flow — POST /api/bookings/:id/review", () => {
  it("records a parent's review of a completed lesson and mirrors the new rating + price", async () => {
    const teacherId = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({
      status: "completed",
      teacherId,
      parentId,
    });

    const res = await request(app)
      .post(`/api/bookings/${bookingId}/review`)
      .set(authHeader(parentId))
      .send({ rating: 5, comment: "Excelente aula!" });

    expect(res.status).toBe(200);
    expect(res.body.ratingAvg).toBe(5);
    expect(res.body.reviewCount).toBe(1);
    expect(res.body.review.rating).toBe(5);
    expect(res.body.review.comment).toBe("Excelente aula!");

    // The review is persisted in Postgres (the source of truth).
    const stored = await db
      .select()
      .from(reviewsTable)
      .where(eq(reviewsTable.bookingId, bookingId));
    expect(stored).toHaveLength(1);
    expect(stored[0].rating).toBe(5);

    // The safe aggregate + reputation price are mirrored to Firestore for the UI.
    // A 5.0 average crosses the top band (+25%): R$60 -> R$75.
    const mirrored = getDoc(`teachers/${teacherId}`);
    expect(mirrored).toMatchObject({
      rating: 5,
      reviewCount: 1,
      pricePerHour: 75,
    });
    // The booking doc is flagged reviewed so the app hides the review prompt.
    expect(getDoc(`bookings/${bookingId}`)).toMatchObject({
      reviewed: true,
      rating: 5,
    });
  });

  it("rejects a second review for the same booking (409)", async () => {
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({ status: "completed", parentId });

    const first = await request(app)
      .post(`/api/bookings/${bookingId}/review`)
      .set(authHeader(parentId))
      .send({ rating: 4 });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post(`/api/bookings/${bookingId}/review`)
      .set(authHeader(parentId))
      .send({ rating: 1 });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("Esta aula já foi avaliada.");

    // The duplicate must not have been stored.
    const stored = await db
      .select()
      .from(reviewsTable)
      .where(eq(reviewsTable.bookingId, bookingId));
    expect(stored).toHaveLength(1);
    expect(stored[0].rating).toBe(4);
  });

  it("rejects a review on a lesson that is not completed (409)", async () => {
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({ status: "confirmed", parentId });

    const res = await request(app)
      .post(`/api/bookings/${bookingId}/review`)
      .set(authHeader(parentId))
      .send({ rating: 5 });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Só é possível avaliar uma aula concluída.");

    const stored = await db
      .select()
      .from(reviewsTable)
      .where(eq(reviewsTable.bookingId, bookingId));
    expect(stored).toHaveLength(0);
  });

  it("rejects a review from someone who is not the booking's parent (403)", async () => {
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({ status: "completed", parentId });

    const res = await request(app)
      .post(`/api/bookings/${bookingId}/review`)
      .set(authHeader(`intruder-${randomUUID()}`))
      .send({ rating: 5 });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Apenas o responsável pode avaliar a aula.");
  });

  it("moves the teacher's reputation price as the average rating crosses a band", async () => {
    const teacherId = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;

    // First completed lesson rated 4 -> average 4.0 -> still the base price.
    const firstBooking = await seedBooking({
      status: "completed",
      teacherId,
      parentId,
      date: "2099-02-01",
    });
    const firstRes = await request(app)
      .post(`/api/bookings/${firstBooking}/review`)
      .set(authHeader(parentId))
      .send({ rating: 4 });
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.ratingAvg).toBe(4);
    expect(getDoc(`teachers/${teacherId}`)).toMatchObject({ pricePerHour: 60 });

    // Second completed lesson rated 5 -> average 4.5 -> +15% band -> R$69.
    const secondBooking = await seedBooking({
      status: "completed",
      teacherId,
      parentId,
      date: "2099-02-02",
    });
    const secondRes = await request(app)
      .post(`/api/bookings/${secondBooking}/review`)
      .set(authHeader(parentId))
      .send({ rating: 5 });
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.ratingAvg).toBe(4.5);
    expect(secondRes.body.reviewCount).toBe(2);
    expect(getDoc(`teachers/${teacherId}`)).toMatchObject({
      rating: 4.5,
      reviewCount: 2,
      pricePerHour: 69,
    });
  });
});

describe("Batch ratings — GET /api/teachers/ratings", () => {
  it("returns aggregates for many teachers in one request", async () => {
    const teacherA = `teacher-${randomUUID()}`;
    const teacherB = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;

    const bookingA = await seedBooking({
      status: "completed",
      teacherId: teacherA,
      parentId,
    });
    await request(app)
      .post(`/api/bookings/${bookingA}/review`)
      .set(authHeader(parentId))
      .send({ rating: 5 });

    const res = await request(app)
      .get(`/api/teachers/ratings`)
      .query({ ids: `${teacherA},${teacherB}` })
      .set(authHeader(parentId));

    expect(res.status).toBe(200);
    const byId = new Map<string, { ratingAvg: number; reviewCount: number }>(
      res.body.ratings.map((r: { teacherId: string; ratingAvg: number; reviewCount: number }) => [
        r.teacherId,
        { ratingAvg: r.ratingAvg, reviewCount: r.reviewCount },
      ]),
    );
    expect(byId.get(teacherA)).toEqual({ ratingAvg: 5, reviewCount: 1 });
    // A teacher with no reviews is simply absent (caller defaults to zero).
    expect(byId.has(teacherB)).toBe(false);
  });

  it("rejects an oversized id list rather than running an unbounded query (400)", async () => {
    const parentId = `parent-${randomUUID()}`;
    const ids = Array.from(
      { length: MAX_TEACHER_RATINGS_BATCH + 1 },
      () => `teacher-${randomUUID()}`,
    ).join(",");

    const res = await request(app)
      .get(`/api/teachers/ratings`)
      .query({ ids })
      .set(authHeader(parentId));

    expect(res.status).toBe(400);
    expect(res.body.error).toContain(String(MAX_TEACHER_RATINGS_BATCH));
  });

  it("accepts a request exactly at the cap", async () => {
    const parentId = `parent-${randomUUID()}`;
    const ids = Array.from(
      { length: MAX_TEACHER_RATINGS_BATCH },
      () => `teacher-${randomUUID()}`,
    ).join(",");

    const res = await request(app)
      .get(`/api/teachers/ratings`)
      .query({ ids })
      .set(authHeader(parentId));

    expect(res.status).toBe(200);
    expect(res.body.ratings).toEqual([]);
  });
});

describe("Price parity — list vs detail never disagree after a rating", () => {
  // Records `count` completed lessons for one teacher and rates each one, so the
  // teacher ends up with a real, non-base reputation average (and price).
  async function seedRatedTeacher(
    ratings: number[],
  ): Promise<{ teacherId: string; parentId: string }> {
    const teacherId = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;
    for (let i = 0; i < ratings.length; i++) {
      const bookingId = await seedBooking({
        status: "completed",
        teacherId,
        parentId,
        date: `2099-03-${String(i + 1).padStart(2, "0")}`,
      });
      const res = await request(app)
        .post(`/api/bookings/${bookingId}/review`)
        .set(authHeader(parentId))
        .send({ rating: ratings[i] });
      expect(res.status).toBe(200);
    }
    return { teacherId, parentId };
  }

  it("batch ratings and single reviews return the same ratingAvg/reviewCount", async () => {
    // Two 4s and a 5 -> average 4.33 -> crosses the +10% band (so it is NOT the
    // base price; a regression to the Firestore mirror would show a different
    // number on one of the two surfaces).
    const { teacherId, parentId } = await seedRatedTeacher([4, 4, 5]);

    const batchRes = await request(app)
      .get(`/api/teachers/ratings`)
      .query({ ids: teacherId })
      .set(authHeader(parentId));
    expect(batchRes.status).toBe(200);
    const batch = (batchRes.body.ratings as Array<{
      teacherId: string;
      ratingAvg: number;
      reviewCount: number;
    }>).find((r) => r.teacherId === teacherId);
    expect(batch).toBeDefined();

    const singleRes = await request(app)
      .get(`/api/teachers/${teacherId}/reviews`)
      .set(authHeader(parentId));
    expect(singleRes.status).toBe(200);

    // The two endpoints that feed the marketplace card and the detail hero must
    // report the identical authoritative aggregate.
    expect(batch!.ratingAvg).toBe(singleRes.body.ratingAvg);
    expect(batch!.reviewCount).toBe(singleRes.body.reviewCount);
    expect(batch!.ratingAvg).toBe(4.33);
    expect(batch!.reviewCount).toBe(3);
  });

  it("the marketplace card price matches the teacher detail price for a teacher with reviews", async () => {
    const { teacherId, parentId } = await seedRatedTeacher([5, 4]); // avg 4.5

    const batchRes = await request(app)
      .get(`/api/teachers/ratings`)
      .query({ ids: teacherId })
      .set(authHeader(parentId));
    const listRating = (batchRes.body.ratings as Array<{
      teacherId: string;
      ratingAvg: number;
    }>).find((r) => r.teacherId === teacherId)!.ratingAvg;

    const singleRes = await request(app)
      .get(`/api/teachers/${teacherId}/reviews`)
      .set(authHeader(parentId));
    const detailRating = singleRes.body.ratingAvg as number;

    // Render the price the exact way each screen does (see index.tsx's
    // TeacherCard and teacher/[id].tsx's hero): both call calculatePriceReais on
    // the server aggregate. The displayed prices must be identical.
    const listPrice = calculatePriceReais(listRating);
    const detailPrice = calculatePriceReais(detailRating);
    expect(listPrice).toBe(detailPrice);
    // 4.5 average is the +15% band: R$60 -> R$69, i.e. NOT the R$60 base. This
    // is exactly the "R$60 card that becomes a higher price at checkout" drift
    // the task guards against.
    expect(listPrice).toBe(69);
  });
});

describe("Cancellation + auto-refund — POST /api/lessons/:id/cancel", () => {
  it("auto-refunds a paid lesson and surfaces the refunded state to the UI", async () => {
    const teacherId = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({
      status: "confirmed",
      teacherId,
      parentId,
    });
    const paymentId = await seedApprovedPayment(bookingId, teacherId, parentId);

    const res = await request(app)
      .post(`/api/lessons/${bookingId}/cancel`)
      .set(authHeader(parentId))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("refunded");

    // Mercado Pago was asked to refund, with the deterministic idempotency key.
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(
      "seller-access-token",
      expect.any(String),
      `refund_${bookingId}`,
    );

    // Booking row moved to refunded, attributed to the parent, with the refund id.
    const booking = (
      await db
        .select()
        .from(bookingsTable)
        .where(eq(bookingsTable.id, bookingId))
    )[0];
    expect(booking.status).toBe("refunded");
    expect(booking.cancelledBy).toBe("parent");
    expect(booking.mpRefundId).toBe("refund-test-id");

    // Payment row settled as refunded.
    const payment = (
      await db
        .select()
        .from(paymentsTable)
        .where(eq(paymentsTable.id, paymentId))
    )[0];
    expect(payment.status).toBe("refunded");
    expect(payment.mpRefundId).toBe("refund-test-id");

    // The mirrored doc the mobile app reads shows the cancelled/refunded state
    // (rendered as "Reembolsada" + the refund note in bookings.tsx).
    expect(getDoc(`bookings/${bookingId}`)).toMatchObject({
      status: "refunded",
    });
  });

  it("cancels an unpaid draft as 'Cancelada' without issuing a refund", async () => {
    const teacherId = `teacher-${randomUUID()}`;
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({
      status: "awaiting_payment",
      teacherId,
      parentId,
    });

    const res = await request(app)
      .post(`/api/lessons/${bookingId}/cancel`)
      .set(authHeader(parentId))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cancelled");

    // No money existed, so no refund was attempted.
    expect(refundMock).not.toHaveBeenCalled();

    const booking = (
      await db
        .select()
        .from(bookingsTable)
        .where(eq(bookingsTable.id, bookingId))
    )[0];
    expect(booking.status).toBe("cancelled");
    expect(booking.cancelledBy).toBe("parent");
  });

  it("refuses to cancel a completed lesson (409)", async () => {
    const parentId = `parent-${randomUUID()}`;
    const bookingId = await seedBooking({ status: "completed", parentId });

    const res = await request(app)
      .post(`/api/lessons/${bookingId}/cancel`)
      .set(authHeader(parentId))
      .send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Uma aula concluída não pode ser cancelada.");
    expect(refundMock).not.toHaveBeenCalled();
  });
});
