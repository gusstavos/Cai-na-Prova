import { Payment, PaymentRefund } from "mercadopago";
import { db, paymentTransactionLogsTable } from "@workspace/db";
import { getSellerMpClient } from "./mercadoPagoClient";

/** Mercado Pago payment + refund operations and the audit trail. */

export type SellerPaymentResponse = Awaited<ReturnType<Payment["get"]>>;

/** Appends an event to the payment audit trail. Never throws. */
export async function logPaymentEvent(entry: {
  paymentId?: string | null;
  bookingId?: string | null;
  eventType: string;
  mpResourceId?: string | null;
  status?: string | null;
  detail?: unknown;
}): Promise<void> {
  try {
    await db.insert(paymentTransactionLogsTable).values({
      paymentId: entry.paymentId ?? null,
      bookingId: entry.bookingId ?? null,
      eventType: entry.eventType,
      mpResourceId: entry.mpResourceId ?? null,
      status: entry.status ?? null,
      detail: (entry.detail ?? null) as never,
    });
  } catch {
    // Audit logging must never break the main flow.
  }
}

/** Fetches a payment from Mercado Pago using the seller's access token. */
export async function fetchSellerPayment(
  sellerAccessToken: string,
  mpPaymentId: string,
): Promise<SellerPaymentResponse> {
  const payment = new Payment(getSellerMpClient(sellerAccessToken));
  return payment.get({ id: mpPaymentId });
}

/**
 * Issues a full refund for a payment using the seller's token (the collector
 * that owns the payment). Mercado Pago reverses the marketplace fee
 * proportionally. Idempotent via the supplied idempotency key.
 */
export async function refundSellerPayment(
  sellerAccessToken: string,
  mpPaymentId: string,
  idempotencyKey: string,
): Promise<string | null> {
  const refundApi = new PaymentRefund(getSellerMpClient(sellerAccessToken));
  const refund = await refundApi.create({
    payment_id: mpPaymentId,
    requestOptions: { idempotencyKey },
  });
  return refund.id != null ? String(refund.id) : null;
}
