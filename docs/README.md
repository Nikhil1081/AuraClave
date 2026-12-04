# AuraClave documentation

| Document | What it covers |
|---|---|
| [`STATUS.md`](./STATUS.md) | **Start here.** Acceptance-criteria checklist, the eleven bugs found and fixed, known limitations, and what to do next in order |
| [`deployment/SETUP.md`](./deployment/SETUP.md) | Local development, MongoDB Atlas, every integration, Render and Vercel deployment, troubleshooting |
| [`api/REST_API.md`](./api/REST_API.md) | All 126 endpoints, the response envelope, error codes, rate limits, and the three properties the AI layer enforces |
| [`api/SOCKET_EVENTS.md`](./api/SOCKET_EVENTS.md) | Socket.IO handshake auth, rooms, and all 24 events in both directions |
| [`architecture/DATABASE_DESIGN.md`](./architecture/DATABASE_DESIGN.md) | All 22 MongoDB collections, every index, the patterns used, and the three deviations from the brief with reasons |
| [`architecture/CURRENT_STATE_AUDIT.md`](./architecture/CURRENT_STATE_AUDIT.md) | What the codebase was before 2.0, measured rather than assumed |
| [`architecture/TARGET_ARCHITECTURE.md`](./architecture/TARGET_ARCHITECTURE.md) | The implemented architecture: layers, request and real-time flows, security model |
| [`TESTING.md`](./TESTING.md) | What passes, what is written but unverified and why, and what is not covered |
| [`security/SECURITY_THREAT_MODEL.md`](./security/SECURITY_THREAT_MODEL.md) | Assets, trust boundaries, threats, and which control addresses each |
| [`roadmap/IMPLEMENTATION_ROADMAP.md`](./roadmap/IMPLEMENTATION_ROADMAP.md) | What was delivered, and what is left |

## Reading order

**Deploying it:** `STATUS.md` → `deployment/SETUP.md`.

**Building on it:** `architecture/TARGET_ARCHITECTURE.md` →
`architecture/DATABASE_DESIGN.md` → `api/REST_API.md`.

**Reviewing it:** `STATUS.md` (sections 3 and 4) → `TESTING.md` →
`security/SECURITY_THREAT_MODEL.md`.

## A note on the previous documentation pack

The Milestone 0 pack in this folder specified **PostgreSQL**. The 2.0 brief
specifies **MongoDB Atlas only**, and MongoDB is what is implemented.
`DATABASE_DESIGN.md` has been rewritten and explicitly supersedes the
relational design rather than leaving two contradictory documents in place.
