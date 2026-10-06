import { Router } from "express";
import { getMe, login, register } from "../controller/auth.controller";
import { protectRoute } from "../middleware/auth.middleware";

const router = Router();

router.post("/register",register);
router.post("/login",login);
router.get("/me", protectRoute, getMe);



export default router;