# AuraClave 2.0

**Your workspace. Your conversations. Your intelligence.**

An AI-powered communication and collaboration platform: real-time chat,
workspaces and teams, video meetings, and AI that works from what was actually
said in them.

---

## Status

Working and type-clean. Five features are complete in code but need a
credential you hold before they can run, and 66 integration tests are written
but have never been executed.

**[`docs/STATUS.md`](./docs/STATUS.md) has the honest picture** — the
acceptance-criteria checklist, the eleven bugs found and fixed in the existing
code, what is not implemented, and what to do next in order. Read it before
deploying.

---

## What it does

**Communication** — direct and group messages, public and private channels,
threads, reactions, read receipts, typing indicators, mentions, file
attachments, and search that respects who can see what.

**Workspaces** — four roles (owner, admin, member, guest) enforced server-side,
email invitations, teams, ownership transfer, member management.

**Meetings** — instant and scheduled, timezone-aware, LiveKit WebRTC with
screen sharing, waiting room, host moderation, attendance tracking, live
captions in eleven languages.

**AI** — meeting transcription, summaries, action-item extraction, and an
assistant you can ask about your meetings. Three things it will not do: invent
a speaker, a decision, an owner or a date; read a meeting you have no access
to; or put a task in your queue without a person approving it first. When the
transcripts do not answer a question, it says so.

**Work** — tasks with a Kanban board, comments, due dates and reminders;
calendar; files; notifications with per-type preferences; admin usage and an
audit trail.

---

## Quick start

```bash
git clone https://github.com/Nikhil1081/AuraClave.git
cd AuraClave
npm run install:all

cp backend/.env.example backend/.env
cp nexmeet/.env.example nexmeet/.env
```

Set three values in `backend/.env`:

```bash
MONGODB_URI=mongodb+srv://...     # a free Atlas M0 cluster
JWT_SECRET=                        # node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_REFRESH_SECRET=                # run it again, use a different value
```

```bash
npm run dev:backend     # :5000
npm run dev:frontend    # :5173
```

Then `curl http://localhost:5000/health`. `"degraded"` is correct on a fresh
setup: the database is connected and the optional integrations are not
configured yet.

**[`docs/deployment/SETUP.md`](./docs/deployment/SETUP.md)** covers Atlas, every
integration, Render, Vercel and troubleshooting.

---

## Stack

| | |
|---|---|
| Frontend | React 19, TypeScript, Vite, React Router, Socket.IO client, LiveKit client |
| Backend | Node 20+, Express, TypeScript, Mongoose, Socket.IO, zod, helmet |
| Database | MongoDB Atlas — 22 collections |
| Meetings | LiveKit Cloud (WebRTC SFU) |
| AI | Groq — Llama for language, Whisper for transcription |
| Files | Cloudinary |
| Deployment | Render (API) + Vercel or similar (frontend) |

Every integration is optional. Without one, its endpoints return 503 naming the
variables to set, and the UI says so rather than offering a control that fails.

---

## Repository layout

```
backend/           Express API — 126 endpoints, 22 models, 138 tests
nexmeet/           React frontend — 13-section shell + the meeting room
mobile/            Expo apps — NOT updated for 2.0, see STATUS.md
docs/              Architecture, API, deployment, testing, security
```

---

## Documentation

| | |
|---|---|
| [Status and limitations](./docs/STATUS.md) | **Start here** |
| [Setup and deployment](./docs/deployment/SETUP.md) | Local, Atlas, integrations, Render, Vercel |
| [REST API](./docs/api/REST_API.md) | All 126 endpoints |
| [Socket events](./docs/api/SOCKET_EVENTS.md) | All 24 real-time events |
| [Database design](./docs/architecture/DATABASE_DESIGN.md) | 22 collections, every index, the reasoning |
| [Architecture](./docs/architecture/TARGET_ARCHITECTURE.md) | Layers, flows, security model |
| [Current-state audit](./docs/architecture/CURRENT_STATE_AUDIT.md) | What the code was before 2.0 |
| [Testing](./docs/TESTING.md) | What passes, what is unverified, what is uncovered |
| [Security model](./docs/security/SECURITY_THREAT_MODEL.md) | Threats mapped to controls, with accepted risks |
| [Roadmap](./docs/roadmap/IMPLEMENTATION_ROADMAP.md) | Delivered and remaining |

---

## Scripts

From the repository root:

```bash
npm run install:all      # both workspaces
npm run dev:backend      # API with watch
npm run dev:frontend     # Vite dev server
npm run build            # production API build
npm run build:frontend   # production frontend build
npm test                 # backend tests
npm run typecheck        # both workspaces
```

In `backend/`:

```bash
npm run migrate:users           # import the legacy data/users.json accounts
npm run migrate:users -- --dry-run
npm run seed:dev                # a development workspace (refuses in production)
npm run test:unit               # the 72 specs that need no database
npm run test:integration        # the 66 that need MONGODB_TEST_URI
```

---

## Three things worth knowing before deploying

1. **`FRONTEND_URL` is required in production.** Without it the API refuses
   every browser request. That is deliberate: the previous configuration
   reflected any origin back with credentials enabled, which let any website a
   signed-in user visited call the API as them.

2. **`JWT_SECRET` must persist across deploys.** The server refuses to start
   without it in production, and a changing value signs every user out on each
   deploy. Use Render's generated value.

3. **Run `npm run migrate:users` once.** Accounts previously lived in a JSON
   file on Render's ephemeral disk and were wiped on every deploy. The script
   imports what survived, passwords intact.
