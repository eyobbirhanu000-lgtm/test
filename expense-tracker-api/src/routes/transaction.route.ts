import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware";
import { createTransaction, createTransactionFromSMS, deleteTransaction, getTransactions, syncTransactions, updateTransaction } from "../controller/transaction.controller";

const router = Router();

router.post("/",protectRoute,createTransaction);
router.post("/from-sms",protectRoute,createTransactionFromSMS);

router.get("/",protectRoute,getTransactions);

router.post("/sync",protectRoute,syncTransactions);
router.patch("/:id",protectRoute,updateTransaction);
router.delete("/:id",protectRoute,deleteTransaction);



export default router;