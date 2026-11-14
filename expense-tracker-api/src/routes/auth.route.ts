import { Router } from "express";
import { getMe, googleLogin, linkGoogleAccount, login, register } from "../controller/auth.controller";
import { protectRoute } from "../middleware/auth.middleware";

const router = Router();

router.post("/register",register);
router.post("/login",login);
router.get("/me", protectRoute, getMe);
router.post("/google", googleLogin);

router.post(
  "/google/link",
  protectRoute,
  linkGoogleAccount
);



export default router;