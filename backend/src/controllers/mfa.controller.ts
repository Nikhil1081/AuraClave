import crypto from "node:crypto";
import type { Request, Response } from "express";
import { MfaSession } from "../models/MfaSession.js";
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

const PENDING_TTL_MS = 10 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function begin(req: Request, res: Response) {
  const user = currentUser(req);
  if (user.mfaEnabledAt) throw ApiError.badRequest("Two-factor authentication is already on.");

  const enrolment = beginEnrolment(user.email);
  // Upsert: starting setup again replaces the previous attempt rather than
  // leaving a second secret that would also be accepted.
  await MfaSession.findOneAndUpdate(
    { user: user._id, kind: "enrolment" },
    {
      $set: {
        sealedSecret: enrolment.sealedSecret,
        attempts: 0,
        expiresAt: new Date(Date.now() + PENDING_TTL_MS)
      }
    },
    { upsert: true }
  );

  // The plain secret and URI go to the person enrolling, once. They are not
  // stored unsealed and cannot be fetched again.
  return ok(res, { secret: enrolment.secret, uri: enrolment.uri });
}

export async function confirm(req: Request, res: Response) {
  const user = currentUser(req);
  const { code } = req.body as { code: string };

  const entry = await MfaSession.findOne({
    user: user._id,
    kind: "enrolment",
    expiresAt: { $gt: new Date() }
  }).select("+sealedSecret");
  if (!entry?.sealedSecret) throw ApiError.badRequest("That enrolment has expired. Start again.");

  if (!verifyCode(entry.sealedSecret, user.email, code)) {
    throw ApiError.badRequest("That code is not right. Check your authenticator app and try again.");
  }

  const { codes, hashes } = generateBackupCodes();
  await User.updateOne(
    { _id: user._id },
    { $set: { mfaSecret: entry.sealedSecret, mfaEnabledAt: new Date(), mfaBackupCodes: hashes } }
  );
  await MfaSession.deleteOne({ _id: entry._id });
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
 * opaque token, so it cannot nominate whose account it is completing. Both
 * live in Mongo with a TTL rather than in process memory, so a deploy does
 * not invalidate a sign-in that is halfway through.
 */
export async function createChallenge(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  // Only the hash is stored, so a database dump cannot be used to finish
  // somebody else's sign-in.
  await MfaSession.create({
    kind: "challenge",
    user: userId,
    tokenHash: hashToken(token),
    attempts: 0,
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS)
  });
  return token;
}

export async function complete(req: Request, res: Response) {
  const { challenge, code } = req.body as { challenge: string; code: string };

  // Increment and read in one atomic step, so parallel guesses cannot each
  // see the old count and slip past the limit together.
  const entry = await MfaSession.findOneAndUpdate(
    { kind: "challenge", tokenHash: hashToken(challenge), expiresAt: { $gt: new Date() } },
    { $inc: { attempts: 1 } },
    { new: true }
  );
  if (!entry) throw ApiError.badRequest("That sign-in attempt has expired. Start again.");

  // Guessing a six-digit code is cheap without this.
  if (entry.attempts > MAX_ATTEMPTS) {
    await MfaSession.deleteOne({ _id: entry._id });
    throw ApiError.badRequest("Too many attempts. Start again.");
  }

  const user = await User.findById(entry.user).select("+mfaSecret +mfaBackupCodes");
  if (!user || !user.mfaSecret) {
    await MfaSession.deleteOne({ _id: entry._id });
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

  await MfaSession.deleteOne({ _id: entry._id });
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
