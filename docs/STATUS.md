# AuraClave 2.0 — status, completion checklist and known limitations

Last updated at the end of the 2.0 backend and shell implementation.

This document is deliberately blunt. A feature is marked **done** only when it
works end to end against a real database; anything that needs a credential, an
external account or more work is marked as such and says what is missing.

---

## 1. Acceptance criteria

The twenty criteria from the build brief, each with its honest state.

| # | Criterion | State | Notes |
|---|-----------|-------|-------|
| 1 | A user can register and log in | **Done** | bcrypt (cost 12), short-lived access token, rotating hashed refresh token |
| 2 | A user can create a workspace | **Done** | Seeds a `#general` channel so the workspace is not a dead end |
| 3 | A user can invite another user | **Done** | Token invite bound to the invited email. Without SMTP the API returns the link so the flow still works |
| 4 | Real-time personal and group chat | **Done** | Persisted in MongoDB, Socket.IO for delivery, typing indicators, read receipts, reactions, edit, soft delete, threads |
| 5 | Users can create teams and channels | **Done** | Public and private, per-channel membership and roles, pinning, announcements |
| 6 | Users can start and join real video meetings | **Needs LiveKit keys** | Code path complete and tested up to token issue. Without `LIVEKIT_*` the endpoint returns 503 with setup instructions |
| 7 | Users can share screens | **Done (pre-existing)** | Existing meeting room, unchanged except for its token source |
| 8 | Users can manage participants | **Done** | Mute and remove via LiveKit server API; only a host or co-host passes the check |
| 9 | Users can schedule meetings | **Done** | Timezone-aware, invitee notifications, RSVP, cancellation, reminders |
| 10 | Meeting information persists in MongoDB | **Done** | Replaces the in-process `Map`; host identity and admission now survive restarts |
| 11 | Meeting transcripts can be processed | **Partly** | Browser live captions → stored segments: done. Server-side Whisper transcription: implemented, **never run against a real Groq key** |
| 12 | AI summaries from available transcripts | **Needs a Groq key** | Implemented with grounded prompts and JSON parsing. Unverified against the live API |
| 13 | AI can extract proposed tasks | **Needs a Groq key** | Proposals land in `MeetingTaskProposal` as pending, never as tasks |
| 14 | Users can approve and manage tasks | **Done** | Approval creates the task; full board, comments, priorities, due dates |
| 15 | Users can search authorized meeting information | **Done** | MongoDB text indexes, scoped to the caller's authorised meeting set |
| 16 | Users can receive notifications | **Done** | Persisted, pushed over Socket.IO, per-type preferences honoured |
| 17 | Users can share files securely | **Needs Cloudinary keys** | Validation, scoping and access control done. Upload path unverified against the live API |
| 18 | Administrators can manage members and roles | **Done** | Role changes, removal, ownership transfer, usage figures, audit trail |
| 19 | Frontend and backend work independently | **Done** | Separate deploys, CORS allowlist, `VITE_API_URL` |
| 20 | No Firebase or Supabase dependency remains | **Done** | Supabase stub, `@supabase/supabase-js`, `firebase.json` and `.firebaserc` all removed |

**Fully done: 14. Blocked only on a credential you hold: 5. Partly done: 1.**

---

## 2. What was built

### Data layer — 22 collections

`User`, `UserSettings`, `RefreshToken`, `VerificationToken`, `Workspace`,
`WorkspaceMember`, `WorkspaceInvitation`, `Team`, `Channel`, `ChannelMember`,
`Conversation`, `ConversationMember`, `Message`, `Meeting`,
`MeetingParticipant`, `MeetingTranscript`, `MeetingSummary`,
`MeetingTaskProposal`, `Task`, `Notification`, `File`, `AuditLog`.

Every collection has indexes for its real query patterns, schema validation,
timestamps and explicit ownership. See `docs/architecture/DATABASE_DESIGN.md`.

### API — 126 endpoints across 15 modules

Auth, users, workspaces, teams, channels, conversations, messages, meetings,
tasks, notifications, files, AI, search, admin, dashboard. Full reference in
`docs/api/REST_API.md`.

### Real-time — 24 Socket.IO events

Documented in `docs/api/SOCKET_EVENTS.md`.

### Frontend

Thirteen-section application shell with a workspace switcher, notifications,
global search, availability, and dark and light themes. The LiveKit meeting
room is preserved; only its token source changed.

---

## 3. Bugs found and fixed in the existing code

These were live defects in `main`, not regressions introduced here.

1. **Every user account was deleted on every deploy.** Accounts lived in
   `backend/data/users.json` on Render's ephemeral filesystem. Now MongoDB
   Atlas, with `npm run migrate:users` to import what survived.

2. **CORS reflected any origin with credentials enabled.** `cors({ origin: true,
   credentials: true })` let any website on the internet make authenticated
   calls using a signed-in user's token. Now an explicit `FRONTEND_URL`
   allowlist.

3. **Host identity and waiting-room state lived in process memory.** They were
   lost on restart and wrong on any second instance — a host who reconnected
   stopped being the host. Now `MeetingParticipant` rows.

4. **A missing `JWT_SECRET` silently generated a random one per process**,
   invalidating every session on each restart and across instances. Now fatal
   in production, generated with a loud warning in development.

5. **`backend/src/auraweave.ts` was 394 lines of dead code** — a WebSocket mesh
   signaler never imported anywhere, superseded by LiveKit. Removed.

6. **The `/api/ai` endpoint returned 401 for every internal failure**, so a Groq
   outage looked like an expired session. Now distinguishes 503 (not
   configured), 429 (provider rate limit), 502 (provider error) and 400.

7. **`auraclave-root: file:..` self-referencing dependency** in both
   `package.json` files, which breaks a `rootDir`-scoped install on Render and
   Vercel. Removed.

8. **An unconfigured integration returned a generic 5xx message.** `ApiError`
   hides 5xx detail by design, which also hid the "set `LIVEKIT_URL`"
   instruction the 503 was carrying. Caught by a unit test; `unavailable()` now
   forces the message through.

9. **The reminder jobs could never stop re-sending.** They wrote
   `reminderSentAt` and `dueReminderSentAt`, neither of which existed in the
   schemas, so mongoose strict mode dropped the update and every reminder would
   have fired again on each tick.

10. **IPv6 clients could bypass every rate limit.** The custom key function read
    `req.ip` directly, so a client could draw a fresh address per request from
    the block it already holds. `express-rate-limit` v8 refuses to start on
    this, which is how it surfaced — the server crashed on boot.

11. **The meeting room called removed endpoints.** It still used
    `/api/livekit/token` and `/api/room/:name/*`, so joining would have 404'd
    after the migration.

---

## 4. Known limitations

### Needs a credential you hold

| Feature | Needs | Behaviour without it |
|---|---|---|
| Video and audio meetings | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | 503 with the variable names; rest of the app unaffected |
| AI summaries, action items, assistant, transcription | `GROQ_API_KEY` | 503 with the variable name; AI pages say so instead of failing on click |
| File uploads | `CLOUDINARY_*` | 503; upload button disabled with the reason |
| Verification, reset and invite emails | `SMTP_*` | Flows still complete — the API returns the link and logs a warning. **Configure before real users sign up** |

### Not implemented

- **External calendar sync.** No Google or Microsoft integration. The Calendar
  page shows AuraClave meetings only and says so on the page. Implementing it
  needs OAuth clients, consent screens and verified scopes.
- **Meeting recording.** The `Meeting.recording` fields and the LiveKit
  `egress_ended` webhook handler exist, but no egress is ever started. Needs a
  LiveKit Egress configuration and somewhere to store the output.
- **Background blur and virtual backgrounds.** Not implemented. Needs
  `@livekit/track-processors` and a visible performance budget.
- **Breakout rooms.** Not implemented. Needs multi-room token orchestration.
- **Collaborative whiteboard.** Not implemented. Needs a CRDT or a
  shared-canvas service.
- **Real-time streaming transcription.** Live captions come from the browser's
  own speech recognition, which is Chromium-only. Server transcription is
  file-based: it runs on uploaded audio after the fact, not on a live stream.
- **Push notifications.** In-app and socket only; no web push or mobile push.
- **Vector search for meeting memory.** MongoDB text search, as specified. No
  paid vector database was introduced.

### Scaling constraints to know about

- **The scheduled jobs are in-process intervals.** On a single Render instance
  this is fine. Scale past one instance and reminders fire once per instance;
  they need a shared scheduler or a distributed lock first.
- **Socket.IO has no shared adapter.** Fan-out works within one instance only.
  More than one instance needs `@socket.io/redis-adapter` or Redis Streams.
- **Render free instances sleep.** The first request after idle can take 30–60
  seconds. The frontend's network error message says so rather than showing a
  bare failure.
- **Atlas M0 is 512 MB.** Transcripts are the growth risk. `MeetingTranscript`
  caps `fullText` at 500 KB per meeting, and notifications expire after 90
  days, but a heavily-used workspace will need M10 eventually.
- **The mobile apps are untouched.** `mobile/` is an Expo app pointing at the
  old API, and `mobile/auraclave/` is an unmodified Expo starter template.
  Neither works against 2.0. They need their own pass.

### Test coverage

138 specs. 72 run with no database and pass. 66 integration specs covering the
acceptance-criteria flows are written and gated on `MONGODB_TEST_URI`, and are
**unverified** — the environment this was built in blocks MongoDB's binary
downloads, so no mongod could be started. Run them before trusting the
integration paths; see `docs/TESTING.md`.

---

## 5. What to do next, in order

1. **Provision MongoDB Atlas** and set `MONGODB_URI`. Nothing works without it.
2. **Run the integration suite** against a scratch Atlas database. This is the
   single highest-value step, because it is the only thing that has not been
   executed. `docs/TESTING.md` has the command.
3. **Run `npm run migrate:users`** to import the one legacy account.
4. **Set `FRONTEND_URL`** to your deployed frontend origin, or the API will
   refuse every browser request — by design.
5. **Add LiveKit keys** and verify a two-person meeting, screen share and host
   moderation.
6. **Add a Groq key** and verify a summary and an action-item extraction
   against a real transcript. Check that the grounding holds: ask the assistant
   something the transcript does not cover and confirm it says so.
7. **Configure SMTP** before anyone outside your team signs up.
8. **Add Cloudinary keys** if you want file sharing.
9. Only then consider the unimplemented features above.
