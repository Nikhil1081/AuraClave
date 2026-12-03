# AuraClave Socket.IO events

Path: `/socket.io` on the same origin as the API.

---

## Connecting

Authentication happens in the handshake. A socket with no valid access token is
rejected before it can join anything, so there is no window in which a
connection exists but is unidentified.

```ts
import { io } from "socket.io-client";

const socket = io(API_URL, {
  path: "/socket.io",
  auth: { token: accessToken },        // required
  transports: ["websocket", "polling"]
});
```

The token is read at connect time, so a reconnect after a token refresh picks up
the new one. `connect_error` with `"Invalid or expired token."` usually means the
tab slept past the access-token TTL; the next HTTP call refreshes it and the
reconnect succeeds.

### On connect

The server joins the socket to the user's personal room and to every workspace
they belong to, then emits:

```ts
socket.on("connected", ({ userId, workspaces, serverTime }) => { /* ... */ });
```

Workspace rooms are joined automatically, so workspace-wide events (presence,
new channels, invitations) need no extra round-trip.

### Rooms

| Room | Who is in it |
|---|---|
| `user:<userId>` | Every device of one person |
| `workspace:<workspaceId>` | Every connected member |
| `channel:<channelId>` | Members who have the channel open |
| `conversation:<conversationId>` | Participants who have it open |
| `meeting:<meetingId>` | People in the meeting |

Channel, conversation and meeting rooms are joined on request, and **each join
is an authorisation decision** checked against the same access service the HTTP
routes use. A socket cannot reach data an HTTP request would refuse.

```ts
socket.emit("channel:join", channelId, (result) => {
  if (!result.ok) console.warn(result.error);
});
```

---

## Client → server

| Event | Payload | Ack | Notes |
|---|---|---|---|
| `channel:join` | `channelId` | `{ ok, room? , error? }` | Membership or public visibility required |
| `channel:leave` | `channelId` | — | |
| `conversation:join` | `conversationId` | `{ ok, ... }` | Participants only |
| `conversation:leave` | `conversationId` | — | |
| `meeting:join` | `meetingId` | `{ ok, ... }` | Subscribes to meeting events; **not** the media join |
| `meeting:leave` | `meetingId` | — | |
| `typing:start` | `{ scope, id }` | — | `scope` is `channel` or `conversation`. Throttled server-side to one per 1.5s |
| `typing:stop` | `{ scope, id }` | — | |
| `message:mark_read` | `{ scope, id, messageId? }` | `{ ok }` | Persists the read mark and the receipt |
| `presence:set` | `{ presence }` | `{ ok, presence }` | `available` \| `busy` \| `away` \| `do_not_disturb` \| `offline` |
| `meeting:caption` | `{ meetingId, text, language?, isFinal? }` | — | Relayed to the room. **Only a final segment is stored, and only with consent** |
| `meeting:reaction` | `{ meetingId, emoji }` | — | Relayed only, never stored |
| `meeting:hand` | `{ meetingId, raised }` | — | Relayed only |
| `heartbeat` | — | — | Touches `lastActiveAt` |

Typing indicators are broadcast only, never written to MongoDB: they are
high-frequency and worthless a second later. Read receipts **are** persisted,
because an unread badge has to survive a reload.

---

## Server → client

### Messages

| Event | Payload |
|---|---|
| `message:new` | `{ message }` — the full serialized message |
| `message:updated` | `{ message }` — after an edit |
| `message:deleted` | `{ messageId, channelId, conversationId, deletedBy }` |
| `message:reaction` | `{ messageId, reactions }` — the whole reaction array |
| `message:read` | `{ scope, id, userId, messageId, readAt }` |
| `typing` | `{ scope, id, userId, fullName, typing }` |
| `unread:changed` | `{ scope, id, unread? , unreadCount? }` |

A client that posts over HTTP also receives its own `message:new`. Deduplicate
by id rather than suppressing the echo — the HTTP response is authoritative and
may arrive either side of the socket event.

### Presence and notifications

| Event | Payload |
|---|---|
| `presence:changed` | `{ userId, isOnline, presence?, at }` |
| `notification:new` | `{ notification, unreadCount }` |

`isOnline` is socket connectivity; `presence` is the availability the person
chose. They are independent — someone can be connected and set to "away".
Offline is only emitted when the **last** socket for that user disconnects, so
closing one tab of three does not flip the dot.

### Channels, conversations, teams

| Event | Payload |
|---|---|
| `channel:created` | `{ channel }`, or `{ kind: "team", team }` |
| `channel:updated` | `{ channel }`, or `{ channelId, pinned }`, or `{ channelId, archived }` |
| `conversation:created` | `{ conversationId, type, name? }` |

### Meetings

| Event | Payload | Sent to |
|---|---|---|
| `meeting:updated` | `{ meetingId, status, actualStart?, actualEnd?, durationSeconds? }` | Meeting room |
| `meeting:waiting_list` | `{ meetingId, roomName, participant }` | **The host's personal room** |
| `meeting:admission` | `{ meetingId, roomName, admission }` | **The waiting person's personal room** |
| `meeting:participant` | `{ meetingId, userId, left, at }` | Meeting room |
| `meeting:caption` | `{ meetingId, speaker, speakerLabel, text, language, isFinal, at }` | Meeting room |
| `meeting:reaction` | `{ meetingId, userId, fullName, emoji, at }` | Meeting room |
| `meeting:hand` | `{ meetingId, userId, fullName, raised, at }` | Meeting room |

`meeting:waiting_list` and `meeting:admission` go to personal rooms, not the
meeting room — a waiting participant is not in the meeting room yet, which is
exactly why polling was needed before and is not now.

### Tasks and AI

| Event | Payload |
|---|---|
| `task:created` | `{ task }` |
| `task:updated` | `{ task }`, or `{ taskId, commentCount }` |
| `ai:summary_ready` | `{ meetingId, summaryId }` |

### Errors

| Event | Payload |
|---|---|
| `server:error` | `{ scope, id, message }` |

Emitted when a join is refused. It names no detail about what exists.

---

## Reconnection

`connectionStateRecovery` is on with a two-minute window: a brief drop restores
the socket's rooms and replays missed events. Past two minutes the client
reconnects fresh and should re-fetch over HTTP — MongoDB, not the socket, is the
source of truth, so nothing is lost either way.

Reconnection backs off to 10 seconds, which matters on Render's free tier where
a sleeping instance takes 30–60 seconds to answer.

---

## Scaling caveat

There is **no shared Socket.IO adapter**. Fan-out works within one instance
only. Running more than one instance needs `@socket.io/redis-adapter` (or
another adapter) first, or users connected to different instances will not see
each other's messages in real time. Their messages still persist and appear on
reload, because delivery and persistence are separate paths.
