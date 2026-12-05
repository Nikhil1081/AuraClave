import { Schema, model, type Document, type Types } from "mongoose";
import { WORKSPACE_ROLES, type WorkspaceRole } from "../types/roles.js";

export interface IWorkspaceInvitation extends Document {
  workspace: Types.ObjectId;
  email: string;
  role: WorkspaceRole;
  invitedBy: Types.ObjectId;
  tokenHash: string;
  status: "pending" | "accepted" | "declined" | "revoked" | "expired";
  acceptedBy?: Types.ObjectId;
  acceptedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceInvitationSchema = new Schema<IWorkspaceInvitation>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: WORKSPACE_ROLES, default: "member" },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    tokenHash: { type: String, required: true, index: true },
    status: { type: String, enum: ["pending", "accepted", "declined", "revoked", "expired"], default: "pending" },
    acceptedBy: { type: Schema.Types.ObjectId, ref: "User" },
    acceptedAt: { type: Date },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

// One live invite per email per workspace; re-inviting updates the existing row.
workspaceInvitationSchema.index(
  { workspace: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } }
);

export const WorkspaceInvitation = model<IWorkspaceInvitation>("WorkspaceInvitation", workspaceInvitationSchema);
