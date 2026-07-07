import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Maps a Firebase teacher (uid) to their connected Mercado Pago account.
 *
 * The teacher authorizes the platform via Mercado Pago OAuth; we store their
 * access/refresh tokens ENCRYPTED at rest (AES-256-GCM). Tokens are never
 * mirrored to Firestore or written to logs. Postgres is the source of truth;
 * only safe flags (connected/onboardingStatus) are mirrored to Firestore.
 */
export const TEACHER_ONBOARDING_STATUSES = [
  "not_started",
  "connected",
] as const;
export type TeacherOnboardingStatus =
  (typeof TEACHER_ONBOARDING_STATUSES)[number];

export const teacherAccountsTable = pgTable("teacher_accounts", {
  firebaseUid: text("firebase_uid").primaryKey(),
  mpUserId: text("mp_user_id").notNull().unique(),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  liveMode: text("live_mode"),
  onboardingStatus: text("onboarding_status").notNull().default("connected"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertTeacherAccountSchema = createInsertSchema(
  teacherAccountsTable,
).omit({ createdAt: true, updatedAt: true });
export type InsertTeacherAccount = z.infer<typeof insertTeacherAccountSchema>;
export type TeacherAccount = typeof teacherAccountsTable.$inferSelect;
