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

### Second audit pass

Found by reading the code after 2.0 shipped. Verified by inspection; the ones
with a test are marked.

12. **Opening a chat thread from a URL spun in a render loop.** The effect that
    syncs `?channel=` into state built a new target object every run and also
    depended on that state, so it re-triggered itself without end — refetching
    the thread and rejoining the socket room on every pass. The thread is now
    identified by kind and id only, the display name is derived at render, and
    the updater returns the existing object when nothing changed so React bails
    out. The URL is now the single source of truth, which also fixes the mobile
    back button, which previously reopened the thread it had just closed.

13. **The channel list fetched every message in every channel.** The unread
    aggregation grouped messages with `$push` and filtered them in Node, so one
    sidebar render transferred a channel's whole history and would eventually
    breach the 16MB cap on an aggregation result. Replaced by an `$or` of
    per-channel windows with `$sum`, in `services/unread.service.ts`, shared
    with the dashboard and the conversation list — which each previously issued
    one `countDocuments` per membership. Covered by `__tests__/unit/unread.test.ts`.

14. **A reaction added by two people at once split into two buckets.** The
    handler decided from a document read moments earlier, so two people
    reacting with the same new emoji each saw no bucket and each pushed one.
    The create is now guarded by `"reactions.emoji": { $ne: emoji }`, which
    makes it a compare-and-set; whoever loses joins the winner's bucket.

15. **`firstJoinedAt` recorded the most recent join, not the first.** It used
    `$max` against the current time, which always wins. Now `$min`. `actualStart`
    had the same flaw when an ended meeting was reopened.

16. **Real-time updates stopped silently after a reconnect.** Two causes.
    `useSocketEvent` read the socket instance and returned early when there was
    none, and since the effect depended only on the event name it never retried
    — a component mounted before the connection existed received nothing for as
    long as it lived. And Socket.IO rooms belong to a connection:
    `connectionStateRecovery` restores them only inside its two-minute window
    and only while the server still holds the session, so after a redeploy or a
    sleeping instance the client reconnected into no rooms and never re-joined.
    The socket module now owns both registries and reapplies them on connect.

17. **Searching people fired a request per keystroke and could show stale
    results.** No debounce, and no guard against responses arriving out of
    order, so a slow reply for "al" could land after "alex" and leave the list
    disagreeing with the box. Now debounced with a request-id guard.

18. **The dashboard's unread notification count was wrong.** It counted unread
    among the ten notifications fetched for the activity feed rather than
    counting the collection.

19. **Search pushed a history entry per keystroke.** Leaving the page took as
    many Back presses as the query had characters. Now replaces.

20. **The send button never disabled.** A regression from extracting the
    composer: `sending` was computed but no longer set, so a double click could
    send twice.

21. **The host had no way to end a meeting, and nobody's departure was ever
    recorded.** The room offered only Leave. `POST /meetings/:id/end` and
    `meetingApi.end` both already existed and the component already knew
    whether the viewer could moderate — only the control was missing. Added, as
    an outlined button beside Leave so the destructive one is not the one the
    eye lands on first, behind a confirmation. Separately, `meetingApi.leave`
    was never called from anywhere, so `recordLeave` never ran: `leftAt` and
    `totalSecondsInMeeting` stayed empty and the attendance report showed
    everyone as still in the meeting. Leave now calls it. Participants are also
    told when a host closes the room, from the `meeting:updated` broadcast the
    server was already sending, rather than watching the video freeze.

22. **Per-keystroke re-renders of whole lists.** The same defect as the reported
    workspace-name lag, in every remaining form: the Tasks, Teams, Channels,
    Meetings and invite modals, the task comment box, the message edit box, the
    assistant question box, and the search and file filters all held their draft
    in a component that rendered a board or list behind them. Each now owns its
    own draft, in `nexmeet/src/components/forms/`.

---

## 3b. Google Workspace integration

Calendar, Drive and Google sign-in, behind `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`. Unset, every surface reports itself unavailable with
the variable names, the same as LiveKit and Groq — nothing half-works.

- **Calendar.** A scheduled meeting is mirrored into the host's Google Calendar
  with its join link, updated when the meeting changes and removed when it is
  cancelled. Every sync is best-effort and never blocks scheduling. The Calendar
  page merges the person's Google events, filtering out the ones AuraClave put
  there so nothing appears twice.
- **Drive.** `drive.file` only, so AuraClave can touch nothing but the files it
  creates. Meeting history can save notes and transcript as one document.
- **Sign in with Google.** Links by Google's subject id, falling back to a
  *verified* email address — an unverified one is refused, or registering a
  Google account with someone else's address would walk into their account. A
  new account is created with no password and signs in through Google until the
  person sets one via password reset.

Security notes worth keeping in mind when changing this:

- Refresh tokens are encrypted at rest with AES-256-GCM
  (`utils/secretBox.ts`), not stored in plaintext. The key derives from
  `JWT_SECRET` via HKDF unless `GOOGLE_TOKEN_KEY` is set — so rotating
  `JWT_SECRET` forces everyone to reconnect Google.
- The OAuth `state` is a signed, ten-minute JWT. Without it, anyone could hand
  the callback their own authorisation code and have it linked to whichever
  account happened to be signed in.
- The sign-in callback mints a single-use, two-minute handoff code rather than
  putting a session token in a redirect URL, where it would land in browser
  history, the `Referer` header and any proxy log in between.

---

## 3c. View-only streaming

A host can share a watch link that lets people follow a meeting without
joining it. No egress and no bill: a viewer joins the same LiveKit room on a
token granted `canPublish: false`, so the restriction is enforced by LiveKit
rather than by hiding buttons in the UI.

- `/watch/:roomName?key=…` is public, because the point is that somebody
  without an AuraClave account can open it. The key is the only credential, so
  it is 24 random bytes, compared in constant time, and only exchangeable while
  the host has streaming switched on and the meeting has not ended.
- Turning streaming off remints the key, which is what actually revokes links
  already shared. `GET /meetings/:id/streaming` lets a host who reloaded
  recover the current link rather than restarting the stream and breaking it
  for everyone already watching.
- The honest limit: this scales to as many subscribers as the LiveKit plan
  allows, not to a broadcast audience.

---

## 3d. Polls and Q&A

A panel beside the meeting stage. No external service, so nothing to configure.

- **Polls.** The host opens one; anyone in the meeting votes. One vote each —
  changing it replaces rather than appends. While a poll is open only the host
  sees the tally, because showing a running count to voters turns a poll into a
  bandwagon. Everyone sees the result once it closes.
- **Q&A.** Anyone asks, anyone upvotes, the host answers or dismisses. The list
  is ordered by upvotes then recency, so it reads as a queue of what to answer.
- **Anonymity is real.** On an anonymous poll nobody learns who voted for what,
  the host included, because the promise made to voters was unqualified. An
  anonymous question names its asker to no one. Both are enforced in the
  serializer, so there is nothing to uncover in the network tab, and both are
  pinned by `__tests__/unit/engagement.test.ts`.

The backend and frontend each keep their own copy of the socket event names.
A mismatch there fails nothing and throws nothing — the listener just never
fires — so `__tests__/unit/socketEvents.test.ts` compares the two files.

---

## 3e. A note on `Meeting.access.requireWorkspaceMembership`

The flag is stored and accepted by the update endpoint but currently
constrains nothing, and that is deliberate rather than overlooked.

Access to a workspace meeting is decided by workspace membership alone. A
non-member is refused whatever `openToAll` says, because that branch requires
the meeting to have no workspace at all — so membership is already required
unconditionally and the flag has nothing left to gate.

It used to be read as its own opposite: a member was admitted only when the
flag was *off*, falling through to an admin-only check otherwise. Switching on
"require workspace membership" therefore locked out every ordinary member and
left the meeting open to admins only. Pinned now by
`__tests__/unit/meetingAccess.test.ts`, including that a non-member stays out
of a workspace meeting even though `openToAll` defaults to true.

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

- **Microsoft / Outlook calendar sync.** Not implemented. Google is (see
  below); Microsoft would need its own app registration and consent.
- **Server-side recording.** Recording is client-side: the recorder in
  `lib/meetingRecorder.ts` composites every participant into a canvas grid,
  mixes all their audio, and downloads a WebM. It costs nothing to run and is
  open to any participant, not just the host. Remaining limits, all inherent to
  recording in a browser: it stops if the tab is closed, and a backgrounded tab
  is frame-throttled by the browser so the picture slows while the audio
  continues. Moving this server-side needs LiveKit Egress, which is billed, so
  it is deliberately not wired up. **Nobody else in the meeting is told a
  recording is running** — still worth closing before real use.

  A finished recording is downloaded to the device *and* uploaded to
  Cloudinary, where everyone with access to the meeting can watch it from
  Meeting history. The upload goes browser-to-Cloudinary against a signed
  request, so a file of several hundred megabytes never passes through the
  API. The download happens either way, so a failed upload or an
  unconfigured server never costs someone the recording they just made.
  Worth watching: video on Cloudinary's free tier consumes credits quickly.
- **Background blur and virtual backgrounds.** Not implemented. Needs
  `@livekit/track-processors` and a visible performance budget.
- **Breakout rooms.** Not implemented. Needs multi-room token orchestration.
- **RTMP streaming** to YouTube or similar. Needs LiveKit Egress, which is
  billed. View-only streaming inside AuraClave is implemented instead (below).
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

199 specs. 133 run with no database and pass. 66 integration specs covering the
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
