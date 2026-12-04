import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import * as controller from "../controllers/dashboard.controller.js";

// Mounted at /api/v1/workspaces/:workspaceId/dashboard
const router = Router({ mergeParams: true });
router.use(requireAuth, requireWorkspaceRole("guest"));

router.get("/", asyncHandler(controller.home));

export default router;
