import { pgTable, text, integer, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Authoritative record for a booking. Postgres owns all payment + booking state
 * transitions; a safe subset is mirrored to Firestore (bookings/{id}) for the
 * realtime app UI ONLY once payment is approved. The row id doubles as the
 * Firestore document id.
 *
 * Lifecycle (Mercado Pago marketplace, immediate split):
 *   awaiting_payment            -> draft created at checkout time (NOT mirrored)
 *   awaiting_teacher_confirmation -> MP payment approved (mirrored)
 *   confirmed                   -> teacher accepted (+ Meet link)
 *   cancelled                   -> teacher declined or either party cancelled
 *   refunded                    -> payment refunded back to the student
 *   completed                   -> lesson finished
 */
export const BOOKING_STATUSES = [
  "awaiting_payment",
  "awaiting_teacher_confirmation",
  "confirmed",
  "cancelled",
  "refunded",
  "completed",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/**
 * Statuses in which a slot is considered taken. Enforced by a partial unique
 * index so two students cannot both hold the same (teacher, date, time); the
 * webhook refunds the loser of a race.
 */
export const ACTIVE_BOOKING_STATUSES = [
  "awaiting_teacher_confirmation",
  "confirmed",
  "completed",
] as const;

export const bookingsTable = pgTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    parentId: text("parent_id").notNull(),
    parentName: text("parent_name").notNull(),
    teacherId: text("teacher_id").notNull(),
    teacherName: text("teacher_name").notNull(),
    subject: text("subject").notNull(),
    content: text("content").notNull(),
    notes: text("notes"),
    date: text("date").notNull(),
    time: text("time").notNull(),
    currency: text("currency").notNull().default("brl"),
    amountCents: integer("amount_cents").notNull(),
    commissionCents: integer("commission_cents").notNull(),
    teacherAmountCents: integer("teacher_amount_cents").notNull(),
    status: text("status").notNull().default("awaiting_payment"),
    mpPreferenceId: text("mp_preference_id").unique(),
    mpPaymentId: text("mp_payment_id").unique(),
    mpMerchantOrderId: text("mp_merchant_order_id"),
    mpRefundId: text("mp_refund_id"),
    cancelledBy: text("cancelled_by"),
    meetLink: text("meet_link"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("bookings_active_slot_unique")
      .on(table.teacherId, table.date, table.time)
      .where(
        sql`${table.status} in ('awaiting_teacher_confirmation', 'confirmed', 'completed')`,
      ),
  ],
);

export const insertBookingSchema = createInsertSchema(bookingsTable).omit({
  createdAt: true,
  updatedAt: true,
});
export type InsertBooking = z.infer<typeof insertBookingSchema>;
export type BookingRow = typeof bookingsTable.$inferSelect;
