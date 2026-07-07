import type { Request, Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getMpWebhookSecret } from "../lib/mercadoPagoClient";
import {
  getTeacherByMpUserId,
  getValidSellerAccessToken,
} from "../lib/teacherAccounts";
import { fetchSellerPayment, logPaymentEvent } from "../lib/payments";
import {
  handleApprovedPayment,
  handleRejectedPayment,
  handleRefundedPayment,
} from "../lib/bookings";

/**
 * Mercado Pago webhook. We validate the `x-signature` HMAC (ts + v1) over the
 * MP-defined manifest (data.id + x-request-id + ts), then fetch the canonical
 * payment with the SELLER's token and route by status.
 *
 * Replay/retry safety: the signature is computed over request headers + query
 * (not the body), so no raw body is required. We deliberately do NOT reject on
 * `ts` age — MP redelivers failed notifications with exponential backoff over a
 * long window, and a freshness check would drop those legitimate retries.
 * Instead, every handler is idempotent (keyed on payment/booking state), so a
 * replayed authentic notification is a harmless no-op. We return 200 on success
 * and 500 on transient errors so MP retries.
 */

function parseSignature(
  header: string,
): { ts: string; v1: string } | null {
  let ts = "";
  let v1 = "";
  for (const part of header.split(",")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === "ts") ts = value;
    else if (key === "v1") v1 = value;
  }
  if (!ts || !v1) return null;
  return { ts, v1 };
}

function firstString(v: unknown): string {
  if (Array.isArray(v)) return typeof v[0] === "string" ? v[0] : "";
  return typeof v === "string" ? v : "";
}

function verifySignature(
  sigHeader: string,
  requestId: string,
  dataId: string,
): boolean {
  const parsed = parseSignature(sigHeader);
  if (!parsed) return false;
  // MP manifest template: id:<data.id>;request-id:<x-request-id>;ts:<ts>;
  const manifest = `id:${dataId};request-id:${requestId};ts:${parsed.ts};`;
  const expected = createHmac("sha256", getMpWebhookSecret())
    .update(manifest)
    .digest("hex");
  const a = Buffer.from(parsed.v1);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function handleMercadoPagoWebhook(
  req: Request,
  res: Response,
): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const data = (body.data ?? {}) as Record<string, unknown>;

  const dataIdRaw =
    firstString(req.query["data.id"]) ||
    (data.id != null ? String(data.id) : "");
  // MP signs the data.id in lowercase.
  const dataId = dataIdRaw.toLowerCase();
  const requestId = firstString(req.headers["x-request-id"]);
  const sigHeader = firstString(req.headers["x-signature"]);

  if (!verifySignature(sigHeader, requestId, dataId)) {
    req.log.warn("Invalid Mercado Pago webhook signature");
    res.status(401).json({ error: "invalid signature" });
    return;
  }

  const type =
    firstString(req.query.type) ||
    firstString(body.type) ||
    firstString(body.topic);
  if (type !== "payment") {
    // We only act on payment notifications; ack everything else.
    res.status(200).json({ received: true });
    return;
  }

  const sellerMpUserId =
    body.user_id != null
      ? String(body.user_id)
      : firstString(req.query["user_id"]);
  const mpPaymentId = dataIdRaw;

  try {
    const teacher = sellerMpUserId
      ? await getTeacherByMpUserId(sellerMpUserId)
      : null;
    const sellerToken = teacher
      ? await getValidSellerAccessToken(teacher.firebaseUid)
      : null;
    if (!sellerToken) {
      await logPaymentEvent({
        eventType: "webhook_unresolved_seller",
        mpResourceId: mpPaymentId,
        detail: { sellerMpUserId },
      });
      res.status(200).json({ received: true });
      return;
    }

    const mpPayment = await fetchSellerPayment(sellerToken, mpPaymentId);
    const externalRef =
      typeof mpPayment.external_reference === "string"
        ? mpPayment.external_reference
        : "";
    const status =
      typeof mpPayment.status === "string" ? mpPayment.status : "";
    const order = (mpPayment as { order?: { id?: string | number } }).order;
    const merchantOrderId = order?.id != null ? String(order.id) : null;

    await logPaymentEvent({
      paymentId: externalRef || null,
      eventType: "webhook_payment",
      mpResourceId: mpPaymentId,
      status,
      detail: { type, status },
    });

    if (!externalRef) {
      res.status(200).json({ received: true });
      return;
    }

    if (status === "approved") {
      await handleApprovedPayment({
        paymentRowId: externalRef,
        mpPaymentId,
        sellerAccessToken: sellerToken,
        mpMerchantOrderId: merchantOrderId,
        log: req.log,
      });
    } else if (status === "rejected" || status === "cancelled") {
      await handleRejectedPayment({
        paymentRowId: externalRef,
        mpPaymentId,
        log: req.log,
      });
    } else if (status === "refunded" || status === "charged_back") {
      await handleRefundedPayment({
        paymentRowId: externalRef,
        mpPaymentId,
        log: req.log,
      });
    }
    // pending / in_process / authorized → wait for a terminal notification.

    res.status(200).json({ received: true });
  } catch (err) {
    req.log.error({ err }, "Mercado Pago webhook processing failed");
    // 500 so Mercado Pago retries the delivery.
    res.status(500).json({ error: "processing error" });
  }
}
