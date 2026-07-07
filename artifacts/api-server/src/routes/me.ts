import { Router, type IRouter } from "express";
import { GetCurrentUserResponse } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/me", requireAuth, (req, res) => {
  const user = req.user!;
  const data = GetCurrentUserResponse.parse({
    uid: user.uid,
    email: user.email,
  });
  res.json(data);
});

export default router;
