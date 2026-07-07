import { Router, type IRouter } from "express";
import { GetStudentRatingResponse } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { getStudentRating } from "../lib/studentReviews";

const router: IRouter = Router();

/** Aggregate rating a student (responsável) has received from teachers. */
router.get("/students/:id/rating", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  if (id !== req.user!.uid) {
    res
      .status(403)
      .json({ error: "Você só pode ver a sua própria avaliação." });
    return;
  }
  try {
    const result = await getStudentRating(id);
    res.json(GetStudentRatingResponse.parse(result));
  } catch (err) {
    req.log.error({ err }, "Failed to fetch student rating");
    res
      .status(502)
      .json({ error: "Não foi possível carregar a avaliação." });
  }
});

export default router;
