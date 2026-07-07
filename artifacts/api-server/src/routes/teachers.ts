import { Router, type IRouter } from "express";
import {
  ConnectMercadoPagoResponse,
  GetConnectStatusResponse,
  GetTeacherRatingsQueryParams,
  GetTeacherRatingsResponse,
  GetTeacherReviewsResponse,
} from "@workspace/api-zod";
import { requireAuth, requireTeacher } from "../middlewares/auth";
import {
  connectTeacherFromCode,
  getConnectStatus,
} from "../lib/teacherAccounts";
import {
  getTeacherRatings,
  getTeacherReviews,
  MAX_TEACHER_RATINGS_BATCH,
} from "../lib/reviews";
import { signState, verifyState } from "../lib/tokenCrypto";
import { buildAuthorizationUrl } from "../lib/mercadoPagoOAuth";

const router: IRouter = Router();

/** Starts the Mercado Pago OAuth flow; returns the authorization URL. */
router.post(
  "/teachers/connect/mercadopago",
  requireAuth,
  requireTeacher,
  async (req, res) => {
    const user = req.user!;
    try {
      const state = signState(user.uid);
      const url = buildAuthorizationUrl(state);
      res.json(ConnectMercadoPagoResponse.parse({ url }));
    } catch (err) {
      req.log.error({ err }, "Failed to build Mercado Pago authorization URL");
      res
        .status(502)
        .json({ error: "Não foi possível iniciar a conexão com o Mercado Pago." });
    }
  },
);

/** Connection status for the authenticated teacher. */
router.get(
  "/teachers/connect/status",
  requireAuth,
  requireTeacher,
  async (req, res) => {
    const user = req.user!;
    try {
      const status = await getConnectStatus(user.uid);
      res.json(GetConnectStatusResponse.parse(status));
    } catch (err) {
      req.log.error({ err }, "Failed to fetch Mercado Pago connection status");
      res
        .status(502)
        .json({ error: "Não foi possível obter o status de pagamentos." });
    }
  },
);

/**
 * Batch rating aggregates for the marketplace list. Accepts a comma-separated
 * `ids` query param so the Home screen can show the same authoritative,
 * reputation-based price as the teacher detail page in one request.
 */
router.get("/teachers/ratings", requireAuth, async (req, res) => {
  try {
    const { ids } = GetTeacherRatingsQueryParams.parse(req.query);
    const teacherIds = ids
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (teacherIds.length > MAX_TEACHER_RATINGS_BATCH) {
      res.status(400).json({
        error: `Muitos professores em uma só consulta (máximo ${MAX_TEACHER_RATINGS_BATCH}).`,
      });
      return;
    }
    const ratings = await getTeacherRatings(teacherIds);
    res.json(GetTeacherRatingsResponse.parse({ ratings }));
  } catch (err) {
    req.log.error({ err }, "Failed to fetch teacher ratings");
    res
      .status(502)
      .json({ error: "Não foi possível carregar as avaliações." });
  }
});

/** Public-to-the-app list of a teacher's reviews plus the aggregate rating. */
router.get("/teachers/:id/reviews", requireAuth, async (req, res) => {
  try {
    const result = await getTeacherReviews(String(req.params.id));
    res.json(GetTeacherReviewsResponse.parse(result));
  } catch (err) {
    req.log.error({ err }, "Failed to fetch teacher reviews");
    res
      .status(502)
      .json({ error: "Não foi possível carregar as avaliações." });
  }
});

/**
 * OAuth callback Mercado Pago redirects to after the teacher authorizes. No auth
 * middleware (it's a browser redirect); the signed `state` carries the teacher
 * uid. Exchanges the code for tokens, then deep-links back into the app.
 */
router.get("/teachers/connect/mercadopago/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const uid = state ? verifyState(state) : null;

  let ok = false;
  if (code && uid) {
    try {
      await connectTeacherFromCode(uid, code);
      ok = true;
    } catch (err) {
      req.log.error({ err }, "Mercado Pago OAuth code exchange failed");
    }
  } else {
    req.log.warn("Mercado Pago callback missing/invalid code or state");
  }

  const title = ok ? "Conta conectada!" : "Não foi possível conectar";
  const message = ok
    ? "Sua conta do Mercado Pago foi conectada. Você já pode receber pagamentos. Volte ao app Cai na Prova."
    : "Houve um problema ao conectar sua conta do Mercado Pago. Volte ao app Cai na Prova e tente novamente.";
  const deepLink = "cai-na-prova://connect-return";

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
