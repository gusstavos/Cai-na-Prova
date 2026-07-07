import type { Logger } from "pino";
import {
  db,
  reviewsTable,
  bookingsTable,
  eq,
  sql,
  desc,
  inArray,
  type ReviewRow,
} from "@workspace/db";
import { calculatePriceCents } from "@workspace/pricing";
import { getAdminFirestore } from "./firebaseAdmin";

/** Error carrying an HTTP status so routes can map review failures to responses. */
export class ReviewError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "ReviewError";
  }
}

export type TeacherRating = {
  /** Average star rating (0 when the teacher has no reviews). */
  ratingAvg: number;
  reviewCount: number;
};

/**
 * Aggregates a teacher's rating directly from the reviews table. This is the
 * authoritative figure the pricing engine uses; it is never read from a
 * client-writable source.
 */
export async function getTeacherRating(
  teacherId: string,
): Promise<TeacherRating> {
  const rows = await db
    .select({
      cnt: sql<number>`count(*)::int`,
      avg: sql<number>`coalesce(avg(${reviewsTable.rating}), 0)::float`,
    })
    .from(reviewsTable)
    .where(eq(reviewsTable.teacherId, teacherId));

  const row = rows[0];
  const reviewCount = Number(row?.cnt ?? 0);
  const ratingAvg = round2(Number(row?.avg ?? 0));
  return { ratingAvg, reviewCount };
}

export type TeacherRatingAggregate = TeacherRating & { teacherId: string };

/**
 * Hard cap on how many teacher ids a single batch ratings request may carry.
 * Bounds the URL length and the `inArray` query so the marketplace stays
 * responsive as the roster grows; the client chunks its requests below this.
 */
export const MAX_TEACHER_RATINGS_BATCH = 100;

/**
 * Aggregates ratings for many teachers in a single grouped query. Teachers with
 * no reviews are simply absent from the result (callers default them to zero).
 * This lets the marketplace list show the same authoritative reputation price as
 * the teacher detail page instead of the best-effort Firestore mirror.
 */
export async function getTeacherRatings(
  teacherIds: string[],
): Promise<TeacherRatingAggregate[]> {
  const uniqueIds = Array.from(new Set(teacherIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const rows = await db
    .select({
      teacherId: reviewsTable.teacherId,
      cnt: sql<number>`count(*)::int`,
      avg: sql<number>`coalesce(avg(${reviewsTable.rating}), 0)::float`,
    })
    .from(reviewsTable)
    .where(inArray(reviewsTable.teacherId, uniqueIds))
    .groupBy(reviewsTable.teacherId);

  return rows.map((row) => ({
    teacherId: row.teacherId,
    ratingAvg: round2(Number(row.avg ?? 0)),
    reviewCount: Number(row.cnt ?? 0),
  }));
}

export type TeacherReviews = TeacherRating & { reviews: ReviewRow[] };

/** Returns a teacher's reviews (most recent first) plus the aggregate. */
export async function getTeacherReviews(
  teacherId: string,
): Promise<TeacherReviews> {
  const reviews = await db
    .select()
    .from(reviewsTable)
    .where(eq(reviewsTable.teacherId, teacherId))
    .orderBy(desc(reviewsTable.createdAt))
    .limit(50);
  const { ratingAvg, reviewCount } = await getTeacherRating(teacherId);
  return { reviews, ratingAvg, reviewCount };
}

export type SubmitReviewParams = {
  bookingId: string;
  callerUid: string;
  rating: number;
  comment?: string | null;
};

export type SubmitReviewResult = TeacherRating & { review: ReviewRow };

/**
 * Records a parent's review of a completed lesson, then recomputes the teacher's
 * aggregate rating and mirrors the safe figures (average, review count and the
 * resulting reputation price) to Firestore for the marketplace UI.
 *
 * Guards: only the booking's parent may review, only a `completed` lesson, and
 * at most one review per booking (enforced both here and by a unique index).
 */
export async function submitReview(
  params: SubmitReviewParams,
  log: Logger,
): Promise<SubmitReviewResult> {
  const { bookingId, callerUid, rating } = params;
  const comment = params.comment?.trim() ? params.comment.trim() : null;

  if (!Number.isInteger(rating) || rating < 0 || rating > 5) {
    throw new ReviewError(400, "A nota deve ser um número de 0 a 5.");
  }

  const booking = (
    await db
      .select()
      .from(bookingsTable)
      .where(eq(bookingsTable.id, bookingId))
      .limit(1)
  )[0];
  if (!booking) {
    throw new ReviewError(404, "Agendamento não encontrado.");
  }
  if (booking.parentId !== callerUid) {
    throw new ReviewError(403, "Apenas o responsável pode avaliar a aula.");
  }
  if (booking.status !== "completed") {
    throw new ReviewError(409, "Só é possível avaliar uma aula concluída.");
  }

  const existing = (
    await db
      .select({ id: reviewsTable.id })
      .from(reviewsTable)
      .where(eq(reviewsTable.bookingId, bookingId))
      .limit(1)
  )[0];
  if (existing) {
    throw new ReviewError(409, "Esta aula já foi avaliada.");
  }

  let review: ReviewRow;
  try {
    review = (
      await db
        .insert(reviewsTable)
        .values({
          bookingId,
          teacherId: booking.teacherId,
          parentId: callerUid,
          parentName: booking.parentName,
          rating,
          comment,
        })
        .returning()
    )[0];
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ReviewError(409, "Esta aula já foi avaliada.");
    }
    throw err;
  }

  const { ratingAvg, reviewCount } = await getTeacherRating(booking.teacherId);
  await mirrorTeacherReputation(booking.teacherId, ratingAvg, reviewCount, log);
  await markBookingReviewed(bookingId, rating, log);

  log.info(
    { bookingId, teacherId: booking.teacherId, rating, ratingAvg, reviewCount },
    "Review recorded",
  );
  return { review, ratingAvg, reviewCount };
}

/**
 * Mirrors the teacher's average rating, review count and reputation price to the
 * Firestore teacher doc. Best-effort: Postgres remains the source of truth.
 */
async function mirrorTeacherReputation(
  teacherId: string,
  ratingAvg: number,
  reviewCount: number,
  log: Logger,
): Promise<void> {
  const priceCents = calculatePriceCents(ratingAvg);
  try {
    await getAdminFirestore()
      .collection("teachers")
      .doc(teacherId)
      .set(
        {
          rating: ratingAvg,
          reviewCount,
          pricePerHour: priceCents / 100,
        },
        { merge: true },
      );
  } catch (err) {
    log.warn({ err, teacherId }, "Failed to mirror teacher reputation");
  }
}

/** Flags the mirrored booking doc as reviewed so the app can hide the prompt. */
async function markBookingReviewed(
  bookingId: string,
  rating: number,
  log: Logger,
): Promise<void> {
  try {
    await getAdminFirestore()
      .collection("bookings")
      .doc(bookingId)
      .set({ reviewed: true, rating }, { merge: true });
  } catch (err) {
    log.warn({ err, bookingId }, "Failed to mark booking reviewed");
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}
