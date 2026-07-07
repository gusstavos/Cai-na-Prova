import { pgTable, text, integer, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { randomUUID } from "node:crypto";

/**
 * Payment ledger — one row per Mercado Pago checkout attempt, linked to a
 * booking. The `payment_transaction_logs` table is an append-only audit trail
 * of every webhook/refund event we process. Both exist so payments can be
 * reconciled with bookings and inspected after the fact.
 */
export const PAYMENT_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "refunded",
  "conflict_refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const paymentsTable = pgTable("payments", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  bookingId: text("booking_id").notNull(),
  parentId: text("parent_id").notNull(),
  teacherId: text("teacher_id").notNull(),
  sellerMpUserId: text("seller_mp_user_id"),
  currency: text("currency").notNull().default("brl"),
  amountCents: integer("amount_cents").notNull(),
  commissionCents: integer("commission_cents").notNull(),
  teacherAmountCents: integer("teacher_amount_cents").notNull(),
  status: text("status").notNull().default("pending"),
  mpPreferenceId: text("mp_preference_id").unique(),
  mpPaymentId: text("mp_payment_id").unique(),
  mpMerchantOrderId: text("mp_merchant_order_id"),
  mpRefundId: text("mp_refund_id"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  refundedAt: timestamp("refunded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const paymentTransactionLogsTable = pgTable("payment_transaction_logs", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  paymentId: text("payment_id"),
  bookingId: text("booking_id"),
  eventType: text("event_type").notNull(),
  mpResourceId: text("mp_resource_id"),
  status: text("status"),
  detail: jsonb("detail"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertPaymentSchema = createInsertSchema(paymentsTable).omit({
  createdAt: true,
  updatedAt: true,
});
export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type PaymentRow = typeof paymentsTable.$inferSelect;
export type PaymentTransactionLogRow =
  typeof paymentTransactionLogsTable.$inferSelect;
