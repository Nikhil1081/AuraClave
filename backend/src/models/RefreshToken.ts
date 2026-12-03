import { Schema, model, type Document, type Types } from "mongoose";

export interface IRefreshToken extends Document {
  user: Types.ObjectId;
  tokenHash: string;
  /** Rotation chain: set when this token is exchanged for a new one. */
  replacedBy?: string;
  revokedAt?: Date;
  userAgent?: string;
  ip?: string;
  expiresAt: Date;
  createdAt: Date;
}

const refreshTokenSchema = new Schema<IRefreshToken>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    replacedBy: { type: String },
    revokedAt: { type: Date },
    userAgent: { type: String, maxlength: 400 },
    ip: { type: String, maxlength: 64 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Mongo removes expired sessions on its own; no cleanup job needed.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = model<IRefreshToken>("RefreshToken", refreshTokenSchema);
