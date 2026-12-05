import { Schema, model, type Document, type Types } from "mongoose";

/**
 * The short-lived state of a two-step flow, held in the database rather than
 * in process memory.
 *
 * Both kinds used to be Maps on the server. That meant a deploy or a restart
 * — routine on Render — silently invalidated every sign-in part-way through
 * and every half-finished enrolment. Here they survive restarts, and they
 * survive running more than one instance, which an in-memory Map never could.
 *
 * `enrolment` holds a sealed TOTP secret that has not been confirmed yet. It
 * is worth nothing on its own: the factor is not switched on until the person
 * proves they can produce a code from it.
 *
 * `challenge` is a sign-in that has passed the password and still needs a
 * code. Only a hash of the token is stored, so a database dump does not let
 * anyone finish somebody else's sign-in — the same reasoning as AuthHandoff.
 *
 * Mongo expires both by TTL, so nothing has to be swept.
 */
export interface IMfaSession extends Document {
  _id: Types.ObjectId;
  kind: "enrolment" | "challenge";
  user: Types.ObjectId;
  /** Sealed TOTP secret. Enrolments only. */
  sealedSecret?: string;
  /** SHA-256 of the challenge token. Challenges only. */
  tokenHash?: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
}

const mfaSessionSchema = new Schema<IMfaSession>(
  {
    kind: { type: String, enum: ["enrolment", "challenge"], required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sealedSecret: { type: String, select: false },
    tokenHash: { type: String, index: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

mfaSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// One pending enrolment per person: starting a new one replaces the old.
mfaSessionSchema.index({ user: 1, kind: 1 }, { partialFilterExpression: { kind: "enrolment" }, unique: true });

export const MfaSession = model<IMfaSession>("MfaSession", mfaSessionSchema);
