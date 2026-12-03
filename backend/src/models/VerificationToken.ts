import { Schema, model, type Document, type Types } from "mongoose";

export type VerificationPurpose = "email_verification" | "password_reset";

export interface IVerificationToken extends Document {
  user: Types.ObjectId;
  purpose: VerificationPurpose;
  tokenHash: string;
  usedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const verificationTokenSchema = new Schema<IVerificationToken>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    purpose: { type: String, enum: ["email_verification", "password_reset"], required: true },
    tokenHash: { type: String, required: true, index: true },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

verificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const VerificationToken = model<IVerificationToken>("VerificationToken", verificationTokenSchema);
