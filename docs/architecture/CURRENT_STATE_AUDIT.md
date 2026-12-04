# Current-state audit

**Rewritten for 2.0.** The previous version of this file was prepared without
repository access and labelled its claims "Known / Proposed / Verify". This
version is measured against the code at commit `7cdfb73` — the state of `main`
immediately before the 2.0 work began.

---

## What existed

A working single-purpose video meeting application. Not a collaboration
platform, but what it did, it did well.

### Repository layout

| Path | Contents |
|---|---|
| `backend/` | Express + TypeScript, 5 files, 1,196 lines |
| `nexmeet/` | React 19 + Vite frontend (named `auraclave` in its manifest) |
| `mobile/` | Expo app using LiveKit React Native |
| `mobile/auraclave/` | An **unmodified Expo starter template** — `explore.tsx`, `themed-text.tsx` and the rest, untouched |
| `docs/` | The Milestone 0 pack, targeting PostgreSQL |

Both builds passed cleanly. 50 commits on a single `main` branch.

### Backend, measured

```
src/server.ts      440 lines   all routes, inline
src/auraweave.ts   394 lines   WebSocket mesh signaler — never imported
src/roomManager.ts 152 lines   in-memory room state
src/db.ts          120 lines   JSON-file user store
src/auth.ts         90 lines   JWT helpers
```

11 endpoints: a LiveKit token, four auth routes, one AI route, five
waiting-room and moderation routes.

### Frontend, measured

```
src/index.css                      3,497 lines   dark only
src/components/AuraWeaveConference.tsx  1,418 lines
src/contexts/LanguageContext.tsx     540 lines   11 languages
src/lib/auraweave.ts                 562 lines   LiveKit hook
src/pages/Dashboard.tsx              221 lines   2 nav items
```

Routes: `/`, `/auth`, `/setup`, `/dashboard`, `/meeting/:roomName`.

### What worked

- **LiveKit meetings** — tokens, screen share with system audio, gallery and
  speaker layouts, in-meeting chat with message chunking, hand raise,
  reactions, connection-quality indicators, token refresh before the two-hour
  expiry with tracks kept alive, reconnection handling.
- **Browser live captions** in 11 languages via the Web Speech API.
- **Groq AI meeting notes** from the caption transcript and chat.
- **Waiting room and host moderation** — admit, reject, mute, remove.
- **Auth** — register, login, profile with avatar, JWT.

### What did not exist

No database. No chat outside a meeting. No workspaces, teams, channels,
conversations, tasks, calendar, files, search or administration. No Socket.IO.
No tests. No input validation library. No rate limiting. No security headers
beyond three set by hand.

Against the 2.0 brief: **roughly 85% of the requested platform was absent**,
and what was present was the hardest part to get right.

---

## Defects found

Eleven, with severity as assessed at the time. All are fixed; `STATUS.md`
section 3 is the full list with what each fix was.

### Critical

**1. Every user account was deleted on every deploy.** `db.ts` persisted users
to `backend/data/users.json`. Render's free tier has no persistent disk, so the
file reset on each deploy and each instance restart. The repository's copy held
one account created 2026-11-09. This was live.

**2. CORS reflected any origin with credentials enabled.**
`cors({ origin: true, credentials: true })` in `server.ts` echoes whatever
`Origin` the caller sends. With credentials allowed, any website a signed-in
user visited could call the API as them.

**3. Host identity and waiting-room state were in process memory.**
`roomManager.ts` held a module-level `Map`. Lost on restart; wrong on any second
instance. A host who reconnected stopped being the host, and their waiting-room
decisions were gone.

### High

**4. A missing `JWT_SECRET` silently generated a random per-process secret.**
Added in commit `8662386` to stop a crash, but it meant every session was
invalidated on each restart and tokens from one instance were rejected by
another.

**5. `/api/ai` returned 401 for every internal failure.** A catch-all returning
401 meant a Groq outage, a bad key and an expired session were indistinguishable
to the client.

**6. No rate limiting anywhere.** The login endpoint was open to unlimited
credential stuffing, and `/api/ai` to unlimited spend against the Groq quota.

### Medium

**7. 394 lines of dead code.** `auraweave.ts` exported `AuraWeaveSignaler`,
which `server.ts` never imported. A custom WebSocket mesh signaler superseded by
LiveKit, left in the tree.

**8. `auraclave-root: file:..`** in both `package.json` files — a
self-referencing dependency on the repository root that breaks a
`rootDir`-scoped install on Render and Vercel.

**9. `@types/*` and `typescript` in runtime `dependencies`**, inflating the
production install.

**10. No input validation.** Hand-written checks per route, inconsistent, and
no protection against a MongoDB operator arriving in a request body — which
would have mattered the moment a database was introduced.

**11. A 959 kB single JavaScript bundle**, including the LiveKit SDK on the
marketing page.

### Already resolved before 2.0

Supabase was already reduced to a three-line stub (`isSupabaseConfigured = true;
supabase = null`), though `@supabase/supabase-js` remained in `package.json`.
Firebase had no SDK dependency — only `firebase.json` and `.firebaserc` hosting
config. The brief's concern about legacy coupling was largely already addressed
in code.

---

## What was kept

Preserving working behaviour was an explicit constraint, and the meeting room
was the strongest part of the codebase.

| Kept | Change |
|---|---|
| `AuraWeaveConference.tsx` | Token source, moderation calls and user field names only. LiveKit logic untouched |
| `lib/auraweave.ts` | Token endpoint only |
| `LanguageContext.tsx` | Unchanged |
| `index.css` | Unchanged. The 2.0 design system is additive, under an `ac-` prefix |
| `Home.tsx`, `Auth.tsx`, `Brand.tsx`, `WaitingRoom.tsx`, `ProfileModal.tsx` | Repointed at the new API |

| Removed | Why |
|---|---|
| `backend/src/auraweave.ts` | Dead code, never imported |
| `backend/src/db.ts` | JSON store, replaced by MongoDB |
| `backend/src/auth.ts` | Superseded by `middleware/auth.ts` |
| `backend/src/roomManager.ts` | Superseded by `MeetingParticipant` |
| `nexmeet/src/lib/supabase.ts` | A stub that did nothing |
| `nexmeet/src/lib/auth.ts` | Superseded by `api/client.ts` |
| `nexmeet/api/` | Vercel functions superseded by the Express backend |
| `nexmeet/firebase.json`, `.firebaserc` | Unused hosting config |
| `Dashboard.tsx` | Replaced by the shell's Home page |

`backend/data/users.json` is left in place until `npm run migrate:users` has
been run against a real database.
