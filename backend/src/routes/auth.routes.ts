import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { authLimiter, passwordResetLimiter } from "../middleware/rateLimit.js";
import * as controller from "../controllers/auth.controller.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
  verifyEmailSchema
} from "../validators/auth.validator.js";

const router = Router();

router.post("/register", authLimiter, validate({ body: registerSchema }), asyncHandler(controller.register));
router.post("/login", authLimiter, validate({ body: loginSchema }), asyncHandler(controller.login));
router.post("/refresh", validate({ body: refreshSchema }), asyncHandler(controller.refresh));
router.post("/logout", asyncHandler(controller.logout));
router.post("/logout-all", requireAuth, asyncHandler(controller.logoutAll));

router.get("/me", requireAuth, asyncHandler(controller.me));
router.patch("/me", requireAuth, validate({ body: updateProfileSchema }), asyncHandler(controller.updateProfile));

router.post(
  "/change-password",
  requireAuth,
  authLimiter,
  validate({ body: changePasswordSchema }),
  asyncHandler(controller.changePassword)
);
router.post(
  "/forgot-password",
  passwordResetLimiter,
  validate({ body: forgotPasswordSchema }),
  asyncHandler(controller.forgotPassword)
);
router.post(
  "/reset-password",
  passwordResetLimiter,
  validate({ body: resetPasswordSchema }),
  asyncHandler(controller.resetPassword)
);

router.post("/verify-email/request", requireAuth, passwordResetLimiter, asyncHandler(controller.requestEmailVerification));
router.post("/verify-email", validate({ body: verifyEmailSchema }), asyncHandler(controller.verifyEmail));

export default router;
