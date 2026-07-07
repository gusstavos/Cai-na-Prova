import { pgTable, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { randomUUID } from "node:crypto";

/**
 * Teacher→student ratings — one row per completed booking. After a lesson is
 * marked `completed`, the booking's teacher rates the student (0–5 stars, no
 * comment). Postgres owns these rows; the student's aggregate (average rating +
 * count) is derived from this table and mirrored, safe, to the Firestore user
 * doc for display. This is the teacher-facing mirror of `reviewsTable`.
 *
 * `studentId` is the booking's parent/responsável uid (there is no separate
 * student entity). `bookingId` is unique so a booking can be rated at most once
 * in this direction.
 */
export const studentReviewsTable = pgTable(
  "student_reviews",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    bookingId: text("booking_id").notNull().unique(),
    studentId: text("student_id").notNull(),
    teacherId: text("teacher_id").notNull(),
    rating: integer("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("student_reviews_student_idx").on(table.studentId)],
);

export const insertStudentReviewSchema = createInsertSchema(studentReviewsTable, {
  rating: z.number().int().min(0).max(5),
}).omit({ createdAt: true });
export type InsertStudentReview = z.infer<typeof insertStudentReviewSchema>;
export type StudentReviewRow = typeof studentReviewsTable.$inferSelect;
