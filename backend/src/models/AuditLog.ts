import { Schema, model, type Document, type Types } from "mongoose";

export interface IAuditLog extends Document {
  workspace?: Types.ObjectId;
  actor?: Types.ObjectId;
  action: string;
  targetKind?: string;
  targetId?: Types.ObjectId;
  /** Never put credentials or message bodies here. */
  metadata?: Record<string, unknown>;
  ip?: string;
  userAgent?: string;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", index: true },
    actor: { type: Schema.Types.ObjectId, ref: "User", index: true },
    action: { type: String, required: true, maxlength: 120 },
    targetKind: { type: String, maxlength: 60 },
    targetId: { type: Schema.Types.ObjectId },
    metadata: { type: Schema.Types.Mixed },
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 400 }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ workspace: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });

export const AuditLog = model<IAuditLog>("AuditLog", auditLogSchema);
