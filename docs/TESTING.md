# AuraClave testing report

184 specs. **118 pass. 66 are written but unverified**, for the reason in
section 3 — read that before relying on them.

```bash
cd backend
npm test                 # everything; integration specs skip without a database
npm run test:unit        # the 72 that need nothing
npm run test:integration # the 66 that need MongoDB
npm run typecheck        # backend
cd ../nexmeet && npm run typecheck && npm run build
```

---

## 1. What passes now (118 specs)

No database needed. These run in about 5 seconds.

### Unit — 66 specs

| File | Covers |
|---|---|
| `roles.test.ts` | Role ranking and `roleAtLeast` in both directions across all four roles |
| `sanitize.test.ts` | NoSQL operator stripping: top-level `$where`, `{ $ne: null }` turned back into an equality value, operators nested in arrays, dotted keys |
| `tokens.test.ts` | Token/hash correspondence, that a hash never contains its token, 200 unique tokens, URL-safety, room codes matching the schema pattern |
| `pagination.test.ts` | Defaults, skip arithmetic, the 100 cap, junk input, no negative page or skip, `hasMore` |
| `upload-validation.test.ts` | Allowed types accepted, executables refused, empty and oversized refused, kind classification, filename traversal stripping |
| `groq-parsing.test.ts` | Clean JSON, fenced JSON, an object surrounded by chatter, and `null` rather than a throw on garbage |
| `apiError.test.ts` | Status and code per helper, and which messages are safe to show a caller |
| `secretBox.test.ts` | Round-trip, that the plaintext never appears in the stored value, a fresh ciphertext each time, refusal under a different key, refusal of a tampered ciphertext, and null rather than a throw on junk |
| `unread.test.ts` | That unread counting stays in the database (`$sum`, never `$push`), that each channel is windowed by its own last-read mark, that a member with no mark has read nothing, that the caller's own and deleted messages are excluded, and that no query is issued for a caller who belongs to nothing |

### HTTP contract — 52 specs

`contract/api-contract.test.ts`, via supertest against the real app with no
database.

- **Service metadata** — root identity; `/health` returning 503 while MongoDB is
  down; the integration configuration report.
- **Error contract** — structured 404 for an unknown route; malformed JSON as
  400 rather than 500; no stack trace in a client error.
- **Authentication gate** — 20 protected routes each refused without a token,
  plus a forged token and a token signed with the wrong secret.
- **Validation** — registration rejecting a bad email, a weak password and an
  empty name together, with per-field details; the letter-and-number password
  rule; a malformed refresh token rejected before any database access.
- **Cross-origin policy** — the configured origin allowed with credentials; an
  unknown origin **not** echoed back; security headers present; `x-powered-by`
  absent.
- **LiveKit webhook** — an unsigned webhook refused with 401.

### Two real bugs these found

1. **`ApiError.unavailable` was hiding its own message.** It inherited the rule
   that a 5xx message is never echoed, which also suppressed the "set
   `LIVEKIT_URL`" instruction the 503 was carrying — the exact opposite of a
   useful unavailable state. `apiError.test.ts` caught it.

2. **Unknown URLs answered 401 instead of 404.** Four routers are mounted at
   `/` because their paths span two shapes, and a router-level `requireAuth`
   therefore intercepted every unmatched path under `/api/v1`. The guard is now
   per-route, so a typo'd URL reaches the 404 handler with the protection
   unchanged.

---

## 2. Integration specs (66, written, unverified)

These need a real MongoDB because they exercise indexes, text search,
aggregation pipelines and unique constraints — none of which a mock reproduces,
and all of which are where this kind of code actually breaks.

```bash
cd backend
MONGODB_TEST_URI="mongodb://127.0.0.1:27017/auraclave-test" npm run test:integration
```

**Use a scratch database.** Every run clears all collections in it.

Any of these works: a local `mongod`, Docker
(`docker run -d -p 27017:27017 mongo:7`), or a separate Atlas database. Atlas is
slower but closest to production.

### `auth.test.ts` — 14 specs

Registration and session shape; that no response or stored document leaks a
password hash; that the stored value is a bcrypt hash and not the password;
duplicate email as 409; login; **identical messages for a wrong password and an
unknown email**; `/auth/me`; refresh rotation with the old token refused;
**replay of a revoked token revoking the whole family**; password change
invalidating other sessions; password reset not revealing whether an email
exists; the full reset flow including single use; email verification.

### `workspace-chat.test.ts` — 17 specs

Workspace creation with the seeded `#general`; invitation and acceptance; a
non-member getting 404 rather than 403; a member blocked from admin actions;
the owner being un-removable and un-demotable; message persistence read back by
a different user; **a private channel invisible to non-members for read, post
and join**; one direct conversation per pair rather than two; **a direct message
private even from the workspace owner**; messaging someone outside the workspace
refused; edit and delete limited to the author with soft-delete semantics
verified; threading with reply counts and replies excluded from the main
timeline; reaction toggling; **message search returning 2 results to a member of
both channels and 1 to a member of only the public one**; ownership transfer
demoting the previous owner; archive requiring the exact name.

### `meetings-ai.test.ts` — 21 specs

Instant meeting persistence with the host recorded in MongoDB; scheduling with a
timezone and invitee notifications; an unknown timezone and a backwards time
range refused; inviting a non-member refused; moderation, ending and editing
limited to the host; the host un-removable from their own meeting; **the waiting
room holding a guest with no token issued, the host seeing them, and admission
granting a token**; the waiting list hidden from a non-host; attendance and
duration on end; cancellation notifying invitees; a meeting hidden from someone
with no claim to it.

AI: the status endpoint reporting configuration rather than failing;
**transcript text refused without the caller's consent and accepted after it**;
consent timestamped; **a segment attributed to the authenticated sender, not a
client-supplied speaker id**; transcript text refused when the meeting has
transcription off; a summary request with no transcript returning a clear 400
instead of an invented summary; the assistant scoped to zero meetings for an
outsider; memory search authorised-only; **AI proposals absent from the task
list until approved**.

Each AI spec branches on whether Groq is configured, so the suite is meaningful
either way: with no key it asserts the 503 and its message, with a key it
asserts the behaviour.

### `tasks-search.test.ts` — 14 specs

Task creation and assignee notification; assigning outside the workspace
refused; `completedAt` set on completion and cleared on reopen; an assignee able
to advance status without owning the task; an unrelated member blocked from
rewriting a task; board grouping; the overdue filter; notification read and
count; **one user unable to clear another's notifications**; a notification
preference switched off actually suppressing delivery; cross-type search with
permission scoping; user search limited to shared workspaces; **the dashboard
returning real empty states rather than sample data**; admin usage and audit
trail; admin endpoints refused to a plain member.

---

## 3. Why the 66 are unverified

The environment this was built in blocks MongoDB's binary download hosts
(`fastdl.mongodb.org` returns 403 through its egress proxy),
`mongodb-memory-server` therefore cannot provision a `mongod`, no MongoDB
package exists in the available apt repositories, and no Atlas credentials were
available.

So: the specs are written against the real API and the real models, and they
have never been executed. Treat them as a careful specification of intended
behaviour, not as evidence. **Running them is the highest-value next step on
this project** — it is the only part of the work that has not been exercised.

If a spec fails, the likely causes in order are: a wrong field name in an
assertion, an index not yet built on a fresh database, or a genuine bug. All
three are worth knowing.

---

## 4. Also verified by hand

| Check | Result |
|---|---|
| Backend typecheck (`tsc --noEmit`) | Clean |
| Backend production build | Clean; test files excluded from `dist` |
| Frontend typecheck (`tsc -b`) | Clean |
| Frontend production build | Clean |
| Server startup with no `JWT_SECRET` in production | Refuses to start with a message naming the variable |
| Server startup with an unreachable MongoDB | Fails fast with `ECONNREFUSED` rather than serving 500s |
| Server startup with everything set | Reaches the listen step; **caught the IPv6 rate-limit crash** |
| Bundle splitting | Entry 280 kB; LiveKit's 575 kB loads only on the meeting route |

The startup check is what surfaced the IPv6 rate-limiter defect:
`express-rate-limit` v8 refuses a custom key function that reads `req.ip`
directly, because an IPv6 client can draw a fresh address per request from its
own block and bypass every limit. It crashed the process on boot, so no request
would ever have been served.

---

## 5. Not covered

Honest gaps, roughly in priority order.

- **No end-to-end browser tests.** No Playwright or Cypress. The UI is verified
  by typecheck and build only. A real two-participant meeting, screen share and
  host moderation have not been clicked through, because that needs LiveKit
  credentials.
- **No load testing.** Message fan-out, socket connection counts and Atlas M0
  behaviour under concurrency are all unmeasured.
- **The AI integrations have never called Groq.** Prompt grounding, JSON
  parsing against real model output, model fallback and Whisper transcription
  are all unverified against the live API. The JSON parser is unit-tested
  against the shapes models actually return, which is the next best thing.
- **Cloudinary uploads have never run.** Validation and access control are
  tested; the upload call itself is not.
- **No email has been sent.** The no-SMTP path is what the tests exercise.
- **Socket.IO is tested only through its handlers' access checks.** No test
  opens a real socket and asserts an event arrives.
- **The mobile apps are untested and do not work against 2.0.** `mobile/` points
  at the old API and `mobile/auraclave/` is an unmodified Expo starter.
