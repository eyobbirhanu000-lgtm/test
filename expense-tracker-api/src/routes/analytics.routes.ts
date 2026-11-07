import { Router } from "express";

import { protectRoute } from "../middleware/auth.middleware";
import { getTransactionTrends } from "../controller/analytics.controller";

const router = Router();

router.get(
  "/trends",
  protectRoute,
  getTransactionTrends
);

export default router;