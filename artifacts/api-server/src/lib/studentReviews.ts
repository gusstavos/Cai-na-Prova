import type { Logger } from "pino";
import {
  db,
  studentReviewsTable,
  bookingsTable,
  eq,
  sql,
  type StudentReviewRow,
} from "@workspace/db";
import { getAdminFirestore } from "./firebaseAdmin";
import { ReviewError } from "./reviews";

export type StudentRating = {
  /** Average star rating (0 when the student has no ratings yet). */
  ratingAvg: number;
  reviewCount: number;
};

/**
 * Aggregates a student's rating directly from the student_reviews table. This is
 * the authoritative figure; it is never read from a client-writable source.
 */
export async function getStudentRating(
  studentId: string,
): Promise<StudentRating> {
  const rows = await db
    .select({
      cnt: sql<number>`count(*)::int`,
      avg: sql<number>`coalesce(avg(${studentReviewsTable.rating}), 0)::float`,
    })
    .from(studentReviewsTable)
    .where(eq(studentReviewsTable.studentId, studentId));

  const row = rows[0];
  const reviewCount = Number(row?.cnt ?? 0);
  const ratingAvg = round2(Number(row?.avg ?? 0));
  return { ratingAvg, reviewCount };
}

export type SubmitStudentReviewParams = {
  bookingId: string;
  callerUid: string;
  rating: number;
};

export type SubmitStudentReviewResult = StudentRating & {
  review: StudentReviewRow;
};

/**
 * Records a teacher's star rating of the student (responsável) for a completed
 * lesson, then recomputes the student's aggregate and mirrors the safe figures
 * (average, count) to the Firestore user doc for display.
 *
 * Guards: only the booking's teacher may rate, only a `completed` lesson, and at
 * most one rating per booking (enforced both here and by a unique index).
 */
export async function submitStudentReview(
  params: SubmitStudentReviewParams,
  log: Logger,
): Promise<SubmitStudentReviewResult> {
  const { bookingId, callerUid, rating } = params;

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
  if (booking.teacherId !== callerUid) {
    throw new ReviewError(403, "Apenas o professor pode avaliar o aluno.");
  }
  if (booking.status !== "completed") {
    throw new ReviewError(409, "Só é possível avaliar uma aula concluída.");
  }

  const existing = (
    await db
      .select({ id: studentReviewsTable.id })
      .from(studentReviewsTable)
      .where(eq(studentReviewsTable.bookingId, bookingId))
      .limit(1)
  )[0];
  if (existing) {
    throw new ReviewError(409, "Este aluno já foi avaliado nesta aula.");
  }

  let review: StudentReviewRow;
  try {
    review = (
      await db
        .insert(studentReviewsTable)
        .values({
          bookingId,
          studentId: booking.parentId,
          teacherId: callerUid,
          rating,
        })
        .returning()
    )[0];
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ReviewError(409, "Este aluno já foi avaliado nesta aula.");
    }
    throw err;
  }

  const { ratingAvg, reviewCount } = await getStudentRating(booking.parentId);
  await mirrorStudentReputation(booking.parentId, ratingAvg, reviewCount, log);
  await markBookingStudentReviewed(bookingId, rating, log);

  log.info(
    { bookingId, studentId: booking.parentId, rating, ratingAvg, reviewCount },
    "Student review recorded",
  );
  return { review, ratingAvg, reviewCount };
}

/**
 * Mirrors the student's average rating and count to the Firestore user doc.
 * Best-effort: Postgres remains the source of truth.
 */
async function mirrorStudentReputation(
  studentId: string,
  ratingAvg: number,
  reviewCount: number,
  log: Logger,
): Promise<void> {
  try {
    await getAdminFirestore()
      .collection("users")
      .doc(studentId)
      .set(
        { studentRating: ratingAvg, studentReviewCount: reviewCount },
        { merge: true },
      );
  } catch (err) {
    log.warn({ err, studentId }, "Failed to mirror student reputation");
  }
}

/** Flags the mirrored booking doc so the app can hide the teacher's prompt. */
async function markBookingStudentReviewed(
  bookingId: string,
  rating: number,
  log: Logger,
): Promise<void> {
  try {
    await getAdminFirestore()
      .collection("bookings")
      .doc(bookingId)
      .set({ studentReviewed: true, studentRating: rating }, { merge: true });
  } catch (err) {
    log.warn({ err, bookingId }, "Failed to mark booking student-reviewed");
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
