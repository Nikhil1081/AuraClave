import { Schema, model, type Document, type Types } from "mongoose";

export interface IGoogleAccount extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  /** Google's stable subject id. Immutable, unlike the email address. */
  googleUserId: string;
  email: string;
  emailVerified: boolean;
  /** AES-256-GCM sealed. Never selected by default, never serialised. */
  refreshTokenCipher?: string;
  accessTokenCipher?: string;
  accessTokenExpiresAt?: Date;
  /** Exactly what the person consented to, so we never assume a scope we lack. */
  scopes: string[];
  calendarSyncEnabled: boolean;
  lastCalendarSyncAt?: Date;
  connectedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const googleAccountSchema = new Schema<IGoogleAccount>(
  {
    // One Google account per AuraClave user, and vice versa: linking the same
    // Google identity to two accounts would make sign-in ambiguous.
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    googleUserId: { type: String, required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },

    // select:false on both, so a stray find() can never serialise credentials
    // to a client the way an ordinary field would.
    refreshTokenCipher: { type: String, select: false },
    accessTokenCipher: { type: String, select: false },
    accessTokenExpiresAt: { type: Date, select: false },

    scopes: { type: [String], default: [] },
    calendarSyncEnabled: { type: Boolean, default: true },
    lastCalendarSyncAt: { type: Date },
    connectedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

/** Never let credentials leave through a serialised document. */
googleAccountSchema.set("toJSON", {
  transform: (_doc, ret) => {
    const plain = ret as unknown as Record<string, unknown>;
    delete plain.refreshTokenCipher;
    delete plain.accessTokenCipher;
    return plain;
  }
});

export const GoogleAccount = model<IGoogleAccount>("GoogleAccount", googleAccountSchema);
