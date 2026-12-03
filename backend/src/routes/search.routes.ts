import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { globalSearchQuery } from "../validators/search.validator.js";
import * as controller from "../controllers/search.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/", validate({ query: globalSearchQuery }), asyncHandler(controller.globalSearch));

export default router;
