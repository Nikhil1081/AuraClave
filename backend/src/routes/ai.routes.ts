import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { aiLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import {
  appendTranscriptSchema,
  approveProposalsSchema,
  askAssistantSchema,
  assistTextSchema,
  editSummarySchema,
  generateSummarySchema,
  memorySearchQuery,
  rejectProposalsSchema,
  transcribeSchema
} from "../validators/ai.validator.js";
import * as controller from "../controllers/ai.controller.js";

const router = Router();
router.use(requireAuth);

// Lets the UI hide AI features honestly rather than failing on click.
router.get("/status", asyncHandler(controller.status));

router.get("/memory/search", validate({ query: memorySearchQuery }), asyncHandler(controller.searchMemory));
router.post("/assist", aiLimiter, validate({ body: assistTextSchema }), asyncHandler(controller.assist));
router.post("/ask", aiLimiter, validate({ body: askAssistantSchema }), asyncHandler(controller.ask));

router.get(
  "/meetings/:meetingId/transcript",
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.getTranscript)
);
router.post(
  "/meetings/:meetingId/transcript",
  validate({ params: idParam("meetingId"), body: appendTranscriptSchema }),
  asyncHandler(controller.appendTranscript)
);
router.post(
  "/meetings/:meetingId/transcribe",
  aiLimiter,
  validate({ params: idParam("meetingId"), body: transcribeSchema }),
  asyncHandler(controller.transcribeRecording)
);

router.get("/meetings/:meetingId/summaries", validate({ params: idParam("meetingId") }), asyncHandler(controller.listSummaries));
router.post(
  "/meetings/:meetingId/summaries",
  aiLimiter,
  validate({ params: idParam("meetingId"), body: generateSummarySchema }),
  asyncHandler(controller.createSummary)
);
router.patch(
  "/summaries/:summaryId",
  validate({ params: idParam("summaryId"), body: editSummarySchema }),
  asyncHandler(controller.editSummary)
);

router.post(
  "/meetings/:meetingId/action-items",
  aiLimiter,
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.extractTasks)
);
router.get(
  "/meetings/:meetingId/action-items",
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.listProposals)
);
router.post(
  "/meetings/:meetingId/action-items/approve",
  validate({ params: idParam("meetingId"), body: approveProposalsSchema }),
  asyncHandler(controller.approveProposals)
);
router.post(
  "/meetings/:meetingId/action-items/reject",
  validate({ params: idParam("meetingId"), body: rejectProposalsSchema }),
  asyncHandler(controller.rejectProposals)
);

router.post(
  "/meetings/:meetingId/catch-up",
  aiLimiter,
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.catchUp)
);

export default router;
