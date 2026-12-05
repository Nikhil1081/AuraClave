import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { authLimiter } from "../middleware/rateLimit.js";
import { mfaCompleteSchema, mfaConfirmSchema, mfaPasswordSchema } from "../validators/auth.validator.js";
import * as controller from "../controllers/mfa.controller.js";

// Mounted at /api/v1/auth/mfa.
const router = Router();

// Enrolment and removal need a session.
router.post("/begin", requireAuth, authLimiter, asyncHandler(controller.begin));
router.post("/confirm", requireAuth, authLimiter, validate({ body: mfaConfirmSchema }), asyncHandler(controller.confirm));
router.post("/disable", requireAuth, authLimiter, validate({ body: mfaPasswordSchema }), asyncHandler(controller.disable));
router.post(
  "/backup-codes",
  requireAuth,
  authLimiter,
  validate({ body: mfaPasswordSchema },),
  asyncHandler(controller.regenerateBackupCodes)
);

// Completing a challenge happens before there is a session, by definition.
router.post("/complete", authLimiter, validate({ body: mfaCompleteSchema }), asyncHandler(controller.complete));

export default router;
