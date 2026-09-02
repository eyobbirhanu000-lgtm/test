import { Router } from "express";
import { register } from "../controller/auth.controller";

const router = Router();

router.get("/register",register);



export default router;