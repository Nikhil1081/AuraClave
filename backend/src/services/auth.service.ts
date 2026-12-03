import type { Request } from "express";
import { Types } from "mongoose";
import { env } from "../config/env.js";
import { RefreshToken } from "../models/RefreshToken.js";
import { User, type IUser, type PublicUser } from "../models/User.js";
import { UserSettings } from "../models/UserSettings.js";
import { VerificationToken, type VerificationPurpose } from "../models/VerificationToken.js";
import { signAccessToken } from "../middleware/auth.js";
import { createSecretToken, hashToken } from "../utils/tokens.js";
import { ApiError } from "../utils/apiError.js";
import { logger } from "../config/logger.js";

export interface AuthPayload {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

function refreshExpiry(): Date {
  return new Date(Date.now() + env.jwt.refreshTtlDays * 24 * 60 * 60 * 1000);
}

/**
 * Issues an access/refresh pair. The refresh token is a random secret stored
 * only as a SHA-256 hash, so a database leak does not hand out live sessions.
 */
export async function issueSession(user: IUser, req?: Request): Promise<AuthPayload> {
  const { token, hash } = createSecretToken(48);

  await RefreshToken.create({
    user: user._id,
    tokenHash: hash,
    expiresAt: refreshExpiry(),
    userAgent: req?.headers["user-agent"]?.slice(0, 400),
    ip: req?.ip
  });

  return {
    user: user.toPublicJSON(),
    accessToken: signAccessToken(String(user._id), user.email),
    refreshToken: token,
    expiresIn: env.jwt.accessTtl
  };
}

/**
 * Rotates a refresh token: the presented token is revoked and a new one
 * issued. If a revoked token is presented again that is a replay, and every
 * session for the user is dropped.
 */
export async function rotateSession(presented: string, req?: Request): Promise<AuthPayload> {
  const hash = hashToken(presented);
  const existing = await RefreshToken.findOne({ tokenHash: hash });

  if (!existing) throw ApiError.unauthorized("Your session has expired. Please sign in again.");

  if (existing.revokedAt) {
    logger.warn("Reused refresh token detected; revoking all sessions", { userId: String(existing.user) });
    await RefreshToken.updateMany(
      { user: existing.user, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } }
    );
    throw ApiError.unauthorized("This session is no longer valid. Please sign in again.");
  }

  if (existing.expiresAt.getTime() < Date.now()) {
    throw ApiError.unauthorized("Your session has expired. Please sign in again.");
  }

  const user = await User.findById(existing.user);
  if (!user) throw ApiError.unauthorized("Your account could not be found.");
  if (user.disabledAt) throw ApiError.forbidden("This account has been disabled.");

  const next = await issueSession(user, req);
  existing.revokedAt = new Date();
  existing.replacedBy = hashToken(next.refreshToken);
  await existing.save();

  return next;
}

export async function revokeSession(presented: string): Promise<void> {
  await RefreshToken.updateOne(
    { tokenHash: hashToken(presented), revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
}

export async function revokeAllSessions(userId: Types.ObjectId | string): Promise<void> {
  await RefreshToken.updateMany(
    { user: userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
}

const TOKEN_TTL_MS: Record<VerificationPurpose, number> = {
  email_verification: 24 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000
};

export async function createVerificationToken(
  userId: Types.ObjectId,
  purpose: VerificationPurpose
): Promise<string> {
  // One live token per purpose: issuing a new one invalidates the previous.
  await VerificationToken.deleteMany({ user: userId, purpose, usedAt: { $exists: false } });
  const { token, hash } = createSecretToken(32);
  await VerificationToken.create({
    user: userId,
    purpose,
    tokenHash: hash,
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS[purpose])
  });
  return token;
}

export async function consumeVerificationToken(
  token: string,
  purpose: VerificationPurpose
): Promise<IUser> {
  const record = await VerificationToken.findOne({ tokenHash: hashToken(token), purpose });
  if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
    throw ApiError.badRequest("That link is invalid or has expired. Please request a new one.");
  }

  const user = await User.findById(record.user);
  if (!user) throw ApiError.badRequest("That link is invalid or has expired.");

  record.usedAt = new Date();
  await record.save();
  return user;
}

/** Created on registration so notification preferences always have a row. */
export async function ensureUserSettings(userId: Types.ObjectId): Promise<void> {
  await UserSettings.findOneAndUpdate(
    { user: userId },
    { $setOnInsert: { user: userId } },
    { upsert: true }
  );
}
