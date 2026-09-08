import { Router } from "express";
import { getAccounts, getAccountSummary, linkAccount } from "../controller/accounts.controller";
import { protectRoute } from "../middleware/auth.middleware";

const router = Router();

router.post("/link-account",protectRoute,linkAccount);
router.get("/get-accounts",protectRoute,getAccounts);
router.get("/:id/summary",protectRoute,getAccountSummary);



export default router;