import { Schema, model, type Document, type Types } from "mongoose";

/**
 * Registered as the "File" model. Only metadata lives in MongoDB; the bytes
 * live in Cloudinary.
 */
export interface IFileAsset extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  uploadedBy: Types.ObjectId;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "video" | "audio" | "document" | "other";
  provider: "cloudinary";
  providerPublicId: string;
  url: string;
  secureUrl: string;
  thumbnailUrl?: string;
  /** Scope the file was shared into; governs who may read it. */
  channel?: Types.ObjectId;
  conversation?: Types.ObjectId;
  meeting?: Types.ObjectId;
  message?: Types.ObjectId;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const fileAssetSchema = new Schema<IFileAsset>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, maxlength: 300 },
    mimeType: { type: String, required: true, maxlength: 160 },
    size: { type: Number, required: true, min: 0 },
    kind: { type: String, enum: ["image", "video", "audio", "document", "other"], default: "other" },
    provider: { type: String, enum: ["cloudinary"], default: "cloudinary" },
    providerPublicId: { type: String, required: true },
    url: { type: String, required: true, maxlength: 2048 },
    secureUrl: { type: String, required: true, maxlength: 2048 },
    thumbnailUrl: { type: String, maxlength: 2048 },
    channel: { type: Schema.Types.ObjectId, ref: "Channel" },
    conversation: { type: Schema.Types.ObjectId, ref: "Conversation" },
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting" },
    message: { type: Schema.Types.ObjectId, ref: "Message" },
    deletedAt: { type: Date }
  },
  { timestamps: true }
);

fileAssetSchema.index({ workspace: 1, createdAt: -1 });
fileAssetSchema.index({ channel: 1, createdAt: -1 });
fileAssetSchema.index({ conversation: 1, createdAt: -1 });
fileAssetSchema.index({ name: "text" });

export const FileAsset = model<IFileAsset>("File", fileAssetSchema);
