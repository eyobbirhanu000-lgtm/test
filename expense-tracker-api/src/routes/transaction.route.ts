import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware";
import { createManualTransaction, getTransactions, createSMSTransaction, getTransactionDetail, } from "../controller/transaction.controller";

const router = Router();

router.post("/manual",protectRoute,createManualTransaction);
router.post("/from-sms",protectRoute,createSMSTransaction);

router.get("/:id",protectRoute,getTransactionDetail);

router.get("/",protectRoute,getTransactions);

// router.post("/sync",protectRoute,syncTransactions);

// router.patch("/:id",protectRoute,updateTransaction);
// router.delete("/:id",protectRoute,deleteTransaction);



export default router;