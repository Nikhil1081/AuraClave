import { Schema, model, type Document, type Types } from "mongoose";

/**
 * A single-use code that turns a completed Google sign-in into a session.
 *
 * Google sends the browser back to this API with a plain redirect, so there is
 * no response body to put tokens in, and putting them in the redirect URL would
 * write a live credential into browser history, the Referer header and any
 * proxy log along the way. Instead the callback mints one of these, redirects
 * with only this code, and the frontend posts it straight back to exchange it
 * for a real session.
 *
 * Only the hash is stored, it is valid for two minutes, and redeeming it marks
 * it used so a code captured from history is worthless.
 */
export interface IAuthHandoff extends Document {
  _id: Types.ObjectId;
  codeHash: string;
  user: Types.ObjectId;
  usedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const authHandoffSchema = new Schema<IAuthHandoff>(
  {
    codeHash: { type: String, required: true, unique: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Mongo clears them out; nothing to schedule.
authHandoffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthHandoff = model<IAuthHandoff>("AuthHandoff", authHandoffSchema);
