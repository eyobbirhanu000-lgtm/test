import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware";
import { createCategory, deleteCategory, getCategories } from "../controller/categories.controller";

const router = Router();

router.post("/",protectRoute,createCategory);
router.get("/",protectRoute,getCategories);
router.delete("/:id",protectRoute,deleteCategory);



export default router;