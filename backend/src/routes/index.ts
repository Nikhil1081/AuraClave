import { Router } from "express";
import authRoutes from "./auth.routes.js";
import userRoutes from "./user.routes.js";
import workspaceRoutes from "./workspace.routes.js";
import teamRoutes from "./team.routes.js";
import channelRoutes from "./channel.routes.js";
import conversationRoutes from "./conversation.routes.js";
import messageRoutes from "./message.routes.js";
import meetingRoutes from "./meeting.routes.js";
import taskRoutes from "./task.routes.js";
import notificationRoutes from "./notification.routes.js";
import fileRoutes from "./file.routes.js";
import aiRoutes from "./ai.routes.js";
import searchRoutes from "./search.routes.js";
import googleRoutes from "./google.routes.js";
import adminRoutes from "./admin.routes.js";
import platformRoutes from "./platform.routes.js";
import mfaRoutes from "./mfa.routes.js";
import dashboardRoutes from "./dashboard.routes.js";

const router = Router();

router.use("/auth/mfa", mfaRoutes);
router.use("/auth", authRoutes);
router.use("/users", userRoutes);
router.use("/meetings", meetingRoutes);
router.use("/notifications", notificationRoutes);
router.use("/ai", aiRoutes);
router.use("/search", searchRoutes);
router.use("/integrations/google", googleRoutes);
router.use("/platform", platformRoutes);

// Nested under a workspace, which is where the role check happens.
router.use("/workspaces/:workspaceId/teams", teamRoutes);
router.use("/workspaces/:workspaceId/tasks", taskRoutes);
router.use("/workspaces/:workspaceId/admin", adminRoutes);
router.use("/workspaces/:workspaceId/dashboard", dashboardRoutes);
router.use("/workspaces", workspaceRoutes);

// These declare their own full paths because they span both
// /workspaces/:id/... and /channels/:id/... style routes.
router.use("/", channelRoutes);
router.use("/", conversationRoutes);
router.use("/", messageRoutes);
router.use("/", fileRoutes);

export default router;
