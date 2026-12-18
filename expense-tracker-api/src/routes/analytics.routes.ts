import { Router } from "express";

import { protectRoute } from "../middleware/auth.middleware";
import { getAccountOverview, getCalendarAnalytics, getCalendarDayTransactions, getNetAnalytics, getTopExpenses } from "../controller/analytics.controller";

const router = Router();

router.get("/net", protectRoute, getNetAnalytics);
router.get("/calendar", protectRoute, getCalendarAnalytics);
router.get(
  "/calendar/day",
  protectRoute,
  getCalendarDayTransactions
);


router.get(
  "/top-expenses",
  protectRoute,
  getTopExpenses
);
router.get("/overview", protectRoute, getAccountOverview);

export default router;