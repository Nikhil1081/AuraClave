import type { Request, Response } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AuthHandoff } from "../models/AuthHandoff.js";
import { GoogleAccount } from "../models/GoogleAccount.js";
import { MeetingSummary } from "../models/MeetingSummary.js";
import { MeetingTranscript } from "../models/MeetingTranscript.js";
import { User } from "../models/User.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { ok } from "../utils/respond.js";
import { createSecretToken, hashToken } from "../utils/tokens.js";
import { recordAudit } from "../services/audit.service.js";
import { ensureUserSettings, issueSession } from "../services/auth.service.js";
import { canAccessMeeting } from "../services/access.service.js";
import * as google from "../services/google.service.js";

const STATE_TTL_SECONDS = 600;
const HANDOFF_TTL_MS = 2 * 60 * 1000;

type StateClaims = {
  intent: "connect" | "signin";
  uid?: string;
  nonce: string;
  type: "google_oauth_state";
};

/**
 * The `state` parameter, signed so the callback can trust it.
 *
 * Without this, anyone could call the callback with their own authorisation
 * code and have it linked to whichever account happened to be signed in —
 * login CSRF. Signing it with the server's own secret means a state we did not
 * mint will not verify, and the ten-minute expiry bounds how long a captured
 * one is worth anything.
 */
function signState(claims: Omit<StateClaims, "nonce" | "type">): string {
  const payload: StateClaims = { ...claims, nonce: crypto.randomBytes(12).toString("base64url"), type: "google_oauth_state" };
  return jwt.sign(payload, env.jwt.accessSecret, { expiresIn: STATE_TTL_SECONDS });
}

function readState(raw: unknown): StateClaims | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const claims = jwt.verify(raw, env.jwt.accessSecret) as StateClaims;
    return claims.type === "google_oauth_state" ? claims : null;
  } catch {
    return null;
  }
}

/** Where to send the browser when the dance is over. */
function frontendUrl(path: string, params: Record<string, string>): string {
  const base = env.frontendUrls[0] ?? "http://localhost:5173";
  const url = new URL(path, base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export async function status(req: Request, res: Response) {
  const user = currentUser(req);
  const account = await GoogleAccount.findOne({ user: user._id }).lean();

  return ok(res, {
    configured: google.isConfigured(),
    connected: Boolean(account),
    email: account?.email ?? null,
    scopes: account?.scopes ?? [],
    calendarSyncEnabled: account?.calendarSyncEnabled ?? false,
    lastCalendarSyncAt: account?.lastCalendarSyncAt ?? null,
    canUseCalendar: Boolean(account && account.scopes.includes("https://www.googleapis.com/auth/calendar.events")),
    canUseDrive: Boolean(account && account.scopes.includes("https://www.googleapis.com/auth/drive.file"))
  });
}

/**
 * Starts the connect flow for someone already signed in.
 *
 * Returns the URL rather than redirecting: this is called by fetch from the
 * settings page, and a 302 on an XHR would be followed invisibly instead of
 * sending the person to Google.
 */
export async function authorize(req: Request, res: Response) {
  const user = currentUser(req);
  if (!google.isConfigured()) throw ApiError.unavailable(google.UNAVAILABLE);

  // Calendar only when it is asked for. It is the one sensitive scope here,
  // and requesting it brings the unverified-app warning and the 100-user cap
  // along with it. Drive export and sign-in should not pay that price.
  const wantsCalendar = String((req.query as Record<string, unknown>).calendar ?? "") === "true";

  const url = google.buildAuthUrl({
    state: signState({ intent: "connect", uid: String(user._id) }),
    scopes: wantsCalendar
      ? [...google.IDENTITY_SCOPES, ...google.DATA_SCOPES]
      : [...google.IDENTITY_SCOPES, ...google.DRIVE_SCOPES],
    loginHint: user.email
  });
  return ok(res, { url });
}

/** Starts the sign-in flow. Public: there is no session yet, by definition. */
export async function signInStart(_req: Request, res: Response) {
  if (!google.isConfigured()) throw ApiError.unavailable(google.UNAVAILABLE);

  const url = google.buildAuthUrl({
    state: signState({ intent: "signin" }),
    // Identity only. A sign-in button that asks for someone's calendar and
    // files in the same breath is not a sign-in button.
    scopes: google.IDENTITY_SCOPES
  });
  return ok(res, { url });
}

/**
 * Where Google sends the browser back. Always redirects; never returns JSON,
 * because the person is looking at this in a tab.
 */
export async function callback(req: Request, res: Response) {
  const { code, state: rawState, error } = req.query as { code?: string; state?: string; error?: string };

  const state = readState(rawState);
  if (!state) {
    return res.redirect(frontendUrl("/app/settings", { google: "error", reason: "expired" }));
  }

  const failurePath = state.intent === "signin" ? "/auth" : "/app/settings";
  if (error || !code) {
    return res.redirect(frontendUrl(failurePath, { google: "denied" }));
  }

  try {
    const result = await google.exchangeCode(code);

    if (state.intent === "connect") {
      if (!state.uid) return res.redirect(frontendUrl(failurePath, { google: "error", reason: "state" }));
      await linkAccount(new Types.ObjectId(state.uid), result, req);
      return res.redirect(frontendUrl("/app/settings", { google: "connected" }));
    }

    const user = await resolveSignInUser(result, req);
    const { token, hash } = createSecretToken(48);
    await AuthHandoff.create({ codeHash: hash, user: user._id, expiresAt: new Date(Date.now() + HANDOFF_TTL_MS) });
    return res.redirect(frontendUrl("/auth", { google: "signin", code: token }));
  } catch (callbackError) {
    logger.warn("Google callback failed", {
      intent: state.intent,
      error: callbackError instanceof Error ? callbackError.message : "unknown"
    });
    const reason = callbackError instanceof ApiError && callbackError.expose ? callbackError.message : "failed";
    return res.redirect(frontendUrl(failurePath, { google: "error", reason }));
  }
}

/** Attaches a Google identity to an existing AuraClave account. */
async function linkAccount(userId: Types.ObjectId, result: google.ExchangeResult, req: Request): Promise<void> {
  const takenByAnother = await GoogleAccount.findOne({
    googleUserId: result.identity.googleUserId,
    user: { $ne: userId }
  }).lean();
  if (takenByAnother) {
    throw ApiError.conflict("That Google account is already connected to a different AuraClave account.");
  }

  const account = await GoogleAccount.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        googleUserId: result.identity.googleUserId,
        email: result.identity.email,
        emailVerified: result.identity.emailVerified,
        scopes: result.scopes
      },
      $setOnInsert: { connectedAt: new Date(), calendarSyncEnabled: true }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  await google.saveTokens(account._id, {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresInSeconds: result.expiresInSeconds,
    scopes: result.scopes
  });

  recordAudit({ action: "google.connected", actor: userId, targetKind: "GoogleAccount", targetId: account._id }, req);
}

/**
 * Finds or creates the account behind a Google sign-in.
 *
 * Matching on the Google subject id first, then on a verified email address.
 * The verified check is what stops someone registering a Google account with
 * somebody else's address and walking into their AuraClave account; if Google
 * will not vouch for the address, we do not link on it.
 */
async function resolveSignInUser(result: google.ExchangeResult, req: Request) {
  const { identity } = result;

  const existingLink = await GoogleAccount.findOne({ googleUserId: identity.googleUserId });
  if (existingLink) {
    const linked = await User.findById(existingLink.user);
    if (!linked) throw ApiError.badRequest("That account no longer exists.");
    if (linked.disabledAt) throw ApiError.forbidden("This account has been disabled.");
    await google.saveTokens(existingLink._id, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresInSeconds: result.expiresInSeconds
    });
    return linked;
  }

  if (!identity.emailVerified) {
    throw ApiError.badRequest("Google has not verified that email address, so it cannot be used to sign in.");
  }

  const byEmail = await User.findOne({ email: identity.email });
  if (byEmail) {
    if (byEmail.disabledAt) throw ApiError.forbidden("This account has been disabled.");
    await linkAccount(byEmail._id, result, req);
    // Google has vouched for the address, so an account that signed up with a
    // password and never confirmed its email is confirmed by this.
    if (!byEmail.emailVerified) {
      byEmail.emailVerified = true;
      await byEmail.save();
    }
    return byEmail;
  }

  const created = await User.create({
    email: identity.email,
    fullName: identity.fullName?.trim() || identity.email.split("@")[0],
    avatarUrl: identity.picture ?? "",
    emailVerified: true
    // No passwordHash: this account signs in with Google until the person sets
    // a password through the usual reset flow.
  });

  await linkAccount(created._id, result, req);
  recordAudit({ action: "auth.register", actor: created._id, metadata: { via: "google" } }, req);
  return created;
}

/** Exchanges the one-time handoff code for a real session. */
export async function completeSignIn(req: Request, res: Response) {
  const { code } = req.body as { code: string };

  const handoff = await AuthHandoff.findOne({ codeHash: hashToken(code) });
  if (!handoff || handoff.usedAt || handoff.expiresAt < new Date()) {
    throw ApiError.badRequest("That sign-in link has expired. Please try again.");
  }

  // Marked used before the session is issued, so a replay cannot race it.
  handoff.usedAt = new Date();
  await handoff.save();

  const user = await User.findById(handoff.user);
  if (!user) throw ApiError.badRequest("That account no longer exists.");
  if (user.disabledAt) throw ApiError.forbidden("This account has been disabled.");

  user.lastActiveAt = new Date();
  await user.save();
  await ensureUserSettings(user._id);

  const session = await issueSession(user, req);
  recordAudit({ action: "auth.login", actor: user._id, metadata: { via: "google" } }, req);
  return ok(res, session);
}

export async function disconnect(req: Request, res: Response) {
  const user = currentUser(req);
  const account = await GoogleAccount.findOne({ user: user._id }).select("+refreshTokenCipher");
  if (!account) return ok(res, { disconnected: true });

  // Revoke at Google first: deleting our row without this would leave a live
  // grant sitting in the person's Google account with nothing to show for it.
  if (account.refreshTokenCipher) {
    const { open } = await import("../utils/secretBox.js");
    const refreshToken = open(account.refreshTokenCipher, env.google.tokenKey);
    if (refreshToken) await google.revokeAtGoogle(refreshToken);
  }

  await GoogleAccount.deleteOne({ _id: account._id });
  recordAudit({ action: "google.disconnected", actor: user._id }, req);
  return ok(res, { disconnected: true });
}

export async function updateSettings(req: Request, res: Response) {
  const user = currentUser(req);
  const { calendarSyncEnabled } = req.body as { calendarSyncEnabled?: boolean };

  const account = await GoogleAccount.findOneAndUpdate(
    { user: user._id },
    { $set: { ...(calendarSyncEnabled === undefined ? {} : { calendarSyncEnabled }) } },
    { new: true }
  ).lean();
  if (!account) throw ApiError.badRequest("No Google account is connected.");

  return ok(res, { calendarSyncEnabled: account.calendarSyncEnabled });
}

/** The host's Google events for a window, so the Calendar page can merge them. */
export async function calendarEvents(req: Request, res: Response) {
  const user = currentUser(req);
  const { from, to } = req.query as { from?: string; to?: string };

  const account = await GoogleAccount.findOne({ user: user._id }).lean();
  if (!account) return ok(res, { connected: false, events: [] });
  if (!account.scopes.includes("https://www.googleapis.com/auth/calendar.events")) {
    return ok(res, { connected: true, events: [], reason: "Calendar access was not granted." });
  }

  const start = from ? new Date(from) : new Date();
  const end = to ? new Date(to) : new Date(start.getTime() + 31 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw ApiError.badRequest("Give a valid from and to date.");
  }

  const events = await google.listCalendarEvents(user._id, { from: start, to: end });
  return ok(res, { connected: true, events });
}

/**
 * Saves a meeting's transcript and AI notes to the person's Drive as one
 * document. Uses drive.file, so AuraClave can only ever touch what it created.
 */
export async function exportMeetingToDrive(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const account = await GoogleAccount.findOne({ user: user._id }).lean();
  if (!account) throw ApiError.badRequest("Connect your Google account in Settings first.");
  if (!account.scopes.includes("https://www.googleapis.com/auth/drive.file")) {
    throw ApiError.badRequest("Drive access was not granted. Reconnect your Google account to allow it.");
  }

  const [transcript, summary] = await Promise.all([
    MeetingTranscript.findOne({ meeting: meeting._id }).lean(),
    MeetingSummary.findOne({ meeting: meeting._id }).sort({ createdAt: -1 }).lean()
  ]);

  if (!transcript?.fullText && !summary) {
    throw ApiError.badRequest("This meeting has no transcript or notes to save yet.");
  }

  const lines = [
    `# ${meeting.title}`,
    meeting.actualStart ? `When: ${meeting.actualStart.toISOString()}` : "",
    ""
  ];

  if (summary) {
    lines.push("## Summary", summary.executiveSummary || "(none)", "");
    const sections: [string, string[]][] = [
      ["Discussion", summary.discussionPoints],
      ["Decisions", summary.decisions],
      ["Problems", summary.problems],
      ["Suggestions", summary.suggestions],
      ["Follow-ups", summary.followUps]
    ];
    for (const [heading, items] of sections) {
      if (items?.length) lines.push(`## ${heading}`, ...items.map((item) => `- ${item}`), "");
    }
  }

  if (transcript?.fullText) lines.push("## Transcript", transcript.fullText, "");

  const file = await google.uploadToDrive(user._id, {
    name: `AuraClave - ${meeting.title}.md`,
    mimeType: "text/markdown",
    content: lines.filter((line) => line !== undefined).join("\n")
  });

  recordAudit({ action: "google.drive_export", actor: user._id, targetKind: "Meeting", targetId: meeting._id }, req);
  return ok(res, { fileId: file.id, link: file.webViewLink });
}
