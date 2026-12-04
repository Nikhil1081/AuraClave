# Implementation roadmap

**Rewritten for 2.0** to record what was delivered against the brief's nine
milestones, and what remains.

Authoritative detail lives in [`../STATUS.md`](../STATUS.md); this is the
milestone view.

---

## Delivered

### Milestone 1 — Repository inspection and architecture ✅

Audited at commit `7cdfb73`: 1,196 backend lines across 5 files, no database,
11 endpoints, 85% of the requested platform absent. Eleven defects found,
including three critical ones that were live. Legacy coupling mapped (Supabase
already a stub; Firebase hosting config only). PostgreSQL design superseded by
MongoDB. → `architecture/CURRENT_STATE_AUDIT.md`

### Milestone 2 — Design system and shell ✅

CSS-variable design system with a real light theme, not an inversion.
Thirteen-section shell with a workspace switcher, notifications, global search
on ⌘K, availability, and a responsive sidebar that becomes a drawer. Namespaced
`ac-` so the working meeting room's styles were untouched.

### Milestone 3 — Backend and authentication ✅

Layered TypeScript backend. MongoDB Atlas with 22 indexed collections. bcrypt,
short access tokens, rotating hashed refresh tokens with replay detection,
password reset, email verification, profile management, and server-side RBAC
through one access service shared by HTTP and sockets.

### Milestone 4 — Workspaces and messaging ✅

Workspaces with four roles, invitations, ownership transfer, archiving. Teams
and channels, public and private. Direct and group conversations with
deduplicated DMs. Messages with threads, reactions, read receipts, edit, soft
delete, mentions, attachments and scoped search. Authenticated Socket.IO with
presence, typing and notification delivery.

### Milestone 5 — Meetings ✅ *(needs LiveKit keys to verify)*

Instant and scheduled meetings, timezone-aware. Server-issued LiveKit tokens
with host grants decided server-side. Waiting room with socket-delivered
admission. Host moderation. Attendance and duration. Signature-verified
webhook. Meeting history. The existing meeting room preserved.

### Milestone 6 — AI integration ✅ *(needs a Groq key to verify)*

Whisper-compatible transcription, grounded summaries, action-item extraction
into a human-approval queue, an assistant scoped to the caller's authorised
meetings, MongoDB-text meeting memory, late-join catch-up. Eleven languages.
Model resolved against Groq's live list rather than hardcoded.

### Milestone 7 — Productivity ✅ *(files need Cloudinary keys)*

Tasks with a Kanban board, comments, priorities, due dates and AI provenance.
Calendar month view over AuraClave meetings. Cloudinary files with scoped
access. Global search across nine types. Admin usage, activity and audit trail.

### Milestone 8 — Security and testing ⚠️ **partly**

Done: authorisation audit, zod validation everywhere, rate limiting, helmet,
CORS allowlist, NoSQL sanitising, redacted logging, mobile-responsive layouts,
162 specs written.

Not done: **66 integration specs are unverified** because the build environment
could not run a MongoDB instance. See `../TESTING.md` §3. No browser end-to-end
tests, no load testing.

### Milestone 9 — Deployment ✅

Render blueprint with a health check and persistent generated secrets.
Documented Atlas, LiveKit, Groq, Cloudinary and SMTP setup. Independent
frontend deployment with code splitting. Full troubleshooting table.
→ `deployment/SETUP.md`

---

## Remaining

### Before public launch

1. **Run the integration suite** against a real database. Highest value by a
   distance — it is the only work that has not been executed.
2. **Configure SMTP.** Blocking for any real user.
3. Verify meetings with LiveKit keys; verify AI with a Groq key.
4. Set `FRONTEND_URL` to exact production origins.

### Next, in rough value order

5. **Browser end-to-end tests** for the auth → workspace → chat → meeting path.
6. **Socket.IO Redis adapter**, before scaling past one instance.
7. **Shared scheduler** for the reminder jobs, same reason.
8. **Meeting recording.** Schema and webhook handler exist; needs LiveKit Egress
   and storage.
9. **Mobile apps.** Both point at the old API; `mobile/auraclave/` is an
   unmodified Expo starter.

### Later

10. External calendar sync (Google, Microsoft) — needs OAuth clients and
    verified scopes.
11. Background blur and virtual backgrounds.
12. Breakout rooms.
13. Collaborative whiteboard.
14. Real-time streaming transcription (current live captions are Chromium-only).
15. Web and mobile push notifications.
16. MFA.

---

## Not planned

Deliberate decisions, not oversights.

- **A paid vector database for meeting memory.** The brief rules it out without
  approval; MongoDB text search is implemented instead.
- **Returning to PostgreSQL.** The brief specifies MongoDB Atlas only.
- **Deploying the frontend to Render.** Explicitly excluded by the brief.
- **Fake data anywhere.** No sample charts, no placeholder participants, no
  invented activity. An empty workspace shows empty states.
