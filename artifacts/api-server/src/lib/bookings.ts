import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { FieldValue } from "firebase-admin/firestore";
import {
  db,
  bookingsTable,
  paymentsTable,
  ACTIVE_BOOKING_STATUSES,
  eq,
  and,
  inArray,
  type BookingRow,
  type PaymentRow,
} from "@workspace/db";
import { Preference } from "mercadopago";
import { calculatePriceCents } from "@workspace/pricing";
import { getSellerMpClient, getCommissionRate } from "./mercadoPagoClient";
import { getAdminFirestore } from "./firebaseAdmin";
import { getPublicOrigin } from "./origin";
import { getSellerContext, getValidSellerAccessToken } from "./teacherAccounts";
import { logPaymentEvent, refundSellerPayment } from "./payments";
import { getTeacherRating } from "./reviews";

/** Minimum chargeable lesson amount (R$1,00). */
const MIN_AMOUNT_CENTS = 100;

const WEEKDAY_NAMES = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];

/** Error carrying an HTTP status so routes can map failures to responses. */
export class BookingError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "BookingError";
  }
}

type AvailabilitySlot = { start: string; end: string };
type DayAvailability = {
  day: string;
  active: boolean;
  slots: AvailabilitySlot[];
};

/** Port of the client slot generator: one-hour slots within each window. */
function generateTimeSlots(slots: AvailabilitySlot[]): string[] {
  const times: string[] = [];
  for (const slot of slots) {
    const [startH, startM] = slot.start.split(":").map(Number);
    const [endH, endM] = slot.end.split(":").map(Number);
    let current = startH * 60 + startM;
    const end = endH * 60 + endM;
    while (current + 60 <= end) {
      const h = Math.floor(current / 60)
        .toString()
        .padStart(2, "0");
      const m = (current % 60).toString().padStart(2, "0");
      times.push(`${h}:${m}`);
      current += 60;
    }
  }
  return times;
}

/**
 * Splits a gross lesson amount (integer cents) into the platform commission and
 * the teacher's net. The gross amount itself is set by the reputation pricing
 * engine, never by a client-supplied value.
 */
function computeAmounts(amountCents: number, commissionRate: number) {
  const commissionCents = Math.round(amountCents * commissionRate);
  const teacherAmountCents = amountCents - commissionCents;
  return { amountCents, commissionCents, teacherAmountCents };
}

/** Converts integer cents to a 2-decimal currency value for Mercado Pago. */
function toReais(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}

export type CreateBookingParams = {
  parentId: string;
  parentNameFromToken?: string;
  parentEmail?: string;
  teacherId: string;
  subject: string;
  content: string;
  notes?: string;
  date: string;
  time: string;
};

export type CreateBookingResult = {
  initPoint: string;
  bookingId: string;
  paymentId: string;
};

/**
 * Validates a booking request, persists a pending (`awaiting_payment`) booking
 * draft + payment row in Postgres, and creates a Mercado Pago Checkout Pro
 * preference using the SELLER's access token with a `marketplace_fee` (immediate
 * split). The booking only becomes visible to the teacher once the payment is
 * approved (handled by the webhook).
 */
export async function createBookingPayment(
  params: CreateBookingParams,
): Promise<CreateBookingResult> {
  const { parentId, teacherId, subject, content, notes, date, time } = params;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new BookingError(400, "Data inválida.");
  }

  const firestore = getAdminFirestore();

  // Teacher profile (price, name, subjects, availability) lives in Firestore.
  const teacherSnap = await firestore.collection("teachers").doc(teacherId).get();
  if (!teacherSnap.exists) {
    throw new BookingError(404, "Professor não encontrado.");
  }
  const teacherData = teacherSnap.data() ?? {};
  const teacherName = (teacherData.name as string | undefined) ?? "Professor";
  const subjects = Array.isArray(teacherData.subjects)
    ? (teacherData.subjects as string[])
    : [];
  const availability = Array.isArray(teacherData.availability)
    ? (teacherData.availability as DayAvailability[])
    : [];

  if (!subjects.includes(subject)) {
    throw new BookingError(400, "Matéria indisponível para este professor.");
  }

  // Payment gate: only teachers who linked their Mercado Pago account can be
  // booked. Resolving the seller context also yields a valid access token.
  const seller = await getSellerContext(teacherId);
  if (!seller) {
    throw new BookingError(
      409,
      "Este professor ainda não conectou uma conta de pagamento.",
    );
  }

  // Slot validation against the teacher's availability.
  const parsedDate = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new BookingError(400, "Data inválida.");
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (parsedDate.getTime() < today.getTime()) {
    throw new BookingError(400, "A data selecionada já passou.");
  }
  const weekday = WEEKDAY_NAMES[parsedDate.getDay()];
  const dayData = availability.find((d) => d.day === weekday && d.active);
  const slots = dayData ? generateTimeSlots(dayData.slots) : [];
  if (!slots.includes(time)) {
    throw new BookingError(409, "Horário indisponível para este professor.");
  }

  // Reject obviously-taken slots early. The partial unique index is the real
  // guard against races (the webhook refunds the loser).
  const clashing = await db
    .select({ id: bookingsTable.id })
    .from(bookingsTable)
    .where(
      and(
        eq(bookingsTable.teacherId, teacherId),
        eq(bookingsTable.date, date),
        eq(bookingsTable.time, time),
        inArray(bookingsTable.status, [...ACTIVE_BOOKING_STATUSES]),
      ),
    )
    .limit(1);
  if (clashing.length > 0) {
    throw new BookingError(409, "Este horário já foi reservado.");
  }

  // Price is SERVER-AUTHORITATIVE: derived from the teacher's server-side rating
  // aggregate via the shared pricing engine. The client cannot influence it.
  const { ratingAvg } = await getTeacherRating(teacherId);
  const { amountCents, commissionCents, teacherAmountCents } = computeAmounts(
    calculatePriceCents(ratingAvg),
    getCommissionRate(),
  );
  if (amountCents < MIN_AMOUNT_CENTS) {
    throw new BookingError(400, "Valor da aula abaixo do mínimo permitido.");
  }

  // Parent display name from Firestore (fallback to token / generic label).
  let parentName = params.parentNameFromToken ?? "Responsável";
  try {
    const parentSnap = await firestore.collection("users").doc(parentId).get();
    const name = parentSnap.exists
      ? (parentSnap.data()?.name as string | undefined)
      : undefined;
    if (name) {
      parentName = name;
    }
  } catch {
    // Best-effort; the display name is non-critical.
  }

  const bookingId = randomUUID();
  const paymentId = randomUUID();

  await db.insert(bookingsTable).values({
    id: bookingId,
    parentId,
    parentName,
    teacherId,
    teacherName,
    subject,
    content,
    notes: notes ?? null,
    date,
    time,
    currency: "brl",
    amountCents,
    commissionCents,
    teacherAmountCents,
    status: "awaiting_payment",
  });

  await db.insert(paymentsTable).values({
    id: paymentId,
    bookingId,
    parentId,
    teacherId,
    sellerMpUserId: seller.mpUserId,
    currency: "brl",
    amountCents,
    commissionCents,
    teacherAmountCents,
    status: "pending",
  });

  const origin = getPublicOrigin();

  try {
    const preference = new Preference(getSellerMpClient(seller.accessToken));
    const result = await preference.create({
      body: {
        items: [
          {
            id: bookingId,
            title: `Aula de ${subject}`,
            description: `Com ${teacherName} • ${date} às ${time}`,
            category_id: "services",
            quantity: 1,
            currency_id: "BRL",
            unit_price: toReais(amountCents),
          },
        ],
        marketplace_fee: toReais(commissionCents),
        external_reference: paymentId,
        metadata: {
          booking_id: bookingId,
          payment_id: paymentId,
          parent_id: parentId,
          teacher_id: teacherId,
        },
        ...(params.parentEmail
          ? { payer: { email: params.parentEmail } }
          : {}),
        back_urls: {
          success: `${origin}/api/bookings/checkout/return?status=success`,
          failure: `${origin}/api/bookings/checkout/return?status=failure`,
          pending: `${origin}/api/bookings/checkout/return?status=pending`,
        },
        auto_return: "approved",
        notification_url: `${origin}/api/webhook/mercadopago`,
        statement_descriptor: "CAINAPROVA",
      },
      requestOptions: { idempotencyKey: `pref_${bookingId}` },
    });

    const initPoint = result.init_point;
    const preferenceId = result.id ?? null;
    if (!initPoint) {
      throw new BookingError(502, "Falha ao criar o checkout de pagamento.");
    }

    await db
      .update(bookingsTable)
      .set({ mpPreferenceId: preferenceId })
      .where(eq(bookingsTable.id, bookingId));
    await db
      .update(paymentsTable)
      .set({ mpPreferenceId: preferenceId })
      .where(eq(paymentsTable.id, paymentId));

    await logPaymentEvent({
      paymentId,
      bookingId,
      eventType: "preference_created",
      mpResourceId: preferenceId,
      status: "pending",
    });

    return { initPoint, bookingId, paymentId };
  } catch (err) {
    // Roll back the pending rows so the slot isn't left half-claimed.
    await db.delete(paymentsTable).where(eq(paymentsTable.id, paymentId));
    await db.delete(bookingsTable).where(eq(bookingsTable.id, bookingId));
    throw err;
  }
}

/**
 * Mirrors the safe subset of a booking to Firestore (`bookings/{id}`) so the app
 * can read it in realtime. Postgres remains the source of truth; clients never
 * write to these docs (enforced by Firestore rules).
 */
export async function mirrorBookingToFirestore(b: BookingRow): Promise<void> {
  await getAdminFirestore()
    .collection("bookings")
    .doc(b.id)
    .set(
      {
        id: b.id,
        parentId: b.parentId,
        parentName: b.parentName,
        teacherId: b.teacherId,
        teacherName: b.teacherName,
        subject: b.subject,
        content: b.content,
        notes: b.notes ?? null,
        date: b.date,
        time: b.time,
        status: b.status,
        currency: b.currency,
        amountCents: b.amountCents,
        meetLink: b.meetLink ?? null,
        cancelledBy: b.cancelledBy ?? null,
        createdAt:
          b.createdAt instanceof Date ? b.createdAt.getTime() : Date.now(),
        updatedAt: Date.now(),
      },
      { merge: true },
    );
}

const MEET_CHARS = "abcdefghijklmnopqrstuvwxyz";

function meetSegment(len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    s += MEET_CHARS[Math.floor(Math.random() * MEET_CHARS.length)];
  }
  return s;
}

function generateMeetLink(): string {
  return `https://meet.google.com/${meetSegment(3)}-${meetSegment(4)}-${meetSegment(3)}`;
}

function lessonDateLabel(b: BookingRow): string {
  return b.date
    ? new Date(`${b.date}T00:00`).toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    : "";
}

/** Posts the system "lesson confirmed" message into the booking's chat thread. */
async function postSystemChatMessage(
  b: BookingRow,
  meetLink: string,
): Promise<void> {
  const dateLabel = lessonDateLabel(b);
  const timeLabel = b.time ? ` às ${b.time}` : "";
  await getAdminFirestore()
    .collection("chats")
    .doc(b.id)
    .collection("messages")
    .add({
      senderId: "system",
      senderName: "Sistema",
      text: `Aula de ${b.subject} confirmada para ${dateLabel}${timeLabel}. Use o link abaixo para entrar na aula:`,
      isSystem: true,
      meetLink,
      createdAt: FieldValue.serverTimestamp(),
    });
}

/** Notifies the teacher (via the chat thread) that a paid booking awaits them. */
async function postBookingRequestedMessage(b: BookingRow): Promise<void> {
  const dateLabel = lessonDateLabel(b);
  const timeLabel = b.time ? ` às ${b.time}` : "";
  await getAdminFirestore()
    .collection("chats")
    .doc(b.id)
    .collection("messages")
    .add({
      senderId: "system",
      senderName: "Sistema",
      text: `Novo pedido de aula de ${b.subject} para ${dateLabel}${timeLabel}. O pagamento foi confirmado — aceite ou recuse no app.`,
      isSystem: true,
      createdAt: FieldValue.serverTimestamp(),
    });
}

export type BookingActionOutcome = {
  id: string;
  status: string;
  meetLink: string | null;
};

async function loadBooking(bookingId: string): Promise<BookingRow> {
  const rows = await db
    .select()
    .from(bookingsTable)
    .where(eq(bookingsTable.id, bookingId))
    .limit(1);
  const booking = rows[0];
  if (!booking) {
    throw new BookingError(404, "Agendamento não encontrado.");
  }
  return booking;
}

async function loadOwnedBooking(
  bookingId: string,
  teacherId: string,
): Promise<BookingRow> {
  const booking = await loadBooking(bookingId);
  if (booking.teacherId !== teacherId) {
    throw new BookingError(403, "Você não pode alterar este agendamento.");
  }
  return booking;
}

/**
 * Atomically refunds a booking and moves it to `refunded`, race-safe against
 * accept/complete.
 *
 * Ordering is deliberate. Every check that can fail WITHOUT moving money — finding
 * the approved payment and resolving the teacher's Mercado Pago token — runs
 * BEFORE the state claim, so such failures leave the booking untouched and the
 * caller surfaces a clean error. The status is then claimed via a compare-and-set
 * (`refunded` WHERE id AND status IN refundableStatuses); a 0-row result means
 * another transition (accept/complete, which use their own conditional updates)
 * won the race, so no refund is issued and we return null. Once the claim wins we
 * attempt the Mercado Pago refund, and from that point we NEVER roll the booking
 * back to an active status: a downstream persistence/mirror failure (or an
 * ambiguous MP timeout) must not re-open a booking whose money may already be
 * returned — that could let a refunded lesson still be accepted/completed.
 * Returns the refunded booking row, or null when not in a refundable status.
 */
async function claimAndRefundBooking(
  booking: BookingRow,
  refundableStatuses: string[],
  cancelledBy: "parent" | "teacher" | "system" | null,
  log: Logger,
): Promise<BookingRow | null> {
  // Pre-flight (no money moved yet): locate the approved payment + seller token.
  const payment =
    (
      await db
        .select()
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.bookingId, booking.id),
            eq(paymentsTable.status, "approved"),
          ),
        )
        .limit(1)
    )[0] ?? null;
  const mpPaymentId = payment?.mpPaymentId ?? booking.mpPaymentId ?? null;

  let sellerToken: string | null = null;
  if (mpPaymentId) {
    sellerToken = await getValidSellerAccessToken(booking.teacherId);
    if (!sellerToken) {
      throw new BookingError(
        409,
        "Não foi possível processar o reembolso (conta do professor indisponível).",
      );
    }
  }

  // Claim the state transition before moving any money.
  const claimed = await db
    .update(bookingsTable)
    .set({
      status: "refunded",
      ...(cancelledBy ? { cancelledBy, cancelledAt: new Date() } : {}),
      refundedAt: new Date(),
    })
    .where(
      and(
        eq(bookingsTable.id, booking.id),
        inArray(bookingsTable.status, refundableStatuses),
      ),
    )
    .returning();
  if (claimed.length === 0) {
    return null;
  }

  // Nothing was actually paid → no money to move; finalize the refunded state.
  if (!mpPaymentId || !sellerToken) {
    await mirrorBookingToFirestore(claimed[0]);
    return claimed[0];
  }

  // External refund attempted — from here the booking stays `refunded` even on a
  // downstream failure. A failed MP call surfaces to the caller; the booking is
  // left claimed and is healed on retry via repairRefundIfStranded.
  return settleBookingRefund(claimed[0], payment, mpPaymentId, sellerToken, log);
}

/**
 * Issues the (idempotent) Mercado Pago refund for a booking already claimed as
 * `refunded`, then settles local state: marks the approved payment row refunded,
 * records mpRefundId, logs the event, and mirrors. Safe to call repeatedly — the
 * `refund_<id>` idempotency key dedupes the MP call and the payment-row update is
 * conditional on `approved`, so a repeat call neither double-refunds nor
 * double-logs. Returns the refunded booking row.
 */
async function settleBookingRefund(
  booking: BookingRow,
  payment: PaymentRow | null,
  mpPaymentId: string,
  sellerToken: string,
  log: Logger,
): Promise<BookingRow> {
  const refundId = await refundSellerPayment(
    sellerToken,
    mpPaymentId,
    `refund_${booking.id}`,
  );

  let settled = !payment;
  if (payment) {
    const settledRows = await db
      .update(paymentsTable)
      .set({ status: "refunded", mpRefundId: refundId, refundedAt: new Date() })
      .where(
        and(
          eq(paymentsTable.id, payment.id),
          eq(paymentsTable.status, "approved"),
        ),
      )
      .returning();
    settled = settledRows.length > 0;
  }
  if (settled) {
    await logPaymentEvent({
      paymentId: payment?.id ?? null,
      bookingId: booking.id,
      eventType: "refund",
      mpResourceId: mpPaymentId,
      status: "refunded",
      detail: { refundId },
    });
  }

  const finalRows = await db
    .update(bookingsTable)
    .set({ mpRefundId: refundId ?? booking.mpRefundId })
    .where(eq(bookingsTable.id, booking.id))
    .returning();
  const final = finalRows[0] ?? booking;
  await mirrorBookingToFirestore(final);
  log.info({ bookingId: booking.id, refundId }, "Booking refund settled");
  return final;
}

/**
 * Heals a booking that is already `refunded` locally but whose money may never
 * have actually been returned — e.g. refundSellerPayment failed after the state
 * claim. If an `approved` payment still exists, re-attempts the idempotent refund
 * and settles local rows. No-op (returns false) when there is nothing left to
 * refund. Throws 409 when the teacher's MP account is unavailable so the stranded
 * state surfaces rather than silently persisting. Invoked from the refund
 * entrypoints whenever they observe an already-`refunded` booking.
 */
async function repairRefundIfStranded(
  booking: BookingRow,
  log: Logger,
): Promise<boolean> {
  const payment =
    (
      await db
        .select()
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.bookingId, booking.id),
            eq(paymentsTable.status, "approved"),
          ),
        )
        .limit(1)
    )[0] ?? null;
  if (!payment) {
    return false;
  }
  const mpPaymentId = payment.mpPaymentId ?? booking.mpPaymentId ?? null;
  if (!mpPaymentId) {
    return false;
  }
  const sellerToken = await getValidSellerAccessToken(booking.teacherId);
  if (!sellerToken) {
    throw new BookingError(
      409,
      "Não foi possível processar o reembolso (conta do professor indisponível).",
    );
  }
  await settleBookingRefund(booking, payment, mpPaymentId, sellerToken, log);
  log.warn(
    { bookingId: booking.id },
    "Repaired stranded refund (money was not returned on the first attempt)",
  );
  return true;
}

/**
 * Refund a payment Mercado Pago approved for a booking the user had already
 * cancelled in-app (a "cancelled draft"): money was captured for an aula that no
 * longer exists. Idempotent via the `refund_cancelled_<bookingId>` key plus a
 * conditional payment-row update (log + refund happen at most once), so it is
 * safe to call from both the initial `cancelled` webhook branch and the
 * stale-transition branch where a concurrent cancel won the race after the
 * webhook read `awaiting_payment`. No-op unless the booking is `cancelled` and
 * the payment has not already been refunded.
 */
async function refundCancelledDraft(
  booking: BookingRow,
  payment: PaymentRow,
  mpPaymentId: string,
  sellerAccessToken: string,
  log: Logger,
): Promise<void> {
  if (
    booking.status !== "cancelled" ||
    payment.status === "refunded" ||
    payment.status === "conflict_refunded"
  ) {
    return;
  }
  const refundId = await refundSellerPayment(
    sellerAccessToken,
    mpPaymentId,
    `refund_cancelled_${booking.id}`,
  );
  const settledRows = await db
    .update(paymentsTable)
    .set({
      status: "refunded",
      mpPaymentId,
      mpRefundId: refundId,
      approvedAt: payment.approvedAt ?? new Date(),
      refundedAt: new Date(),
    })
    .where(
      and(
        eq(paymentsTable.id, payment.id),
        inArray(paymentsTable.status, ["pending", "approved"]),
      ),
    )
    .returning();
  if (settledRows.length > 0) {
    await logPaymentEvent({
      paymentId: payment.id,
      bookingId: booking.id,
      eventType: "cancelled_draft_refund",
      mpResourceId: mpPaymentId,
      status: "refunded",
      detail: { refundId },
    });
  }
  const reloaded = await db
    .update(bookingsTable)
    .set({
      status: "refunded",
      mpPaymentId,
      mpRefundId: refundId,
      refundedAt: new Date(),
    })
    .where(
      and(
        eq(bookingsTable.id, booking.id),
        eq(bookingsTable.status, "cancelled"),
      ),
    )
    .returning();
  if (reloaded[0]) {
    await mirrorBookingToFirestore(reloaded[0]);
  }
  log.warn(
    { bookingId: booking.id },
    "Payment approved for a cancelled draft; refunded the student",
  );
}

/**
 * Webhook: idempotently transitions a paid booking from `awaiting_payment` to
 * `awaiting_teacher_confirmation`. If the slot is already taken (partial unique
 * index violation), the payment is refunded and the booking marked `refunded`.
 */
export async function handleApprovedPayment(opts: {
  paymentRowId: string;
  mpPaymentId: string;
  sellerAccessToken: string;
  mpMerchantOrderId?: string | null;
  log: Logger;
}): Promise<void> {
  const { paymentRowId, mpPaymentId, sellerAccessToken, log } = opts;

  const payRows = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, paymentRowId))
    .limit(1);
  const payment = payRows[0];
  if (!payment) {
    log.warn({ paymentRowId }, "Approved webhook for unknown payment; ignoring");
    return;
  }

  const booking = (
    await db
      .select()
      .from(bookingsTable)
      .where(eq(bookingsTable.id, payment.bookingId))
      .limit(1)
  )[0];
  if (!booking) {
    log.warn(
      { bookingId: payment.bookingId },
      "Approved payment for unknown booking; ignoring",
    );
    return;
  }

  if (booking.status !== "awaiting_payment") {
    // Idempotent redelivery on an active paid booking: mark the payment approved
    // if it lagged, and re-mirror to Firestore so a prior delivery that
    // transitioned the DB but failed to mirror self-heals. The teacher was
    // already notified on the first transition, so we do not re-notify.
    if (
      booking.status === "awaiting_teacher_confirmation" ||
      booking.status === "confirmed"
    ) {
      if (payment.status === "pending") {
        await db
          .update(paymentsTable)
          .set({ status: "approved", mpPaymentId, approvedAt: new Date() })
          .where(
            and(
              eq(paymentsTable.id, payment.id),
              eq(paymentsTable.status, "pending"),
            ),
          );
      }
      await mirrorBookingToFirestore(booking);
      return;
    }

    // The draft was cancelled in-app but the checkout still completed, so money
    // was captured for a booking that no longer exists. Refund the student. The
    // refund runs first; a failure throws (→ 500 → MP retry) and the idempotency
    // key keeps the retry safe.
    if (booking.status === "cancelled") {
      await refundCancelledDraft(
        booking,
        payment,
        mpPaymentId,
        sellerAccessToken,
        log,
      );
      return;
    }

    // Already refunded / completed → nothing to do.
    return;
  }

  // Approve the payment and transition the booking atomically. A slot collision
  // trips the partial unique index and aborts the transaction.
  let transitioned: BookingRow | null = null;
  try {
    transitioned = await db.transaction(async (tx) => {
      await tx
        .update(paymentsTable)
        .set({
          status: "approved",
          mpPaymentId,
          mpMerchantOrderId:
            opts.mpMerchantOrderId ?? payment.mpMerchantOrderId,
          approvedAt: new Date(),
        })
        .where(
          and(
            eq(paymentsTable.id, payment.id),
            eq(paymentsTable.status, "pending"),
          ),
        );
      const rows = await tx
        .update(bookingsTable)
        .set({
          status: "awaiting_teacher_confirmation",
          mpPaymentId,
          mpMerchantOrderId:
            opts.mpMerchantOrderId ?? booking.mpMerchantOrderId,
          paidAt: new Date(),
        })
        .where(
          and(
            eq(bookingsTable.id, booking.id),
            eq(bookingsTable.status, "awaiting_payment"),
          ),
        )
        .returning();
      return rows[0] ?? null;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) {
      throw err;
    }

    // Slot already claimed by another active booking → refund this payment.
    // Refund FIRST and only record `refunded` once the money is actually
    // returned. A refund failure throws (→ 500 → Mercado Pago retries); the
    // idempotency key keeps the retried refund safe.
    log.warn(
      { bookingId: booking.id },
      "Slot conflict on payment approval; refunding the later payment",
    );
    const refundId = await refundSellerPayment(
      sellerAccessToken,
      mpPaymentId,
      `refund_conflict_${booking.id}`,
    );

    await db
      .update(bookingsTable)
      .set({
        status: "refunded",
        mpPaymentId,
        mpRefundId: refundId,
        cancelledBy: "system",
        refundedAt: new Date(),
      })
      .where(eq(bookingsTable.id, booking.id));
    await db
      .update(paymentsTable)
      .set({
        status: "conflict_refunded",
        mpPaymentId,
        mpRefundId: refundId,
        refundedAt: new Date(),
      })
      .where(eq(paymentsTable.id, payment.id));
    await logPaymentEvent({
      paymentId: payment.id,
      bookingId: booking.id,
      eventType: "slot_conflict_refund",
      mpResourceId: mpPaymentId,
      status: "conflict_refunded",
      detail: { refundId },
    });

    const reloaded = await loadBooking(booking.id).catch(() => null);
    if (reloaded) {
      await mirrorBookingToFirestore(reloaded);
    }
    return;
  }

  if (!transitioned) {
    // Either a concurrent delivery won the transition (it owns the mirror +
    // notify), or a concurrent in-app cancel flipped the draft to `cancelled`
    // after we read `awaiting_payment`. In the latter case the transaction above
    // still committed the payment row as `approved`, so money was captured for a
    // cancelled draft and must be refunded. Reload both rows and heal.
    const current = (
      await db
        .select()
        .from(bookingsTable)
        .where(eq(bookingsTable.id, booking.id))
        .limit(1)
    )[0];
    const currentPayment = (
      await db
        .select()
        .from(paymentsTable)
        .where(eq(paymentsTable.id, payment.id))
        .limit(1)
    )[0];
    if (current && currentPayment && current.status === "cancelled") {
      await refundCancelledDraft(
        current,
        currentPayment,
        mpPaymentId,
        sellerAccessToken,
        log,
      );
    }
    return;
  }

  // The mirror is critical: if it throws, the webhook returns 500, Mercado Pago
  // retries, and the idempotent branch above repairs the mirror.
  await mirrorBookingToFirestore(transitioned);
  await postBookingRequestedMessage(transitioned).catch((err) => {
    log.warn({ err, bookingId: booking.id }, "Failed to notify teacher");
  });
  log.info(
    { bookingId: booking.id },
    "Booking paid; awaiting teacher confirmation",
  );
}

/** Webhook: a payment was rejected/cancelled — cancel the draft booking. */
export async function handleRejectedPayment(opts: {
  paymentRowId: string;
  mpPaymentId: string;
  log: Logger;
}): Promise<void> {
  const { paymentRowId, mpPaymentId, log } = opts;
  const payment = (
    await db
      .select()
      .from(paymentsTable)
      .where(eq(paymentsTable.id, paymentRowId))
      .limit(1)
  )[0];
  if (!payment) return;

  if (payment.status === "pending") {
    await db
      .update(paymentsTable)
      .set({ status: "rejected", mpPaymentId })
      .where(
        and(eq(paymentsTable.id, payment.id), eq(paymentsTable.status, "pending")),
      );
  }

  await db
    .update(bookingsTable)
    .set({ status: "cancelled", cancelledBy: "system", cancelledAt: new Date() })
    .where(
      and(
        eq(bookingsTable.id, payment.bookingId),
        eq(bookingsTable.status, "awaiting_payment"),
      ),
    );

  log.info(
    { paymentRowId, bookingId: payment.bookingId },
    "Payment rejected; draft booking cancelled",
  );
}

/** Webhook: a payment was refunded on Mercado Pago — reflect it locally. */
export async function handleRefundedPayment(opts: {
  paymentRowId: string;
  mpPaymentId: string;
  log: Logger;
}): Promise<void> {
  const { paymentRowId, log } = opts;
  const payment = (
    await db
      .select()
      .from(paymentsTable)
      .where(eq(paymentsTable.id, paymentRowId))
      .limit(1)
  )[0];
  if (!payment) return;

  if (payment.status !== "refunded" && payment.status !== "conflict_refunded") {
    await db
      .update(paymentsTable)
      .set({ status: "refunded", refundedAt: new Date() })
      .where(eq(paymentsTable.id, payment.id));
  }

  // Reflect the refund onto the booking atomically: only an active paid booking
  // may be moved to `refunded`. The conditional WHERE prevents a stale read from
  // overwriting a booking that a concurrent completeBooking just set `completed`.
  const updated = await db
    .update(bookingsTable)
    .set({ status: "refunded", refundedAt: new Date() })
    .where(
      and(
        eq(bookingsTable.id, payment.bookingId),
        inArray(bookingsTable.status, [
          "awaiting_payment",
          "awaiting_teacher_confirmation",
          "confirmed",
        ]),
      ),
    )
    .returning();
  if (updated[0]) {
    await mirrorBookingToFirestore(updated[0]);
  }

  log.info({ paymentRowId }, "Payment refunded (webhook)");
}

/**
 * Teacher confirms a paid booking: generates a Meet link, moves the booking to
 * `confirmed`, mirrors it, and posts the system chat message. Idempotent.
 */
export async function acceptBooking(
  bookingId: string,
  teacherId: string,
  log: Logger,
): Promise<BookingActionOutcome> {
  const booking = await loadOwnedBooking(bookingId, teacherId);

  if (booking.status === "confirmed") {
    return {
      id: booking.id,
      status: booking.status,
      meetLink: booking.meetLink ?? null,
    };
  }
  if (booking.status !== "awaiting_teacher_confirmation") {
    throw new BookingError(409, "Este agendamento não pode mais ser confirmado.");
  }

  const meetLink = booking.meetLink ?? generateMeetLink();
  const updated = await db
    .update(bookingsTable)
    .set({ status: "confirmed", meetLink, confirmedAt: new Date() })
    .where(
      and(
        eq(bookingsTable.id, bookingId),
        eq(bookingsTable.status, "awaiting_teacher_confirmation"),
      ),
    )
    .returning();

  if (updated.length === 0) {
    const current = await loadBooking(bookingId);
    return {
      id: bookingId,
      status: current.status,
      meetLink: current.meetLink ?? meetLink,
    };
  }

  await mirrorBookingToFirestore(updated[0]);
  await postSystemChatMessage(updated[0], meetLink).catch((err) => {
    log.warn({ err, bookingId }, "Failed to post system chat message");
  });

  log.info({ bookingId }, "Booking confirmed by teacher");
  return { id: bookingId, status: "confirmed", meetLink };
}

/**
 * Teacher declines a paid booking: refunds the student in full and moves the
 * booking to `refunded`. Idempotent.
 */
export async function declineBooking(
  bookingId: string,
  teacherId: string,
  log: Logger,
): Promise<BookingActionOutcome> {
  const booking = await loadOwnedBooking(bookingId, teacherId);

  if (booking.status === "refunded") {
    await repairRefundIfStranded(booking, log);
    return { id: booking.id, status: booking.status, meetLink: null };
  }
  if (booking.status === "cancelled") {
    return { id: booking.id, status: booking.status, meetLink: null };
  }
  if (booking.status !== "awaiting_teacher_confirmation") {
    throw new BookingError(409, "Este agendamento não pode mais ser recusado.");
  }

  const final = await claimAndRefundBooking(
    booking,
    ["awaiting_teacher_confirmation"],
    "teacher",
    log,
  );
  if (!final) {
    const current = await loadBooking(bookingId);
    if (current.status === "refunded") {
      await repairRefundIfStranded(current, log);
    }
    return { id: bookingId, status: current.status, meetLink: null };
  }

  log.info({ bookingId }, "Booking declined and refunded by teacher");
  return { id: bookingId, status: "refunded", meetLink: null };
}

/**
 * Cancels a booking on behalf of the parent or teacher. Refunds in full when the
 * lesson was already paid; otherwise just cancels the draft. Idempotent.
 */
export async function cancelBooking(
  bookingId: string,
  callerUid: string,
  log: Logger,
): Promise<BookingActionOutcome> {
  const booking = await loadBooking(bookingId);
  const isParent = booking.parentId === callerUid;
  const isTeacher = booking.teacherId === callerUid;
  if (!isParent && !isTeacher) {
    throw new BookingError(403, "Você não participa deste agendamento.");
  }
  const cancelledBy = isParent ? "parent" : "teacher";

  if (booking.status === "refunded") {
    await repairRefundIfStranded(booking, log);
    return { id: booking.id, status: booking.status, meetLink: null };
  }
  if (booking.status === "cancelled") {
    return { id: booking.id, status: booking.status, meetLink: null };
  }
  if (booking.status === "completed") {
    throw new BookingError(409, "Uma aula concluída não pode ser cancelada.");
  }

  if (booking.status === "awaiting_payment") {
    const updated = await db
      .update(bookingsTable)
      .set({ status: "cancelled", cancelledBy, cancelledAt: new Date() })
      .where(
        and(
          eq(bookingsTable.id, bookingId),
          eq(bookingsTable.status, "awaiting_payment"),
        ),
      )
      .returning();
    const final = updated[0] ?? booking;
    return { id: bookingId, status: final.status, meetLink: null };
  }

  // Paid states (awaiting_teacher_confirmation | confirmed) → refund.
  const final = await claimAndRefundBooking(
    booking,
    ["awaiting_teacher_confirmation", "confirmed"],
    cancelledBy,
    log,
  );
  if (!final) {
    const current = await loadBooking(bookingId);
    if (current.status === "refunded") {
      await repairRefundIfStranded(current, log);
    }
    return { id: bookingId, status: current.status, meetLink: null };
  }

  log.info({ bookingId, cancelledBy }, "Booking cancelled and refunded");
  return { id: bookingId, status: "refunded", meetLink: null };
}

const LESSON_DURATION_MS = 60 * 60 * 1000;

/**
 * Returns the lesson's end instant. Booking date/time are stored as Brazil local
 * wall-clock values; Brazil has no DST, so a fixed -03:00 offset is correct.
 */
function lessonEndInstant(b: BookingRow): Date {
  const start = new Date(`${b.date}T${b.time}:00-03:00`);
  return new Date(start.getTime() + LESSON_DURATION_MS);
}

/**
 * Marks a confirmed lesson (whose scheduled time has passed) as completed. No
 * money moves — the payment was already split at checkout. Callable by either
 * party. Idempotent.
 */
export async function completeBooking(
  bookingId: string,
  callerUid: string,
  log: Logger,
): Promise<BookingActionOutcome> {
  const booking = await loadBooking(bookingId);
  if (booking.parentId !== callerUid && booking.teacherId !== callerUid) {
    throw new BookingError(403, "Você não participa deste agendamento.");
  }

  if (booking.status === "completed") {
    return {
      id: booking.id,
      status: booking.status,
      meetLink: booking.meetLink ?? null,
    };
  }
  if (booking.status !== "confirmed") {
    throw new BookingError(409, "Esta aula não pode ser concluída.");
  }

  const lessonEnd = lessonEndInstant(booking);
  if (Number.isNaN(lessonEnd.getTime())) {
    throw new BookingError(400, "Horário da aula inválido.");
  }
  if (Date.now() < lessonEnd.getTime()) {
    throw new BookingError(409, "A aula ainda não foi realizada.");
  }

  const updated = await db
    .update(bookingsTable)
    .set({ status: "completed", completedAt: new Date() })
    .where(
      and(eq(bookingsTable.id, bookingId), eq(bookingsTable.status, "confirmed")),
    )
    .returning();

  if (updated.length === 0) {
    const current = await loadBooking(bookingId);
    return {
      id: bookingId,
      status: current.status,
      meetLink: current.meetLink ?? null,
    };
  }

  await mirrorBookingToFirestore(updated[0]);
  log.info({ bookingId }, "Lesson marked completed");
  return {
    id: bookingId,
    status: "completed",
    meetLink: updated[0].meetLink ?? null,
  };
}

/**
 * Manually refunds a payment (by payment id). Restricted to the booking's
 * parent or teacher. Idempotent.
 */
export async function refundPayment(
  paymentId: string,
  callerUid: string,
  log: Logger,
): Promise<BookingActionOutcome> {
  const payment = (
    await db
      .select()
      .from(paymentsTable)
      .where(eq(paymentsTable.id, paymentId))
      .limit(1)
  )[0];
  if (!payment) {
    throw new BookingError(404, "Pagamento não encontrado.");
  }
  if (payment.parentId !== callerUid && payment.teacherId !== callerUid) {
    throw new BookingError(403, "Você não participa deste pagamento.");
  }

  const booking = await loadBooking(payment.bookingId);

  if (payment.status === "refunded" || payment.status === "conflict_refunded") {
    return {
      id: booking.id,
      status: booking.status,
      meetLink: booking.meetLink ?? null,
    };
  }
  if (payment.status !== "approved") {
    throw new BookingError(409, "Este pagamento não pode ser reembolsado.");
  }
  // A completed lesson has already been delivered; the split is final and money
  // must not be clawed back outside the cancel/decline flows.
  if (booking.status === "completed") {
    throw new BookingError(409, "Uma aula concluída não pode ser reembolsada.");
  }

  const final = await claimAndRefundBooking(
    booking,
    ["awaiting_teacher_confirmation", "confirmed"],
    null,
    log,
  );
  if (!final) {
    const current = await loadBooking(payment.bookingId);
    if (current.status === "refunded") {
      await repairRefundIfStranded(current, log);
    }
    return {
      id: current.id,
      status: current.status,
      meetLink: current.meetLink ?? null,
    };
  }

  log.info({ paymentId, bookingId: booking.id }, "Payment refunded");
  return { id: booking.id, status: "refunded", meetLink: null };
}
