import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePlatformAdmin } from "../middleware/platformAdmin.js";
import * as controller from "../controllers/platform.controller.js";

// Mounted at /api/v1/platform. Operator reporting across all organisations;
// see the controller for why it is metadata only.
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

router.get("/overview", asyncHandler(controller.overview));
router.get("/signups", asyncHandler(controller.signupsPerDay));
router.get("/users", asyncHandler(controller.users));
router.get("/organisations", asyncHandler(controller.organisations));
router.get("/activity", asyncHandler(controller.activity));

// The one route here that changes anything. See the controller for why
// it exists and what it costs.
router.post("/users/:userId/reset-link", asyncHandler(controller.issueResetLink));

export default router;
