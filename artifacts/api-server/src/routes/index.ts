import { Router, type IRouter } from "express";
import healthRouter from "./health";
import meRouter from "./me";
import teachersRouter from "./teachers";
import studentsRouter from "./students";
import bookingsRouter from "./bookings";
import webhookRouter from "./webhook";

const router: IRouter = Router();

router.use(healthRouter);
router.use(meRouter);
router.use(teachersRouter);
router.use(studentsRouter);
router.use(bookingsRouter);
router.use(webhookRouter);

export default router;
