# AuraClave API reference

Base URL: `{API_HOST}/api/v1`

126 endpoints across 15 modules.

---

## Conventions

### Response envelope

Success is always `{ "data": ... }`, with `{ "meta": ... }` added where there
is pagination or extra context:

```json
{ "data": { "id": "6730...", "name": "Acme" } }
{ "data": [ ... ], "meta": { "page": 1, "limit": 25, "total": 94, "totalPages": 4, "hasMore": true } }
```

Failure is always:

```json
{ "error": { "code": "bad_request", "message": "Some of the details you sent are not valid.",
  "details": [ { "field": "email", "message": "Please provide a valid email address." } ] } }
```

`details` appears for validation failures only. A 5xx never echoes its internal
message.

### Error codes

| Status | Code | Means |
|---|---|---|
| 400 | `bad_request` | Validation failed, or the request does not make sense |
| 401 | `unauthorized` | No token, an invalid token, or an expired one |
| 403 | `forbidden` | Authenticated, but not allowed to do this |
| 404 | `not_found` | Missing — **or** present but not visible to you (see below) |
| 409 | `conflict` | Already exists |
| 429 | `rate_limited` | Too many requests |
| 502 | `ai_provider_error` | Groq rejected or failed the request |
| 503 | `service_unavailable` | An integration is not configured. The message names the variables to set |
| 500 | `internal_error` | A bug. The real message is logged, never returned |

**404 is used deliberately where 403 would leak existence.** A workspace,
private channel, direct conversation or meeting you have no claim to returns
404, so the API cannot be used to enumerate ids.

### Authentication

`Authorization: Bearer <accessToken>`.

Access tokens are short-lived (`JWT_ACCESS_TTL`, default 15m). On a 401, call
`POST /auth/refresh` with the refresh token to get a new pair. Refresh tokens
rotate: each use revokes the presented token and issues a new one. Presenting an
already-revoked token is treated as theft and **revokes every session for that
user**, so a client must serialise its refreshes — the bundled frontend client
does this with a single-flight promise.

The user is loaded from MongoDB on every request rather than trusted from the
token body, so a disabled account or a renamed user takes effect immediately.

### Rate limits

Keyed per user when signed in, per IPv6 /64 or IPv4 address otherwise.

| Scope | Window | Limit |
|---|---|---|
| All requests | 1 min | 300 |
| Credential endpoints | 15 min | 10 failures |
| Password reset, email verification | 1 hour | 5 |
| AI endpoints | 1 hour | `AI_REQUESTS_PER_HOUR` (default 60) |
| Uploads | 1 min | 30 |
| Writes | 1 min | 120 |

### Pagination

`?page=1&limit=25` (max 100). Message timelines use keyset pagination instead:
`?before=<messageId>` returns older messages, which stays stable while new ones
arrive.

### Workspace roles

`owner` > `admin` > `member` > `guest`. Enforced server-side on every
workspace-scoped route. A frontend role check is a convenience, never a control.

---

## Health

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/` | — | Service identity |
| GET | `/health` | — | `healthy` / `degraded` / `unhealthy` plus which integrations are configured. 503 when MongoDB is down |

`/health` is outside `/api/v1`. `degraded` means the database is up but an
optional integration is unconfigured — use it as the Render health check.

---

## Auth — `/auth`

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/register` | — | `{ email, password, fullName }`. Password: 8+ chars with a letter and a number. Returns a session; `meta.verificationLink` is included outside production |
| POST | `/login` | — | Identical response and timing for a wrong password and an unknown email |
| POST | `/refresh` | — | `{ refreshToken }`. Rotates. Reuse revokes all sessions |
| POST | `/logout` | — | `{ refreshToken }`. Revokes that one session |
| POST | `/logout-all` | ✓ | Revokes every session for the user |
| GET | `/me` | ✓ | User, settings and default workspace |
| PATCH | `/me` | ✓ | `{ fullName?, avatarUrl?, title? }` |
| POST | `/change-password` | ✓ | Revokes all other sessions and returns a fresh one |
| POST | `/forgot-password` | — | Always the same response, whether or not the account exists |
| POST | `/reset-password` | — | `{ token, password }`. Single use |
| POST | `/verify-email/request` | ✓ | Resend |
| POST | `/verify-email` | — | `{ token }` |

---

## Users — `/users`

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/search?q=` | ✓ | Prefix match on name or email. **Only people who share a workspace with you** |
| GET | `/:userId` | ✓ | 404 unless you share a workspace |
| PATCH | `/me/presence` | ✓ | `available` \| `busy` \| `away` \| `do_not_disturb` \| `offline` |
| PATCH | `/me/default-workspace` | ✓ | Must be a workspace you belong to |

---

## Workspaces — `/workspaces`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/` | ✓ | Your workspaces with your role in each |
| POST | `/` | ✓ | Creates it, makes you owner, seeds `#general` |
| GET | `/:workspaceId` | guest | With member, channel and team counts |
| PATCH | `/:workspaceId` | admin | Name, description, icon, settings |
| GET | `/:workspaceId/members` | guest | Paginated, with presence |
| POST | `/:workspaceId/members/invite` | admin | `{ email, role }`. Only an owner may invite an admin. Returns `inviteLink` when SMTP is unconfigured |
| GET | `/:workspaceId/invitations` | admin | Pending only |
| DELETE | `/:workspaceId/invitations/:invitationId` | admin | Revoke |
| POST | `/invitations/accept` | ✓ | `{ token }`. Must be signed in as the invited email |
| PATCH | `/:workspaceId/members/:userId/role` | admin | An admin cannot change another admin, nor create one |
| DELETE | `/:workspaceId/members/:userId` | admin | Also clears channel and team membership |
| POST | `/:workspaceId/leave` | guest | The owner must transfer ownership first |
| POST | `/:workspaceId/transfer-ownership` | owner | The previous owner becomes an admin |
| POST | `/:workspaceId/archive` | owner | `{ confirmName }` must match exactly. Archives rather than deletes |
| POST | `/:workspaceId/restore` | owner | Un-archive |
| GET | `/:workspaceId/dashboard` | guest | One aggregate for the Home page |

### Admin — `/workspaces/:workspaceId/admin`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/usage` | admin | Members by role, channels, teams, messages, meetings, tasks, storage bytes |
| GET | `/activity` | admin | Messages and meetings per day, last 14 days |
| GET | `/audit-log` | admin | Paginated. `?action=` and `?actorId=` filters |

---

## Teams — `/workspaces/:workspaceId/teams`

| Method | Path | Min role | Notes |
|---|---|---|---|
| GET | `/` | guest | Private teams only if you are a member (admins see all) |
| POST | `/` | member | `{ name, description?, visibility?, memberIds? }` |
| GET | `/:teamId` | guest | With members and channels |
| PATCH | `/:teamId` | member | Creator or workspace admin only |
| POST | `/:teamId/members` | member | Everyone must already be in the workspace |
| DELETE | `/:teamId/members/:userId` | member | The creator cannot be removed |
| POST | `/:teamId/archive` | member | Creator or workspace admin only |

---

## Channels

| Method | Path | Notes |
|---|---|---|
| GET | `/workspaces/:workspaceId/channels` | Public channels plus private ones you are in, with unread counts |
| POST | `/workspaces/:workspaceId/channels` | `{ name, topic?, visibility?, teamId?, memberIds? }`. Lowercase names |
| GET | `/channels/:channelId` | With members and whether you can moderate |
| PATCH | `/channels/:channelId` | Channel moderator or workspace admin |
| POST | `/channels/:channelId/join` | Public channels only |
| POST | `/channels/:channelId/leave` | The last owner must hand over first |
| POST | `/channels/:channelId/members` | Members may add other workspace members |
| DELETE | `/channels/:channelId/members/:userId` | Moderator or admin |
| PATCH | `/channels/:channelId/mute` | `{ muted }`, per user |
| GET | `/channels/:channelId/pinned` | Pinned messages |
| POST | `/channels/:channelId/pinned` | `{ messageId }` |
| DELETE | `/channels/:channelId/pinned/:messageId` | Unpin |
| POST | `/channels/:channelId/announce` | Notifies every unmuted member |
| POST | `/channels/:channelId/archive` | `#general` cannot be archived |

---

## Conversations

| Method | Path | Notes |
|---|---|---|
| GET | `/workspaces/:workspaceId/conversations` | Direct and group, with unread counts and presence |
| POST | `/workspaces/:workspaceId/conversations` | `{ type, participantIds, name? }`. A direct conversation is deduplicated — the same pair returns 200 with the existing one |
| GET | `/conversations/:conversationId` | **No admin override:** a direct message is private even from the workspace owner |
| PATCH | `/conversations/:conversationId` | Group only, owner only |
| POST | `/conversations/:conversationId/participants` | Group only, owner only |
| DELETE | `/conversations/:conversationId/participants/:userId` | Soft leave, so history stays attributable |
| PATCH | `/conversations/:conversationId/mute` | `{ muted }` |

---

## Messages

| Method | Path | Notes |
|---|---|---|
| GET | `/channels/:channelId/messages` | `?before=`, `?limit=`, `?parentMessageId=`. Oldest-first. Thread replies excluded from the main timeline |
| POST | `/channels/:channelId/messages` | `{ body, parentMessageId?, attachments? }`. Must be a channel member |
| GET | `/conversations/:conversationId/messages` | Same shape |
| POST | `/conversations/:conversationId/messages` | Same shape |
| GET | `/messages/:messageId/thread` | Parent plus replies |
| PATCH | `/messages/:messageId` | Author only. Sets `edited` |
| DELETE | `/messages/:messageId` | Author, or a channel moderator. Soft delete: the row survives for thread structure, the content does not |
| POST | `/messages/:messageId/reactions` | `{ emoji }`. Toggles |
| GET | `/messages/search?q=` | **Scoped to channels and conversations you can read.** Optional `channelId` or `conversationId` |

`@mentions` are resolved against workspace members by email; unknown handles are
dropped rather than stored. A mention always notifies; an ordinary channel
message does not, so a busy channel cannot bury the notification list.

Replies nest one level only.

---

## Meetings — `/meetings`

| Method | Path | Notes |
|---|---|---|
| GET | `/` | `?scope=upcoming\|past\|all`, `?status=`, `?workspaceId=` |
| POST | `/instant` | Starts live immediately. Returns the room code |
| POST | `/schedule` | `{ title, scheduledStart, durationMinutes \| scheduledEnd, timezone, inviteeIds? }`. The timezone is validated against the ICU database |
| POST | `/join` | **`{ roomName }` → a LiveKit token.** See below |
| GET | `/by-room/:roomName` | Look up a meeting by its code |
| GET | `/:meetingId` | With participants and attendance |
| PATCH | `/:meetingId` | Host or co-host |
| POST | `/:meetingId/cancel` | Host. Notifies invitees |
| POST | `/:meetingId/rsvp` | `{ rsvp: accepted \| declined \| tentative }` |
| POST | `/:meetingId/leave` | Closes your attendance session |
| POST | `/:meetingId/end` | Host. Ends for everyone and closes the LiveKit room |
| GET | `/:meetingId/waiting` | Host: the waiting list. Non-host: only your own admission status |
| POST | `/:meetingId/waiting/decide` | Host. `{ participantId, decision: admit \| reject }` |
| POST | `/:meetingId/moderation/mute` | Host. `{ participantId, trackSid? }` |
| POST | `/:meetingId/moderation/remove` | Host. The host cannot remove themselves |
| GET | `/:meetingId/live-participants` | Live state from LiveKit |
| GET | `/:meetingId/attendance` | Join and leave times, total seconds, session count |

### `POST /meetings/join`

The only way to obtain media credentials. The server decides everything:

1. An unknown room code **creates** the meeting and makes the caller its host.
   This is how shared-link meetings work.
2. A cancelled meeting returns 400; a locked one returns 403 to a non-host.
3. With the waiting room on and `openToAll` off, a non-host gets
   `{ "admission": "waiting" }` **and no token**, and the host is notified over
   Socket.IO.
4. An admitted caller gets `{ admission: "admitted", url, token, canModerate }`.

`roomAdmin` in the LiveKit grant is set from the server's own host check. A
client cannot ask for it, so mute and remove cannot be forged.

### `POST /webhooks/livekit`

Mounted at `/api/v1/webhooks/livekit`, outside the JSON body parser because
signature verification needs the exact bytes LiveKit signed. An unsigned or
badly-signed request gets 401 with no detail. Handles `room_started`,
`room_finished`, `participant_left` and `egress_ended`.

---

## Tasks — `/workspaces/:workspaceId/tasks`

| Method | Path | Notes |
|---|---|---|
| GET | `/` | `?scope=mine\|team\|all`, `?status=`, `?priority=`, `?assigneeId=`, `?overdue=true`, `?q=`. `meta.byStatus` carries column totals |
| GET | `/board` | Grouped by status for the Kanban view |
| POST | `/` | `{ title, description?, priority?, assigneeIds?, dueDate?, labels? }` |
| GET | `/:taskId` | With comments |
| PATCH | `/:taskId` | An assignee may change status; editing the definition needs creator, assignee or admin |
| DELETE | `/:taskId` | Creator or workspace admin |
| POST | `/:taskId/comments` | `{ body }`. Notifies the creator and assignees |

Assignees must be workspace members. `completedAt` is maintained by the model,
not the caller, and is cleared when a task is reopened.

---

## Notifications — `/notifications`

| Method | Path | Notes |
|---|---|---|
| GET | `/` | `?unreadOnly=true`. `meta.unreadCount` |
| GET | `/unread-count` | Cheap badge poll |
| POST | `/read-all` | |
| POST | `/:notificationId/read` | Scoped to the caller, so one user cannot clear another's |
| DELETE | `/:notificationId` | |
| GET | `/preferences` | Theme, language, timezone, notification toggles, meeting defaults, AI consent |
| PATCH | `/preferences` | Partial update. An AI consent change is timestamped |

Notifications expire after 90 days via a TTL index.

---

## Files

| Method | Path | Notes |
|---|---|---|
| GET | `/files/status` | Whether Cloudinary is configured, and the size limit |
| GET | `/workspaces/:workspaceId/files` | Scoped to your own uploads plus files shared into channels and conversations you are in |
| POST | `/workspaces/:workspaceId/files` | Base64 body. Validated against the **decoded** size, not a client-declared one |
| POST | `/workspaces/:workspaceId/files/sign` | Signed parameters for a browser-direct upload, so large files skip this server |
| POST | `/workspaces/:workspaceId/files/register` | Register a browser-direct upload |
| GET | `/workspaces/:workspaceId/files/:fileId` | Re-checks the scope the file was shared into |
| DELETE | `/workspaces/:workspaceId/files/:fileId` | Uploader or workspace admin. Soft-deletes first, then removes from storage |

Allowed types are an explicit list — images, video, audio, PDF, text, Office
formats and zip. An executable MIME type is refused. Client filenames are
stripped of traversal and control characters.

---

## AI — `/ai`

| Method | Path | Notes |
|---|---|---|
| GET | `/status` | Whether Groq is configured, the **live** model list, and supported languages |
| POST | `/ask` | `{ question, meetingId?, workspaceId?, language? }`. Returns `grounded: false` when the transcripts do not contain the answer |
| POST | `/assist` | `{ text, task, language?, context? }`. Tasks: `summarize`, `action-items`, `draft-reply`, `explain`, `agenda`, `project-update`, `follow-up` |
| GET | `/memory/search?q=` | Text search over transcripts and summaries you may read |
| GET | `/meetings/:meetingId/transcript` | Segments with speaker labels |
| POST | `/meetings/:meetingId/transcript` | Append live caption segments. **Requires the meeting's transcription flag and the caller's own consent.** The speaker is always the authenticated user, never a client-supplied id |
| POST | `/meetings/:meetingId/transcribe` | Host only. Base64 audio → Whisper. Max 25 MB |
| GET | `/meetings/:meetingId/summaries` | All generated summaries |
| POST | `/meetings/:meetingId/summaries` | Generate. 400 with a clear message when there is no transcript |
| PATCH | `/summaries/:summaryId` | Edit. `rawOutput` is preserved, so an edit never erases what the model produced |
| POST | `/meetings/:meetingId/action-items` | Extract. Creates **pending proposals**, not tasks |
| GET | `/meetings/:meetingId/action-items` | List proposals with their source excerpts |
| POST | `/meetings/:meetingId/action-items/approve` | Creates real tasks. A reviewer may correct title, assignee, date and priority first |
| POST | `/meetings/:meetingId/action-items/reject` | Discard |
| POST | `/meetings/:meetingId/catch-up` | Short brief for someone who joined late |

### Three properties the AI layer enforces

1. **Grounding.** Every prompt carries the same instruction: work only from the
   supplied transcript, never invent a speaker, quote, decision, owner or date,
   and say so when the material does not contain the answer. The assistant
   prefixes an unsupported answer, and the API returns `grounded: false` so the
   UI can label it.
2. **Authorisation.** The assistant's corpus is the caller's authorised meeting
   set, computed server-side from hosting, invitation, attendance and workspace
   membership. It is never widened by a parameter.
3. **Human approval.** Extracted action items are `MeetingTaskProposal` rows
   with `status: pending`. Nothing a model inferred appears in a task list until
   a person approves it. An assignee or due date is kept only when the
   transcript stated one, and a named assignee is matched against real meeting
   participants rather than trusted as an identity.

Supported summary and assistant languages: English, Hindi, Telugu, Kannada,
Tamil, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia.

The configured `GROQ_MODEL` is checked against Groq's live model list on first
use; if it is gone, a fallback is chosen and the substitution is logged. A
retired model name does not break AI.

---

## Search — `/search`

| Method | Path | Notes |
|---|---|---|
| GET | `/?q=` | `?types=messages,tasks` (comma-separated), `?workspaceId=`, `?limit=` |

Searches nine types: people, messages, channels, teams, meetings, transcripts,
summaries, tasks, files. Every branch is constrained by an authorised id set
computed before the query runs, so search cannot be used to see past an access
check. `meta.workspacesSearched` reports the scope.
