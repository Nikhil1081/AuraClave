import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { auditLogQuery } from "../validators/admin.validator.js";
import * as controller from "../controllers/admin.controller.js";

// Mounted at /api/v1/workspaces/:workspaceId/admin
const router = Router({ mergeParams: true });
router.use(requireAuth, requireWorkspaceRole("admin"));

router.get("/usage", asyncHandler(controller.usage));
router.get("/activity", asyncHandler(controller.activity));
router.get("/audit-log", validate({ query: auditLogQuery }), asyncHandler(controller.auditLog));

export default router;
