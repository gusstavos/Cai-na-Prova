import { Router, type IRouter } from "express";
import { handleMercadoPagoWebhook } from "../webhooks/mercadoPagoWebhook";

const router: IRouter = Router();

router.post("/webhook/mercadopago", handleMercadoPagoWebhook);

// Mercado Pago probes the URL with a GET during configuration; ack it.
router.get("/webhook/mercadopago", (_req, res) => {
  res.status(200).json({ ok: true });
});

export default router;
