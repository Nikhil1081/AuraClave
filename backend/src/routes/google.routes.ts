import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import * as controller from "../controllers/google.controller.js";

const router = Router();

/**
 * The callback is deliberately outside requireAuth: Google redirects the
 * browser here with no Authorization header, and the signed `state` is what
 * establishes who the request belongs to.
 */
router.get("/callback", asyncHandler(controller.callback));

router.get("/signin", writeLimiter, asyncHandler(controller.signInStart));
router.post(
  "/signin/complete",
  writeLimiter,
  validate({ body: z.object({ code: z.string().min(10).max(200) }) }),
  asyncHandler(controller.completeSignIn)
);

router.get("/status", requireAuth, asyncHandler(controller.status));
router.get("/authorize", requireAuth, writeLimiter, asyncHandler(controller.authorize));
router.patch(
  "/settings",
  requireAuth,
  validate({ body: z.object({ calendarSyncEnabled: z.boolean().optional() }) }),
  asyncHandler(controller.updateSettings)
);
router.get("/calendar/events", requireAuth, asyncHandler(controller.calendarEvents));
router.post(
  "/drive/meetings/:meetingId",
  requireAuth,
  writeLimiter,
  validate({ params: z.object({ meetingId: z.string().regex(/^[a-f\d]{24}$/i, "Not a valid id.") }) }),
  asyncHandler(controller.exportMeetingToDrive)
);
router.delete("/", requireAuth, asyncHandler(controller.disconnect));

export default router;
