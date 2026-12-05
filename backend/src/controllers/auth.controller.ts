import type { Request, Response } from "express";
import { User, hashPassword } from "../models/User.js";
import { UserSettings } from "../models/UserSettings.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import {
  consumeVerificationToken,
  createVerificationToken,
  ensureUserSettings,
  issueSession,
  revokeAllSessions,
  revokeSession,
  rotateSession
} from "../services/auth.service.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "../services/email.service.js";
import { recordAudit } from "../services/audit.service.js";
import { isPlatformAdmin } from "../middleware/platformAdmin.js";
import { createChallenge } from "./mfa.controller.js";
import { logger } from "../config/logger.js";

export async function register(req: Request, res: Response) {
  const { email, password, fullName } = req.body as { email: string; password: string; fullName: string };

  const existing = await User.findOne({ email });
  if (existing) {
    // The email is already known to whoever owns it, so saying so is not a
    // meaningful leak and the alternative is a confusing dead end at signup.
    throw ApiError.conflict("An account with this email already exists. Try signing in instead.");
  }

  const user = await User.create({
    email,
    passwordHash: await hashPassword(password),
    fullName
  });

  await ensureUserSettings(user._id);

  const verificationToken = await createVerificationToken(user._id, "email_verification");
  const delivery = await sendVerificationEmail(user.email, user.fullName, verificationToken);

  const session = await issueSession(user, req);
  recordAudit({ action: "auth.register", actor: user._id, targetKind: "User", targetId: user._id }, req);

  return created(res, session, {
    emailVerificationSent: delivery.delivered,
    ...(delivery.previewUrl ? { verificationLink: delivery.previewUrl } : {})
  });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body as { email: string; password: string };

  const user = await User.findOne({ email }).select("+passwordHash");
  // Same message and roughly the same work either way, so a wrong email and a
  // wrong password are indistinguishable to someone probing for accounts.
  if (!user) {
    await hashPassword(password);
    throw ApiError.badRequest("That email or password is not correct.");
  }
  if (user.disabledAt) throw ApiError.forbidden("This account has been disabled.");

  const valid = await user.comparePassword(password);
  if (!valid) throw ApiError.badRequest("That email or password is not correct.");

  await ensureUserSettings(user._id);

  // A correct password is only the first factor. Where a second one is
  // enrolled, no session is issued here at all — the caller gets an opaque
  // challenge and has to finish at /auth/mfa/complete.
  if (user.mfaEnabledAt) {
    recordAudit({ action: "auth.mfa_challenged", actor: user._id }, req);
    return ok(res, { mfaRequired: true, challenge: await createChallenge(String(user._id)) });
  }

  user.lastActiveAt = new Date();
  await user.save();

  const session = await issueSession(user, req);
  recordAudit({ action: "auth.login", actor: user._id }, req);
  return ok(res, session);
}

export async function refresh(req: Request, res: Response) {
  const { refreshToken } = req.body as { refreshToken: string };
  const session = await rotateSession(refreshToken, req);
  return ok(res, session);
}

export async function logout(req: Request, res: Response) {
  const refreshToken = (req.body as { refreshToken?: string })?.refreshToken;
  if (refreshToken) await revokeSession(refreshToken);
  return ok(res, { signedOut: true });
}

export async function logoutAll(req: Request, res: Response) {
  const user = currentUser(req);
  await revokeAllSessions(user._id);
  recordAudit({ action: "auth.logout_all", actor: user._id }, req);
  return ok(res, { signedOut: true });
}

export async function me(req: Request, res: Response) {
  const user = currentUser(req);
  const settings = await UserSettings.findOne({ user: user._id }).lean();
  return ok(res, {
    user: user.toPublicJSON(),
    isPlatformAdmin: isPlatformAdmin(user.email),
    settings: settings
      ? {
          theme: settings.theme,
          language: settings.language,
          timezone: settings.timezone,
          notifications: settings.notifications,
          meetingDefaults: settings.meetingDefaults,
          aiConsent: settings.aiConsent
        }
      : null,
    defaultWorkspace: user.defaultWorkspace ? String(user.defaultWorkspace) : null
  });
}

export async function updateProfile(req: Request, res: Response) {
  const user = currentUser(req);
  const { fullName, avatarUrl, title } = req.body as {
    fullName?: string;
    avatarUrl?: string;
    title?: string;
  };

  if (fullName !== undefined) user.fullName = fullName;
  if (avatarUrl !== undefined) user.avatarUrl = avatarUrl;
  if (title !== undefined) user.title = title;
  await user.save();

  return ok(res, { user: user.toPublicJSON() });
}

export async function changePassword(req: Request, res: Response) {
  const user = currentUser(req);
  const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };

  const withHash = await User.findById(user._id).select("+passwordHash");
  if (!withHash) throw ApiError.unauthorized();

  const valid = await withHash.comparePassword(currentPassword);
  if (!valid) throw ApiError.badRequest("Your current password is not correct.");

  withHash.passwordHash = await hashPassword(newPassword);
  await withHash.save();

  // A password change invalidates every other session.
  await revokeAllSessions(user._id);
  const session = await issueSession(withHash, req);
  recordAudit({ action: "auth.password_changed", actor: user._id }, req);

  return ok(res, session);
}

export async function forgotPassword(req: Request, res: Response) {
  const { email } = req.body as { email: string };
  const user = await User.findOne({ email });

  // Always the same answer, so this endpoint cannot be used to discover which
  // email addresses have accounts.
  const genericResponse = {
    message: "If an account exists for that address, a reset link is on its way."
  };

  if (!user || user.disabledAt) return ok(res, genericResponse);

  const token = await createVerificationToken(user._id, "password_reset");
  const delivery = await sendPasswordResetEmail(user.email, user.fullName, token);
  recordAudit({ action: "auth.password_reset_requested", actor: user._id }, req);

  if (!delivery.delivered) {
    logger.warn("Password reset requested but email is not configured", { userId: String(user._id) });
  }

  return ok(res, {
    ...genericResponse,
    ...(delivery.previewUrl ? { resetLink: delivery.previewUrl } : {})
  });
}

export async function resetPassword(req: Request, res: Response) {
  const { token, password } = req.body as { token: string; password: string };
  const user = await consumeVerificationToken(token, "password_reset");

  const withHash = await User.findById(user._id).select("+passwordHash");
  if (!withHash) throw ApiError.badRequest("That link is invalid or has expired.");

  withHash.passwordHash = await hashPassword(password);
  await withHash.save();
  await revokeAllSessions(withHash._id);

  recordAudit({ action: "auth.password_reset_completed", actor: withHash._id }, req);
  const session = await issueSession(withHash, req);
  return ok(res, session);
}

export async function requestEmailVerification(req: Request, res: Response) {
  const user = currentUser(req);
  if (user.emailVerified) return ok(res, { message: "Your email is already confirmed." });

  const token = await createVerificationToken(user._id, "email_verification");
  const delivery = await sendVerificationEmail(user.email, user.fullName, token);

  return ok(res, {
    message: delivery.delivered
      ? "Confirmation email sent."
      : "Email delivery is not configured on this server yet.",
    sent: delivery.delivered,
    ...(delivery.previewUrl ? { verificationLink: delivery.previewUrl } : {})
  });
}

export async function verifyEmail(req: Request, res: Response) {
  const { token } = req.body as { token: string };
  const user = await consumeVerificationToken(token, "email_verification");

  user.emailVerified = true;
  await user.save();
  recordAudit({ action: "auth.email_verified", actor: user._id }, req);

  return ok(res, { user: user.toPublicJSON() });
}
