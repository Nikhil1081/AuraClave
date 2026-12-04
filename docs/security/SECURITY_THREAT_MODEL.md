# AuraClave security model

**Rewritten for 2.0.** Maps each asset and threat to the control that actually
addresses it in the implemented code, with file references.

---

## Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Password hashes | `users.passwordHash` | Credential reuse across services |
| Session tokens | `refreshtokens.tokenHash` | Account takeover |
| Message content | `messages` | Private business conversation |
| Meeting transcripts | `meetingtranscripts` | Verbatim speech, the most sensitive data here |
| Meeting media | LiveKit (transient) | Live audio and video |
| Files | Cloudinary; metadata in `files` | Shared documents |
| Workspace membership | `workspacemembers` | The basis of every authorisation decision |
| Integration secrets | Server environment | Spend, and access to every workspace's data |
| Audit trail | `auditlogs` | Incident reconstruction |

---

## Trust boundaries

1. **Browser → API.** Everything crossing it is hostile until validated.
2. **API → MongoDB Atlas.** TLS; credentials server-side only.
3. **API → third parties.** Outbound only, except the LiveKit webhook, which is
   inbound and signature-verified.
4. **Workspace → workspace.** Hard boundary. Every scoped query is constrained
   by membership before it runs.
5. **User → user within a workspace.** Direct messages and private channels are
   not visible to workspace admins.

---

## Threats and controls

### Authentication

| Threat | Control | Where |
|---|---|---|
| Credential stuffing | 10 failures per 15 min, counting failures only; identical response for a wrong password and an unknown email | `middleware/rateLimit.ts`, `controllers/auth.controller.ts` |
| Offline cracking of a leaked database | bcrypt cost 12; hash is `select: false` | `models/User.ts` |
| Account enumeration | Same login message either way; same forgot-password response either way; 404 not 403 for invisible resources | `auth.controller.ts`, `middleware/workspace.ts` |
| Stolen access token | 15-minute default TTL | `config/env.ts` |
| Stolen refresh token | Random, SHA-256 hashed, single-use with rotation. Replay of a revoked token revokes the whole family | `services/auth.service.ts` |
| Session surviving a password change | All sessions revoked on change and on reset | `auth.controller.ts` |
| Session surviving account disablement | User loaded from MongoDB on every request; `disabledAt` checked | `middleware/auth.ts` |
| Forged token | Signature verified; token `type` claim checked | `middleware/auth.ts` |
| Reset-link reuse | Single use, hashed, 1-hour TTL, one live token per purpose | `services/auth.service.ts` |

### Authorisation

| Threat | Control | Where |
|---|---|---|
| Client-asserted role | Roles read from `workspacemembers` server-side, never from the request | `middleware/workspace.ts` |
| Cross-workspace access | Every scoped query constrained by membership first | `services/access.service.ts` |
| Private channel access | Hidden entirely; read, post and join all refused | `access.service.ts` |
| DM access by an admin | **No admin override on conversations** — deliberate | `access.service.ts` |
| Privilege escalation | An admin cannot change another admin's role or create one; only the owner can | `workspace.controller.ts` |
| Orphaned workspace | The owner cannot be removed or leave; ownership must be transferred | `workspace.controller.ts` |
| Socket bypassing HTTP checks | Socket joins call the same access service | `sockets/index.ts` |
| Search leaking invisible data | Authorised id sets computed before every query branch | `search.controller.ts`, `message.controller.ts` |
| Forged meeting moderation | `roomAdmin` in the LiveKit grant set from the server's host check; not requestable | `services/livekit.service.ts`, `meeting.controller.ts` |
| Notification tampering | Mutations scoped to the caller's own rows | `notification.controller.ts` |

### Injection and input

| Threat | Control | Where |
|---|---|---|
| NoSQL operator injection | Keys starting `$` or containing `.` stripped from body, params and query | `middleware/sanitize.ts` |
| Malformed or oversized input | zod on every route; unknown keys stripped; body capped at 12 MB | `middleware/validate.ts`, `app.ts` |
| Path traversal in a filename | Directory components and control characters stripped | `services/cloudinary.service.ts` |
| Malicious upload | MIME allowlist; executables refused; size checked against the **decoded** bytes | `cloudinary.service.ts`, `file.controller.ts` |
| Mass assignment | Controllers copy named fields; zod strips the rest | throughout |
| Spoofed transcript attribution | The speaker is the authenticated user; a client-supplied id is ignored | `ai.controller.ts` |

### Transport and browser

| Threat | Control | Where |
|---|---|---|
| Cross-origin credentialed requests | Explicit `FRONTEND_URL` allowlist; no reflection | `middleware/security.ts` |
| Clickjacking, MIME sniffing | helmet | `middleware/security.ts` |
| Downgrade | HSTS in production | `middleware/security.ts` |
| Socket CORS bypass | Socket.IO uses the same allowlist | `sockets/index.ts` |
| Stack traces to clients | 5xx messages never echoed | `middleware/error.ts` |
| Secrets in the bundle | Only `VITE_API_URL` reaches the browser | `nexmeet/.env.example` |

### Third parties

| Threat | Control | Where |
|---|---|---|
| Forged LiveKit webhook | JWT signature verified; 401 with no detail | `services/livekit.service.ts` |
| AI quota exhaustion | Per-user hourly budget; input truncated to `AI_MAX_INPUT_CHARS` | `middleware/rateLimit.ts`, `services/ai.service.ts` |
| Leaked key | Server-side only; never returned; redacted from logs | `config/logger.ts` |
| Provider outage mistaken for a bug | 503 / 429 / 502 distinguished, each with a real message | `services/groq.service.ts` |

### Privacy

| Threat | Control | Where |
|---|---|---|
| Speech recorded without consent | Requires the meeting's flag **and** the individual's `aiConsent.allowTranscription` | `ai.controller.ts`, `sockets/handlers/meeting.handler.ts` |
| Consent with no record | Timestamped on change | `models/UserSettings.ts` |
| AI inventing attributed statements | Grounding instruction on every prompt; answers the material does not support returned as `grounded: false` | `services/ai.service.ts` |
| Fabricated task owners and deadlines | Kept only when the transcript stated them; a named assignee matched against real participants | `services/ai.service.ts` |
| Unreviewed AI output becoming work | Proposals require human approval before a task exists | `models/MeetingTaskProposal.ts` |
| Transcripts readable by outsiders | Memory search scoped to the authorised meeting set | `ai.controller.ts` |
| Sensitive data in logs | Key-name redaction | `config/logger.ts` |
| Sensitive data in the audit trail | Action and target only; never credentials or message bodies | `services/audit.service.ts` |
| Message content recoverable after deletion | Soft delete clears `body` and `attachments` | `message.controller.ts` |

---

## Accepted risks

Recorded rather than hidden.

| Risk | Why accepted | Mitigation if it matters |
|---|---|---|
| Atlas allows `0.0.0.0/0` for Render | Render free instances have no static outbound IP | A strong generated password; a paid plan for IP allowlisting |
| No MFA | Not in the brief | TOTP on top of the existing auth service |
| No encryption at rest beyond Atlas's own | M0 provides disk encryption; no field-level encryption | Field-level encryption for transcripts if required |
| LiveKit sees meeting media | Inherent to an SFU | LiveKit E2EE, at the cost of server-side recording |
| Groq sees transcript text sent for summarisation | Inherent to a hosted LLM | Self-hosted inference, or disable AI per workspace |
| Refresh tokens in `localStorage` | Chosen for a cross-origin split deployment where cookies need extra configuration | httpOnly `SameSite=None; Secure` cookies plus CSRF protection |
| No per-workspace data residency | Single cluster | Per-region clusters |

---

## Before public launch

Ordered by what would hurt most if skipped.

1. **Run the integration suite** against a real database. The authorisation
   specs are the ones that matter here, and they have not been executed
   (`docs/TESTING.md` §3).
2. **Configure SMTP.** Without it nobody outside your team can verify an email
   or reset a password.
3. **Set `FRONTEND_URL` to exact production origins.** No wildcards.
4. **Confirm `JWT_SECRET` and `JWT_REFRESH_SECRET` persist across deploys**, or
   every user is signed out on each one.
5. **Add a socket adapter before scaling past one instance**, or real-time
   silently works for only some users.
6. **Review the audit trail** covers what your compliance needs; extend
   `recordAudit` call sites if not.
7. **Decide on data retention.** Transcripts have no TTL by design, because
   deleting a meeting record is a product decision, not a default.
