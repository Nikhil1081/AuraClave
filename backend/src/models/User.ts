import { Schema, model, type Document, type Types } from "mongoose";
import bcrypt from "bcryptjs";

export interface IUser extends Document {
  _id: Types.ObjectId;
  email: string;
  /** Absent on an account created through Google sign-in that has never set one. */
  passwordHash?: string;
  /** Sealed TOTP secret. Present only once enrolment has been confirmed. */
  mfaSecret?: string;
  mfaEnabledAt?: Date | null;
  /** bcrypt hashes of single-use recovery codes. */
  mfaBackupCodes?: string[];
  fullName: string;
  avatarUrl?: string;
  title?: string;
  emailVerified: boolean;
  /** "online" is derived from socket presence; this is the user's chosen availability. */
  presence: "available" | "busy" | "away" | "do_not_disturb" | "offline";
  isOnline: boolean;
  lastActiveAt: Date;
  defaultWorkspace?: Types.ObjectId;
  disabledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidate: string): Promise<boolean>;
  toPublicJSON(): PublicUser;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string;
  title: string;
  presence: IUser["presence"];
  isOnline: boolean;
  lastActiveAt: Date;
  emailVerified: boolean;
  mfaEnabled: boolean;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: [true, "An email address is required."],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please provide a valid email address."]
    },
    // select:false so a stray `User.find()` can never serialise hashes to a client.
    //
    // Not required: an account created through Google sign-in has no password
    // until the person sets one. Password login rejects such an account the
    // same way it rejects a wrong password — see comparePassword below.
    passwordHash: { type: String, select: false },
    // Never travels with an ordinary user read; both are select:false so a
    // careless .find() cannot leak a second factor into a response.
    mfaSecret: { type: String, select: false },
    mfaEnabledAt: { type: Date, default: null },
    mfaBackupCodes: { type: [String], select: false, default: undefined },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    avatarUrl: { type: String, default: "", maxlength: 2048 },
    title: { type: String, default: "", maxlength: 120 },
    emailVerified: { type: Boolean, default: false },
    presence: {
      type: String,
      enum: ["available", "busy", "away", "do_not_disturb", "offline"],
      default: "available"
    },
    isOnline: { type: Boolean, default: false },
    lastActiveAt: { type: Date, default: () => new Date() },
    defaultWorkspace: { type: Schema.Types.ObjectId, ref: "Workspace" },
    disabledAt: { type: Date }
  },
  { timestamps: true }
);

userSchema.index({ fullName: "text", email: "text" });
userSchema.index({ isOnline: 1, lastActiveAt: -1 });

userSchema.methods.comparePassword = async function (candidate: string): Promise<boolean> {
  // An account with no password signs in through Google only. Comparing against
  // a dummy hash rather than returning early keeps the timing of this path in
  // line with a wrong password, so the response cannot be used to work out
  // which accounts exist or how they sign in.
  if (!this.passwordHash) {
    await bcrypt.compare(candidate, "$2b$12$ssssssssssssssssssssssssssssssssssssssssssssssssssssS");
    return false;
  }
  return bcrypt.compare(candidate, this.passwordHash);
};

userSchema.methods.toPublicJSON = function (): PublicUser {
  return {
    id: String(this._id),
    email: this.email,
    fullName: this.fullName,
    avatarUrl: this.avatarUrl ?? "",
    title: this.title ?? "",
    presence: this.presence,
    isOnline: this.isOnline,
    lastActiveAt: this.lastActiveAt,
    emailVerified: this.emailVerified,
    mfaEnabled: Boolean(this.mfaEnabledAt)
  };
};

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export const User = model<IUser>("User", userSchema);
