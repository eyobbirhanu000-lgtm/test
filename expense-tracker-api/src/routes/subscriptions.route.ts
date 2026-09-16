import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware";

const router = Router();

router.post("/",protectRoute);



export default router;