import { AccessToken, RoomServiceClient, WebhookReceiver } from "livekit-server-sdk";
import { env } from "../config/env.js";
import { ApiError } from "../utils/apiError.js";

const UNAVAILABLE =
  "Video meetings are not configured on this server. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.";

export function isLiveKitConfigured(): boolean {
  return env.livekit.configured;
}

function credentials() {
  const { url, apiKey, apiSecret } = env.livekit;
  if (!url || !apiKey || !apiSecret) throw ApiError.unavailable(UNAVAILABLE);
  return { url, apiKey, apiSecret };
}

export interface MeetingGrants {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
  /** Lets a host mute or remove others through the LiveKit data plane. */
  roomAdmin: boolean;
  hidden?: boolean;
}

export async function createMeetingToken(options: {
  roomName: string;
  identity: string;
  name: string;
  metadata?: Record<string, unknown>;
  grants: MeetingGrants;
  ttl?: string;
}): Promise<{ url: string; token: string; expiresIn: string }> {
  const { url, apiKey, apiSecret } = credentials();
  const ttl = options.ttl ?? "4h";

  const token = new AccessToken(apiKey, apiSecret, {
    identity: options.identity,
    name: options.name,
    ttl,
    ...(options.metadata ? { metadata: JSON.stringify(options.metadata) } : {})
  });

  token.addGrant({
    room: options.roomName,
    roomJoin: true,
    canPublish: options.grants.canPublish,
    canSubscribe: options.grants.canSubscribe,
    canPublishData: options.grants.canPublishData,
    roomAdmin: options.grants.roomAdmin,
    hidden: options.grants.hidden ?? false
  });

  return { url, token: await token.toJwt(), expiresIn: ttl };
}

export function roomService(): RoomServiceClient {
  const { url, apiKey, apiSecret } = credentials();
  // The SDK wants an HTTP origin; the browser-facing value is a wss:// URL.
  return new RoomServiceClient(url.replace(/^wss?:\/\//, "https://"), apiKey, apiSecret);
}

export async function removeParticipant(roomName: string, identity: string): Promise<void> {
  await roomService().removeParticipant(roomName, identity);
}

export async function muteParticipantAudio(roomName: string, identity: string, trackSid?: string): Promise<void> {
  const service = roomService();
  let sid = trackSid;
  if (!sid) {
    const participant = await service.getParticipant(roomName, identity);
    // source 2 === MICROPHONE in the LiveKit protocol enum.
    sid = participant.tracks.find((track) => track.source === 2)?.sid;
  }
  if (!sid) throw ApiError.badRequest("That participant has no active microphone track.");
  await service.mutePublishedTrack(roomName, identity, sid, true);
}

export async function listRoomParticipants(roomName: string) {
  try {
    return await roomService().listParticipants(roomName);
  } catch {
    // An empty room is not an error; LiveKit 404s a room with nobody in it.
    return [];
  }
}

export async function closeRoom(roomName: string): Promise<void> {
  try {
    await roomService().deleteRoom(roomName);
  } catch {
    // Already gone.
  }
}

let receiver: WebhookReceiver | null = null;

/**
 * Verifies the Authorization JWT LiveKit sends with each webhook. Without this
 * anyone who learns the URL could post fake room events.
 */
export function verifyWebhook(rawBody: string, authHeader: string | undefined) {
  const { apiKey, apiSecret } = credentials();
  if (!authHeader) throw ApiError.unauthorized("Missing LiveKit webhook signature.");
  if (!receiver) receiver = new WebhookReceiver(apiKey, apiSecret);
  return receiver.receive(rawBody, authHeader);
}
