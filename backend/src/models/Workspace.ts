import { Schema, model, type Document, type Types } from "mongoose";

export interface IWorkspace extends Document {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  iconUrl?: string;
  owner: Types.ObjectId;
  settings: {
    allowGuestInvites: boolean;
    requireAdminApprovalToJoin: boolean;
    defaultMeetingWaitingRoom: boolean;
    allowAiTranscription: boolean;
  };
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<IWorkspace>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 60 },
    description: { type: String, default: "", maxlength: 500 },
    iconUrl: { type: String, default: "", maxlength: 2048 },
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    settings: {
      allowGuestInvites: { type: Boolean, default: false },
      requireAdminApprovalToJoin: { type: Boolean, default: true },
      defaultMeetingWaitingRoom: { type: Boolean, default: false },
      allowAiTranscription: { type: Boolean, default: true }
    },
    archivedAt: { type: Date }
  },
  { timestamps: true }
);

workspaceSchema.index({ name: "text", description: "text" });

export const Workspace = model<IWorkspace>("Workspace", workspaceSchema);
