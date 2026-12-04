import type { AuraSocket, SocketUser } from "../index.js";
import { SOCKET_EVENTS } from "../rooms.js";
import { realtime } from "../registry.js";
import { User } from "../../models/User.js";
import { listWorkspaceIdsForUser } from "../../services/access.service.js";

const ALLOWED = ["available", "busy", "away", "do_not_disturb", "offline"] as const;
type Presence = (typeof ALLOWED)[number];

export function registerPresenceHandlers(socket: AuraSocket, user: SocketUser): void {
  socket.on(SOCKET_EVENTS.PRESENCE_SET, async (payload: { presence?: string }, ack?: (r: unknown) => void) => {
    const requested = payload?.presence as Presence | undefined;
    if (!requested || !ALLOWED.includes(requested)) {
      ack?.({ ok: false, error: "Unknown availability value." });
      return;
    }

    await User.updateOne({ _id: user.id }, { $set: { presence: requested, lastActiveAt: new Date() } });

    const workspaceIds = await listWorkspaceIdsForUser(user.id);
    for (const workspaceId of workspaceIds) {
      realtime.toWorkspace(workspaceId, SOCKET_EVENTS.PRESENCE_CHANGED, {
        userId: user.id,
        presence: requested,
        // Chosen availability is separate from whether a socket is connected.
        isOnline: realtime.isOnline(user.id),
        at: new Date().toISOString()
      });
    }

    ack?.({ ok: true, presence: requested });
  });
}
