# AuraClave 2.0 architecture

Describes what is **implemented**, not a proposal.

---

## Topology

```
Browser ──HTTPS──┐
                 ├──► Static frontend (Vercel/Netlify)    React 19 + Vite
                 │
                 └──► AuraClave API (Render Web Service)  Express + TypeScript
                            │
                            ├──► MongoDB Atlas      all persistent state
                            ├──► LiveKit Cloud      WebRTC SFU + webhooks
                            ├──► Groq               LLM + Whisper
                            ├──► Cloudinary         file bytes
                            └──► SMTP               transactional email
```

The frontend and backend deploy independently and share nothing but the API
contract. The frontend holds no secret: it knows only `VITE_API_URL`.

---

## Backend layers

```
src/
  config/      env validation, mongoose connection, structured logger
  models/      22 mongoose schemas — the only place field shapes are defined
  middleware/  auth, workspace roles, zod validation, errors, CORS,
               helmet, rate limits, NoSQL sanitising
  controllers/ HTTP handlers: parse, delegate, serialise
  routes/      versioned routers under /api/v1
  services/    business logic and integrations
  sockets/     Socket.IO bootstrap, rooms registry, event handlers
  validators/  zod schemas, one module per domain
  jobs/        interval tasks (reminders, stale-meeting cleanup)
  utils/       ApiError, asyncHandler, pagination, token hashing
  scripts/     JSON-store migration, development seed
```

Each layer only reaches downward. A controller never touches another
controller; a service never imports a route.

### Two pieces worth their own mention

**`services/access.service.ts`** is the single answer to "may this user see
this?" Both the HTTP controllers and the Socket.IO handlers call it, so a
websocket cannot reach data an HTTP request would refuse. Without one shared
implementation, that divergence is close to inevitable.

**`sockets/registry.ts`** is a tiny indirection holding the `io` instance, so
services can broadcast without importing the socket bootstrap that imports
them. Emits are no-ops until a server is attached, which keeps the HTTP app
testable on its own — the 35 contract specs depend on this.

---

## Request flow

```
helmet → CORS allowlist → body parse → NoSQL sanitise → rate limit
  → route match → requireAuth → requireWorkspaceRole → zod validate
  → controller → service → mongoose
  → { data, meta } | central error handler
```

`requireAuth` loads the user from MongoDB on every request rather than trusting
the token body, so a disabled account or a renamed user takes effect at once.
`requireWorkspaceRole` resolves the workspace and the caller's role server-side;
no handler is allowed to trust a client-supplied role.

The LiveKit webhook is mounted **before** `express.json()`, because signature
verification needs the exact bytes that were signed.

## Real-time flow

```
Client ──handshake { token } ──► Socket.IO
                                   │ verify, load user, reject if invalid
                                   ├─► join user:<id>
                                   └─► join workspace:<id> for each membership

channel:join <id> ──► access.service check ──► join channel:<id> | refuse
```

Writes always go over HTTP and persist first; the socket carries the
notification. A dropped socket therefore never costs a message, and a reload
shows the same history. The inverse — write over the socket, persist later — is
what makes chat lose messages.

---

## Security model

| Concern | Control |
|---|---|
| Passwords | bcrypt, cost 12. `select: false` on the hash field |
| Sessions | Short access token; refresh token random, SHA-256 hashed, rotating. Replay of a revoked token revokes the family |
| Secrets | Fatal if absent in production. Never in frontend code or `VITE_` variables |
| CORS | Explicit `FRONTEND_URL` allowlist. No origin reflection |
| Authorisation | Server-side only, through one access service shared by HTTP and sockets |
| Existence leaks | 404 rather than 403 for a workspace, private channel, DM or meeting with no claim |
| Injection | Keys starting `$` or containing `.` stripped from body, params and query |
| Validation | zod on every input; unknown keys stripped; output replaces the input |
| Rate limits | Per user when signed in, per IPv6 /64 otherwise. Separate budgets for credentials, resets, AI and uploads |
| Headers | helmet, HSTS in production, `x-powered-by` removed |
| Uploads | Allowlisted MIME types, decoded-size check, filename sanitising, workspace-scoped storage paths |
| LiveKit | Tokens minted server-side. `roomAdmin` set from the server's host check, never requestable |
| Webhooks | JWT signature verified; unsigned requests get 401 with no detail |
| Transcription | Requires the meeting's flag **and** the individual's consent, timestamped |
| Errors | 5xx messages never echoed. A 503 for an unconfigured integration is the exception, and carries setup instructions |
| Logging | Keys matching password, token, secret, apikey, authorization or cookie are redacted |
| Audit | Workspace, auth, meeting and AI actions recorded with actor, IP and user agent. No credentials, no message bodies |

---

## Integration pattern

Every integration follows the same shape, because partial configuration is the
normal state of a free-tier deployment:

1. A `configured` getter on the env object.
2. The service throws `ApiError.unavailable(...)` naming the variables to set.
3. A status endpoint (`/health`, `/ai/status`, `/files/status`) reports it.
4. The UI reads that and says so, instead of offering a control that fails.

The result is that AuraClave with no LiveKit, Groq, Cloudinary or SMTP keys is
a working chat and task platform that explains what is missing — rather than an
app with four broken buttons.

---

## Architecture decisions

**MongoDB over PostgreSQL.** The brief mandates it. The documents here are
genuinely document-shaped — a transcript with its segments, a summary with its
lists, a task with its comments — so this is not a fight against the grain.
Membership is where relational would have been cheaper, which is why membership
lives in its own indexed collections rather than embedded arrays.

**Separate membership collections.** `WorkspaceMember`, `ChannelMember` and
`ConversationMember` exist because "which workspaces am I in?" runs on every
request, and an embedded array makes it a scan.

**Proposals before tasks.** AI-extracted action items are a separate collection
with `status: pending`. A model's inference never lands in someone's work queue
unreviewed. This also makes "never invent an assignee or deadline" enforceable
rather than aspirational: the fields are simply empty when the transcript did
not state them.

**Keyset pagination for messages.** `?before=<id>` instead of `?page=`. Offset
pagination shifts under you as new messages arrive, which is exactly when a
chat client is paging.

**Soft deletes where history matters.** A deleted message keeps its row so
thread structure and counts stay correct. A workspace archives rather than
deletes. A file is hidden before storage removal, so a failed Cloudinary call
cannot leave a reachable orphan.

**Short access tokens, rotating refresh tokens.** The pre-2.0 design used a
30-day access token, which cannot be revoked. Fifteen minutes plus rotation
means a stolen token has a short life and a stolen refresh token is detected on
reuse.

---

## Known architectural limits

Both matter the moment this scales past one instance:

- **Socket.IO has no shared adapter.** Fan-out is per-instance. Needs
  `@socket.io/redis-adapter` before scaling.
- **Scheduled jobs are in-process intervals.** Every instance would send every
  reminder. Needs a shared scheduler or a distributed lock.

Neither is a problem on Render's free tier, which runs one instance. Both are
recorded in `STATUS.md` so they are not discovered in production.
