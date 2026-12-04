import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { uploadLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import { fileListQuery, registerSchema, uploadSchema } from "../validators/file.validator.js";
import * as controller from "../controllers/file.controller.js";

const router = Router();

// requireAuth is attached per route, not via router.use(): this router is
// mounted at "/", so a router-level guard would intercept every unmatched
// path under /api/v1 and answer 401 where a 404 belongs.

router.get("/files/status", requireAuth, asyncHandler(controller.status));

router.get(
  "/workspaces/:workspaceId/files",
  requireAuth,
  requireWorkspaceRole("guest"),
  validate({ query: fileListQuery }),
  asyncHandler(controller.list)
);
router.post(
  "/workspaces/:workspaceId/files",
  requireAuth,
  requireWorkspaceRole("member"),
  uploadLimiter,
  validate({ body: uploadSchema }),
  asyncHandler(controller.upload)
);
router.post(
  "/workspaces/:workspaceId/files/sign",
  requireAuth,
  requireWorkspaceRole("member"),
  uploadLimiter,
  asyncHandler(controller.signUpload)
);
router.post(
  "/workspaces/:workspaceId/files/register",
  requireAuth,
  requireWorkspaceRole("member"),
  uploadLimiter,
  validate({ body: registerSchema }),
  asyncHandler(controller.register)
);
router.get(
  "/workspaces/:workspaceId/files/:fileId",
  requireAuth,
  requireWorkspaceRole("guest"),
  validate({ params: idParam("fileId") }),
  asyncHandler(controller.getOne)
);
router.delete(
  "/workspaces/:workspaceId/files/:fileId",
  requireAuth,
  requireWorkspaceRole("member"),
  validate({ params: idParam("fileId") }),
  asyncHandler(controller.remove)
);

export default router;
