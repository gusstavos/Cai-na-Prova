import { Router, type IRouter } from "express";
import {
  AcceptBookingResponse,
  CancelBookingResponse,
  CompleteBookingResponse,
  CreateBookingPaymentBody,
  CreateBookingPaymentResponse,
  DeclineBookingResponse,
  RefundPaymentResponse,
  SubmitReviewBody,
  SubmitReviewResponse,
  SubmitStudentReviewBody,
  SubmitStudentReviewResponse,
} from "@workspace/api-zod";
import { requireAuth, requireParent, requireTeacher } from "../middlewares/auth";
import {
  BookingError,
  acceptBooking,
  cancelBooking,
  completeBooking,
  createBookingPayment,
  declineBooking,
  refundPayment,
} from "../lib/bookings";
import { ReviewError, submitReview } from "../lib/reviews";
import { submitStudentReview } from "../lib/studentReviews";

const router: IRouter = Router();

router.post(
  "/bookings/payment",
  requireAuth,
  requireParent,
  async (req, res) => {
    const user = req.user!;
    const parsed = CreateBookingPaymentBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Dados de agendamento inválidos." });
      return;
    }

    try {
      const result = await createBookingPayment({
        parentId: user.uid,
        parentNameFromToken:
          typeof user.name === "string" ? user.name : undefined,
        parentEmail: typeof user.email === "string" ? user.email : undefined,
        teacherId: parsed.data.teacherId,
        subject: parsed.data.subject,
        content: parsed.data.content,
        notes: parsed.data.notes ?? undefined,
        date: parsed.data.date,
        time: parsed.data.time,
      });
      res.json(CreateBookingPaymentResponse.parse(result));
    } catch (err) {
      if (err instanceof BookingError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to create booking payment");
      res
        .status(502)
        .json({ error: "Não foi possível iniciar o pagamento. Tente novamente." });
    }
  },
);

router.post(
  "/bookings/:id/accept",
  requireAuth,
  requireTeacher,
  async (req, res) => {
    const user = req.user!;
    try {
      const result = await acceptBooking(String(req.params.id), user.uid, req.log);
      res.json(AcceptBookingResponse.parse(result));
    } catch (err) {
      if (err instanceof BookingError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to accept booking");
      res.status(502).json({ error: "Não foi possível confirmar a aula." });
    }
  },
);

router.post(
  "/bookings/:id/decline",
  requireAuth,
  requireTeacher,
  async (req, res) => {
    const user = req.user!;
    try {
      const result = await declineBooking(String(req.params.id), user.uid, req.log);
      res.json(DeclineBookingResponse.parse(result));
    } catch (err) {
      if (err instanceof BookingError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to decline booking");
      res
        .status(502)
        .json({ error: "Não foi possível recusar a aula. Tente novamente." });
    }
  },
);

router.post("/bookings/:id/complete", requireAuth, async (req, res) => {
  const user = req.user!;
  try {
    const result = await completeBooking(String(req.params.id), user.uid, req.log);
    res.json(CompleteBookingResponse.parse(result));
  } catch (err) {
    if (err instanceof BookingError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to complete booking");
    res
      .status(502)
      .json({ error: "Não foi possível concluir a aula. Tente novamente." });
  }
});

router.post("/lessons/:id/cancel", requireAuth, async (req, res) => {
  const user = req.user!;
  try {
    const result = await cancelBooking(String(req.params.id), user.uid, req.log);
    res.json(CancelBookingResponse.parse(result));
  } catch (err) {
    if (err instanceof BookingError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to cancel booking");
    res
      .status(502)
      .json({ error: "Não foi possível cancelar a aula. Tente novamente." });
  }
});

router.post("/bookings/:id/review", requireAuth, async (req, res) => {
  const user = req.user!;
  const parsed = SubmitReviewBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Avaliação inválida." });
    return;
  }
  try {
    const result = await submitReview(
      {
        bookingId: String(req.params.id),
        callerUid: user.uid,
        rating: parsed.data.rating,
        comment: parsed.data.comment ?? null,
      },
      req.log,
    );
    res.json(SubmitReviewResponse.parse(result));
  } catch (err) {
    if (err instanceof ReviewError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to submit review");
    res
      .status(502)
      .json({ error: "Não foi possível enviar a avaliação. Tente novamente." });
  }
});

router.post(
  "/bookings/:id/student-review",
  requireAuth,
  requireTeacher,
  async (req, res) => {
    const user = req.user!;
    const parsed = SubmitStudentReviewBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Avaliação inválida." });
      return;
    }
    try {
      const result = await submitStudentReview(
        {
          bookingId: String(req.params.id),
          callerUid: user.uid,
          rating: parsed.data.rating,
        },
        req.log,
      );
      res.json(SubmitStudentReviewResponse.parse(result));
    } catch (err) {
      if (err instanceof ReviewError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to submit student review");
      res
        .status(502)
        .json({ error: "Não foi possível enviar a avaliação. Tente novamente." });
    }
  },
);

router.post("/payments/:id/refund", requireAuth, async (req, res) => {
  const user = req.user!;
  try {
    const result = await refundPayment(String(req.params.id), user.uid, req.log);
    res.json(RefundPaymentResponse.parse(result));
  } catch (err) {
    if (err instanceof BookingError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to refund payment");
    res
      .status(502)
      .json({ error: "Não foi possível processar o reembolso. Tente novamente." });
  }
});

/**
 * Public landing page Mercado Pago Checkout redirects to after payment. Bounces
 * back into the app via the `payment-return` deep link. The booking only becomes
 * real once the webhook confirms the approved payment.
 */
router.get("/bookings/checkout/return", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const failed = status === "failure";
  const pending = status === "pending";

  let title = "Pagamento recebido!";
  let message =
    "Recebemos seu pagamento. O professor vai confirmar a aula em breve. Você já pode voltar ao app Cai na Prova.";
  if (failed) {
    title = "Pagamento não concluído";
    message =
      "O pagamento não foi concluído. Volte ao app Cai na Prova para tentar novamente.";
  } else if (pending) {
    title = "Pagamento em processamento";
    message =
      "Seu pagamento está sendo processado. Assim que for aprovado, a aula ficará disponível para o professor confirmar.";
  }

  const deepLinkStatus = failed ? "failure" : pending ? "pending" : "success";
  const deepLink = `cai-na-prova://payment-return?status=${deepLinkStatus}`;

  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(`<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Cai na Prova</title>
    <style>
      body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; }
      .card { background: #1e293b; border: 1px solid #334155; border-radius: 20px; padding: 32px; max-width: 420px; text-align: center; }
      h1 { font-size: 22px; margin: 0 0 12px; }
      p { font-size: 15px; line-height: 1.5; color: #cbd5e1; margin: 0 0 24px; }
      .btn { display: inline-block; background: #6366f1; color: #fff; text-decoration: none; padding: 14px 22px; border-radius: 12px; font-weight: 600; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${title}</h1>
      <p>${message}</p>
      <a class="btn" href="${deepLink}">Voltar ao app</a>
    </div>
    <script>
      setTimeout(function () {
        try { window.location.href = ${JSON.stringify(deepLink)}; } catch (e) {}
      }, 400);
    </script>
  </body>
</html>`);
});

export default router;
