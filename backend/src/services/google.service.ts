import { Types } from "mongoose";
import { env } from "../config/env.js";
import { GoogleAccount, type IGoogleAccount } from "../models/GoogleAccount.js";
import { ApiError } from "../utils/apiError.js";
import { open, seal } from "../utils/secretBox.js";
import { logger } from "../config/logger.js";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

/**
 * A provider error the caller is meant to read.
 *
 * ApiError hides 5xx messages by default, which is right for a crash but wrong
 * here: these say things like "reconnect your account", which is exactly what
 * the person needs. Nothing internal is in them.
 */
function providerError(message: string): ApiError {
  return new ApiError(502, message, { code: "google_provider_error", expose: true });
}

export const UNAVAILABLE =
  "Google is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Calendar, Drive and Google sign-in.";

/**
 * Identity only. Requested on the sign-in flow, where asking for calendar and
 * file access at the same time would be a far bigger prompt than the person
 * expects from a sign-in button.
 */
export const IDENTITY_SCOPES = ["openid", "email", "profile"];

/**
 * drive.file is deliberate: it grants access only to files this app itself
 * creates, so connecting AuraClave never exposes the rest of someone's Drive.
 * The broader drive scope would also put the app into Google's restricted-scope
 * review. calendar.events is sensitive but not restricted.
 */
export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"];

/**
 * calendar.events is a *sensitive* scope. Any app configured to request one is
 * capped at 100 users and shows an unverified-app warning until Google
 * approves it, and approval needs a domain we own. drive.file is not
 * sensitive, so Drive export carries none of that.
 *
 * Keeping them apart means the cap only touches people who actually turn on
 * calendar sync, instead of everyone who connects Google for anything.
 */
export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"];

/** Everything, for someone who wants calendar sync too. */
export const DATA_SCOPES = [...CALENDAR_SCOPES, ...DRIVE_SCOPES];

export function isConfigured(): boolean {
  return env.google.configured;
}

function requireConfigured(): { clientId: string; clientSecret: string } {
  if (!env.google.clientId || !env.google.clientSecret) throw ApiError.unavailable(UNAVAILABLE);
  return { clientId: env.google.clientId, clientSecret: env.google.clientSecret };
}

export function buildAuthUrl(options: { state: string; scopes: string[]; loginHint?: string }): string {
  const { clientId } = requireConfigured();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: env.google.redirectUri,
    response_type: "code",
    scope: options.scopes.join(" "),
    state: options.state,
    // offline + consent so Google actually returns a refresh token. Without
    // prompt=consent it only issues one the very first time a person approves
    // the app, so anyone who reconnects later would end up with no way to
    // refresh and the link would quietly stop working after an hour.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true"
  });
  if (options.loginHint) params.set("login_hint", options.loginHint);
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  id_token?: string;
};

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString()
  });

  const payload = (await response.json().catch(() => ({}))) as TokenResponse & {
    error?: string;
    error_description?: string;
  };

  if (!response.ok) {
    // Google's error bodies can carry the client_secret back in some cases, so
    // only the error code is logged and only a generic message is surfaced.
    logger.warn("Google token request failed", { status: response.status, error: payload.error });
    if (payload.error === "invalid_grant") {
      throw ApiError.badRequest("Google rejected that authorisation. Reconnect your Google account and try again.");
    }
    throw providerError("Google rejected the request. Try reconnecting your account.");
  }
  return payload;
}

export type GoogleIdentity = {
  googleUserId: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
  picture?: string;
};

/**
 * Reads the claims out of an ID token.
 *
 * The signature is not checked, and that is safe here precisely because of
 * where this token comes from: every one we read arrives in the body of our own
 * server-to-server HTTPS call to Google's token endpoint, authenticated with
 * the client secret. Google documents that case as not needing verification.
 * An ID token handed to us by a browser would be a different matter — this
 * function must never be pointed at one.
 */
function readIdToken(idToken: string): GoogleIdentity | null {
  const [, payload] = idToken.split(".");
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: string;
      email?: string;
      email_verified?: boolean | string;
      name?: string;
      picture?: string;
      aud?: string;
    };
    if (!claims.sub || !claims.email) return null;
    // Belt and braces: a token minted for a different client must not be
    // accepted even though it reached us over our own authenticated call.
    if (claims.aud && env.google.clientId && claims.aud !== env.google.clientId) return null;
    return {
      googleUserId: claims.sub,
      email: claims.email.toLowerCase(),
      emailVerified: claims.email_verified === true || claims.email_verified === "true",
      fullName: claims.name,
      picture: claims.picture
    };
  } catch {
    return null;
  }
}

export type ExchangeResult = {
  identity: GoogleIdentity;
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scopes: string[];
};

export async function exchangeCode(code: string): Promise<ExchangeResult> {
  const { clientId, clientSecret } = requireConfigured();
  const tokens = await postToken({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: env.google.redirectUri,
    grant_type: "authorization_code"
  });

  const identity = tokens.id_token ? readIdToken(tokens.id_token) : null;
  if (!identity) throw providerError("Google did not return a usable identity for that account.");

  return {
    identity,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresInSeconds: tokens.expires_in,
    scopes: tokens.scope ? tokens.scope.split(" ") : []
  };
}

/** Stores the credentials for a link, encrypting both tokens at rest. */
export async function saveTokens(
  accountId: Types.ObjectId,
  tokens: { accessToken: string; refreshToken?: string; expiresInSeconds: number; scopes?: string[] }
): Promise<void> {
  const key = env.google.tokenKey;
  const update: Record<string, unknown> = {
    accessTokenCipher: seal(tokens.accessToken, key),
    // 60s of slack so a token is never used in the last moments of its life.
    accessTokenExpiresAt: new Date(Date.now() + Math.max(0, tokens.expiresInSeconds - 60) * 1000)
  };
  // Google omits the refresh token on later grants; keep the one we hold
  // rather than overwriting it with nothing.
  if (tokens.refreshToken) update.refreshTokenCipher = seal(tokens.refreshToken, key);
  if (tokens.scopes?.length) update.scopes = tokens.scopes;

  await GoogleAccount.updateOne({ _id: accountId }, { $set: update });
}

/**
 * A usable access token for this account, refreshing it if the cached one has
 * expired. Throws something the caller can show if the link has to be redone.
 */
export async function getAccessToken(userId: Types.ObjectId): Promise<string> {
  const { clientId, clientSecret } = requireConfigured();

  const account = await GoogleAccount.findOne({ user: userId }).select(
    "+refreshTokenCipher +accessTokenCipher +accessTokenExpiresAt"
  );
  if (!account) throw ApiError.badRequest("No Google account is connected. Connect one in Settings first.");

  const key = env.google.tokenKey;

  if (account.accessTokenCipher && account.accessTokenExpiresAt && account.accessTokenExpiresAt > new Date()) {
    const cached = open(account.accessTokenCipher, key);
    if (cached) return cached;
  }

  const refreshToken = account.refreshTokenCipher ? open(account.refreshTokenCipher, key) : null;
  if (!refreshToken) {
    throw ApiError.badRequest("Your Google connection needs to be set up again. Reconnect it in Settings.");
  }

  const tokens = await postToken({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });

  await saveTokens(account._id, {
    accessToken: tokens.access_token,
    expiresInSeconds: tokens.expires_in
  });
  return tokens.access_token;
}

/** Best-effort revocation at Google's end, so disconnecting really disconnects. */
export async function revokeAtGoogle(token: string): Promise<void> {
  try {
    await fetch(REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString()
    });
  } catch (error) {
    logger.warn("Could not revoke a Google token", { error: error instanceof Error ? error.message : "unknown" });
  }
}

export function hasScope(account: Pick<IGoogleAccount, "scopes">, scope: string): boolean {
  return account.scopes.includes(scope);
}

async function googleApi<T>(
  userId: Types.ObjectId,
  url: string,
  init: RequestInit & { body?: string } = {}
): Promise<T> {
  const accessToken = await getAccessToken(userId);
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {})
    }
  });

  if (response.status === 204) return undefined as T;

  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string; status?: string };
  };

  if (!response.ok) {
    const message = payload.error?.message ?? "Google rejected the request.";
    logger.warn("Google API call failed", { status: response.status, url: url.split("?")[0] });
    if (response.status === 401 || response.status === 403) {
      throw ApiError.badRequest(`Google refused that: ${message}. Reconnecting your account in Settings may fix it.`);
    }
    if (response.status === 429) throw ApiError.tooMany("Google is rate limiting this account. Try again shortly.");
    throw providerError(`Google: ${message}`);
  }
  return payload;
}

export type CalendarEventInput = {
  summary: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
  timezone?: string;
  /** Shown as the event's location and in the description, so it is clickable. */
  joinUrl?: string;
  attendeeEmails?: string[];
};

function toGoogleEvent(input: CalendarEventInput) {
  const description = [input.description, input.joinUrl ? `Join: ${input.joinUrl}` : ""]
    .filter(Boolean)
    .join("\n\n");

  return {
    summary: input.summary,
    description: description || undefined,
    location: input.joinUrl || undefined,
    start: { dateTime: input.startsAt.toISOString(), timeZone: input.timezone || "UTC" },
    end: { dateTime: input.endsAt.toISOString(), timeZone: input.timezone || "UTC" },
    // Attendees are listed but Google is told not to email them: AuraClave
    // sends its own invitations, and two sets would be confusing.
    attendees: input.attendeeEmails?.map((email) => ({ email })),
    source: input.joinUrl ? { title: "AuraClave", url: input.joinUrl } : undefined
  };
}

export async function createCalendarEvent(userId: Types.ObjectId, input: CalendarEventInput): Promise<string> {
  const event = await googleApi<{ id: string }>(
    userId,
    `${CALENDAR_API}/calendars/primary/events?sendUpdates=none`,
    { method: "POST", body: JSON.stringify(toGoogleEvent(input)) }
  );
  return event.id;
}

export async function updateCalendarEvent(
  userId: Types.ObjectId,
  eventId: string,
  input: CalendarEventInput
): Promise<void> {
  await googleApi(userId, `${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
    method: "PATCH",
    body: JSON.stringify(toGoogleEvent(input))
  });
}

export async function deleteCalendarEvent(userId: Types.ObjectId, eventId: string): Promise<void> {
  try {
    await googleApi(userId, `${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
      method: "DELETE"
    });
  } catch (error) {
    // Already gone is the outcome we wanted, not a failure worth surfacing.
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
}

export type ExternalEvent = {
  id: string;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  htmlLink?: string;
  location?: string;
  /** True when AuraClave created it, so the UI can avoid showing it twice. */
  fromAuraClave: boolean;
};

export async function listCalendarEvents(
  userId: Types.ObjectId,
  range: { from: Date; to: Date }
): Promise<ExternalEvent[]> {
  const params = new URLSearchParams({
    timeMin: range.from.toISOString(),
    timeMax: range.to.toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250"
  });

  const payload = await googleApi<{
    items?: {
      id: string;
      summary?: string;
      htmlLink?: string;
      location?: string;
      status?: string;
      source?: { title?: string };
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }[];
  }>(userId, `${CALENDAR_API}/calendars/primary/events?${params.toString()}`);

  return (payload.items ?? [])
    .filter((item) => item.status !== "cancelled")
    .map((item) => ({
      id: item.id,
      title: item.summary ?? "(no title)",
      startsAt: item.start?.dateTime ?? item.start?.date ?? null,
      endsAt: item.end?.dateTime ?? item.end?.date ?? null,
      allDay: Boolean(item.start?.date && !item.start?.dateTime),
      htmlLink: item.htmlLink,
      location: item.location,
      fromAuraClave: item.source?.title === "AuraClave"
    }));
}

/** Uploads a file Drive will then own; drive.file keeps it scoped to our own. */
export async function uploadToDrive(
  userId: Types.ObjectId,
  file: { name: string; mimeType: string; content: string | Buffer }
): Promise<{ id: string; webViewLink: string }> {
  const accessToken = await getAccessToken(userId);
  const boundary = `auraclave-${Date.now()}`;
  const metadata = JSON.stringify({ name: file.name, mimeType: file.mimeType });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: ${file.mimeType}\r\n\r\n`),
    Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, "utf8"),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);

  const response = await fetch(`${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,webViewLink`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`
    },
    body: new Uint8Array(body)
  });

  const payload = (await response.json().catch(() => ({}))) as {
    id?: string;
    webViewLink?: string;
    error?: { message?: string };
  };

  if (!response.ok || !payload.id) {
    logger.warn("Drive upload failed", { status: response.status });
    throw providerError(`Google Drive: ${payload.error?.message ?? "the upload was rejected."}`);
  }
  return { id: payload.id, webViewLink: payload.webViewLink ?? `https://drive.google.com/file/d/${payload.id}/view` };
}
