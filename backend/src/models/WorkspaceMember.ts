import { Schema, model, type Document, type Types } from "mongoose";
import { WORKSPACE_ROLES, type WorkspaceRole } from "../types/roles.js";

/**
 * Membership is its own collection rather than an array on Workspace.
 * "Which workspaces am I in?" is the single most frequent authorisation query
 * in the app, and an embedded array would force a scan of every workspace
 * document on each request. It also keeps membership unbounded in size.
 */
export interface IWorkspaceMember extends Document {
  workspace: Types.ObjectId;
  user: Types.ObjectId;
  role: WorkspaceRole;
  invitedBy?: Types.ObjectId;
  joinedAt: Date;
  lastSeenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceMemberSchema = new Schema<IWorkspaceMember>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, enum: WORKSPACE_ROLES, default: "member", required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User" },
    joinedAt: { type: Date, default: () => new Date() },
    lastSeenAt: { type: Date }
  },
  { timestamps: true }
);

workspaceMemberSchema.index({ workspace: 1, user: 1 }, { unique: true });
workspaceMemberSchema.index({ user: 1, joinedAt: -1 });

export const WorkspaceMember = model<IWorkspaceMember>("WorkspaceMember", workspaceMemberSchema);
