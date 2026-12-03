import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParam } from "../validators/common.validator.js";
import { defaultWorkspaceSchema, presenceSchema, userSearchQuery } from "../validators/user.validator.js";
import * as controller from "../controllers/user.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/search", validate({ query: userSearchQuery }), asyncHandler(controller.search));
router.patch("/me/presence", validate({ body: presenceSchema }), asyncHandler(controller.setPresence));
router.patch("/me/default-workspace", validate({ body: defaultWorkspaceSchema }), asyncHandler(controller.setDefaultWorkspace));
router.get("/:userId", validate({ params: idParam("userId") }), asyncHandler(controller.getOne));

export default router;
