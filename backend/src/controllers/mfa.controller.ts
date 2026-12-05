import crypto from "node:crypto";
import type { Request, Response } from "express";
import { User } from "../models/User.js";
import { currentUser } from "../middleware/auth.js";
import { recordAudit } from "../services/audit.service.js";
import {
  beginEnrolment,
  consumeBackupCode,
  generateBackupCodes,
  verifyCode
} from "../services/mfa.service.js";
import { issueSession } from "../services/auth.service.js";
import { ApiError } from "../utils/apiError.js";
import { ok } from "../utils/respond.js";

/**
 * Enrolment is two steps on purpose. The first hands back a secret and a QR
 * code but changes nothing; the second confirms the person can actually
 * produce a code before the factor is switched on. Enabling in one step locks
 * people out of their own accounts when the scan silently failed.
 */

/** Pending enrolments, held until confirmed. Lost on restart, which is fine:
 *  an unconfirmed enrolment is worth nothing and the user simply starts again. */
const pending = new Map<string, { sealedSecret: string; at: number }>();
const PENDING_TTL_MS = 10 * 60 * 1000;

function prunePending() {
  const cutoff = Date.now() - PENDING_TTL_MS;
  for (const [id, entry] of pending) if (entry.at < cutoff) pending.delete(id);
}

export async function begin(req: Request, res: Response) {
  const user = currentUser(req);
  if (user.mfaEnabledAt) throw ApiError.badRequest("Two-factor authentication is already on.");

  prunePending();
  const enrolment = beginEnrolment(user.email);
  pending.set(String(user._id), { sealedSecret: enrolment.sealedSecret, at: Date.now() });

  // The plain secret and URI go to the person enrolling, once. They are not
  // stored unsealed and cannot be fetched again.
  return ok(res, { secret: enrolment.secret, uri: enrolment.uri });
}

export async function confirm(req: Request, res: Response) {
  const user = currentUser(req);
  const { code } = req.body as { code: string };

  prunePending();
  const entry = pending.get(String(user._id));
  if (!entry) throw ApiError.badRequest("That enrolment has expired. Start again.");

  if (!verifyCode(entry.sealedSecret, user.email, code)) {
    throw ApiError.badRequest("That code is not right. Check your authenticator app and try again.");
  }

  const { codes, hashes } = generateBackupCodes();
  await User.updateOne(
    { _id: user._id },
    { $set: { mfaSecret: entry.sealedSecret, mfaEnabledAt: new Date(), mfaBackupCodes: hashes } }
  );
  pending.delete(String(user._id));
  recordAudit({ action: "auth.mfa_enabled", actor: user._id }, req);

  // Shown once. We hold only hashes, so they cannot be re-displayed later.
  return ok(res, { enabled: true, backupCodes: codes });
}

export async function disable(req: Request, res: Response) {
  const user = currentUser(req);
  const { password } = req.body as { password: string };

  const withHash = await User.findById(user._id).select("+passwordHash");
  if (!withHash) throw ApiError.unauthorized();

  // Turning the second factor off is exactly what someone with a stolen
  // session would want to do, so it costs a password.
  const valid = await withHash.comparePassword(password);
  if (!valid) throw ApiError.badRequest("That password is not correct.");

  await User.updateOne(
    { _id: user._id },
    { $unset: { mfaSecret: "", mfaBackupCodes: "" }, $set: { mfaEnabledAt: null } }
  );
  recordAudit({ action: "auth.mfa_disabled", actor: user._id }, req);
  return ok(res, { enabled: false });
}

export async function regenerateBackupCodes(req: Request, res: Response) {
  const user = currentUser(req);
  const { password } = req.body as { password: string };

  const withHash = await User.findById(user._id).select("+passwordHash");
  if (!withHash) throw ApiError.unauthorized();
  if (!withHash.mfaEnabledAt) throw ApiError.badRequest("Two-factor authentication is not on.");
  if (!(await withHash.comparePassword(password))) throw ApiError.badRequest("That password is not correct.");

  const { codes, hashes } = generateBackupCodes();
  await User.updateOne({ _id: user._id }, { $set: { mfaBackupCodes: hashes } });
  recordAudit({ action: "auth.mfa_backup_codes_regenerated", actor: user._id }, req);
  return ok(res, { backupCodes: codes });
}

/**
 * Login challenges. When a password is correct but the account has a second
 * factor, login hands back one of these instead of a session.
 *
 * The challenge carries the user id server-side; the client only ever sees an
 * opaque token, so it cannot nominate whose account it is completing.
 */
const challenges = new Map<string, { userId: string; at: number; attempts: number }>();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function pruneChallenges() {
  const cutoff = Date.now() - CHALLENGE_TTL_MS;
  for (const [token, entry] of challenges) if (entry.at < cutoff) challenges.delete(token);
}

export function createChallenge(userId: string): string {
  pruneChallenges();
  const token = crypto.randomBytes(32).toString("base64url");
  challenges.set(token, { userId, at: Date.now(), attempts: 0 });
  return token;
}

export async function complete(req: Request, res: Response) {
  const { challenge, code } = req.body as { challenge: string; code: string };

  pruneChallenges();
  const entry = challenges.get(challenge);
  if (!entry) throw ApiError.badRequest("That sign-in attempt has expired. Start again.");

  // Guessing a six-digit code is cheap without this.
  entry.attempts += 1;
  if (entry.attempts > MAX_ATTEMPTS) {
    challenges.delete(challenge);
    throw ApiError.badRequest("Too many attempts. Start again.");
  }

  const user = await User.findById(entry.userId).select("+mfaSecret +mfaBackupCodes");
  if (!user || !user.mfaSecret) {
    challenges.delete(challenge);
    throw ApiError.badRequest("That sign-in attempt is no longer valid.");
  }

  let accepted = verifyCode(user.mfaSecret, user.email, code);
  let usedBackup = false;

  if (!accepted && user.mfaBackupCodes?.length) {
    const result = await consumeBackupCode(user.mfaBackupCodes, code);
    if (result.matched) {
      accepted = true;
      usedBackup = true;
      await User.updateOne({ _id: user._id }, { $set: { mfaBackupCodes: result.remaining } });
    }
  }

  if (!accepted) throw ApiError.badRequest("That code is not right.");

  challenges.delete(challenge);
  user.lastActiveAt = new Date();
  await user.save();

  const session = await issueSession(user, req);
  recordAudit({ action: usedBackup ? "auth.login_backup_code" : "auth.login", actor: user._id }, req);
  return ok(res, {
    ...session,
    // Worth surfacing: someone down to their last codes needs to know.
    backupCodesRemaining: usedBackup ? (user.mfaBackupCodes?.length ?? 1) - 1 : undefined
  });
}
