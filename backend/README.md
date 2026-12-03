# AuraClave API

Express + TypeScript + MongoDB. 126 endpoints, 22 collections, 24 Socket.IO
events.

Setup, Atlas, integrations and deployment:
[`../docs/deployment/SETUP.md`](../docs/deployment/SETUP.md).
API reference: [`../docs/api/REST_API.md`](../docs/api/REST_API.md).

## Run it

```bash
npm install
cp .env.example .env     # MONGODB_URI, JWT_SECRET, JWT_REFRESH_SECRET
npm run dev              # :5000, watch mode
curl localhost:5000/health
```

`"degraded"` is correct on a fresh setup: the database is up and the optional
integrations are not configured.

```bash
npm run build            # tsc -> dist/, tests excluded
npm start                # production
npm run typecheck
npm test                 # 138 specs; integration ones skip without a database
npm run test:unit        # the 72 that need nothing
npm run test:integration # needs MONGODB_TEST_URI — clears that database
npm run migrate:users    # import legacy data/users.json accounts
npm run seed:dev         # development workspace; refuses in production
```

## Layout

```
src/
  config/       env validation, mongoose connection, redacting logger
  models/       22 schemas — the only place field shapes are defined
  middleware/   auth, workspace roles, zod validate, errors, CORS,
                helmet, rate limits, NoSQL sanitise
  controllers/  HTTP handlers
  routes/       /api/v1 routers
  services/     business logic, LiveKit, Groq, Cloudinary, email, access control
  sockets/      Socket.IO bootstrap, rooms, handlers
  validators/   zod schemas
  jobs/         interval tasks
  utils/        ApiError, asyncHandler, pagination, token hashing
  scripts/      migration, seed
  __tests__/    unit, contract, integration
```

## Four conventions to follow when extending this

**`services/access.service.ts` is the only answer to "may this user see this?"**
Both the controllers and the socket handlers call it. Adding a second
implementation is how a websocket ends up exposing what an HTTP route refuses.

**404, not 403, for anything invisible.** A workspace, private channel, direct
conversation or meeting the caller has no claim to returns 404, so the API
cannot be used to enumerate ids.

**`ApiError.unavailable()` for an unconfigured integration,** with the
environment variable names in the message. It is the one 5xx whose message is
deliberately shown to the caller — that is what makes the UI able to explain
itself.

**Wrap every async handler in `asyncHandler`.** Express 4 does not forward a
rejected promise to the error middleware, so without it a thrown error becomes
an unhandled rejection and the request hangs.

## Environment

See [`.env.example`](./.env.example), which documents where each value comes
from. `MONGODB_URI`, `JWT_SECRET` and `JWT_REFRESH_SECRET` are required;
`FRONTEND_URL` is required in production or the API refuses browser requests.
LiveKit, Groq, Cloudinary and SMTP are each optional and degrade with a clear
503.
