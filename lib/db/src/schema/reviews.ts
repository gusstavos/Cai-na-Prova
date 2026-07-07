import { pgTable, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { randomUUID } from "node:crypto";

/**
 * Lesson reviews — one row per completed booking. A parent rates the teacher
 * (0–5 stars) with an optional comment after a lesson is marked `completed`.
 * Postgres owns reviews; the teacher's aggregate (average rating + review count)
 * is derived from this table and mirrored, safe, to Firestore for display.
 *
 * `bookingId` is unique so a booking can be reviewed at most once.
 */
export const reviewsTable = pgTable(
  "reviews",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    bookingId: text("booking_id").notNull().unique(),
    teacherId: text("teacher_id").notNull(),
    parentId: text("parent_id").notNull(),
    parentName: text("parent_name").notNull(),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("reviews_teacher_idx").on(table.teacherId)],
);

export const insertReviewSchema = createInsertSchema(reviewsTable, {
  rating: z.number().int().min(0).max(5),
}).omit({ createdAt: true });
export type InsertReview = z.infer<typeof insertReviewSchema>;
export type ReviewRow = typeof reviewsTable.$inferSelect;
