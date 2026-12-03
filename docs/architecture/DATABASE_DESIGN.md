# AuraClave MongoDB schema

**Supersedes the PostgreSQL design previously in this file.** The 2.0 brief
specifies MongoDB Atlas only, so the relational design is withdrawn rather than
left to contradict the implementation.

Source of truth: `backend/src/models/`. This document explains the shape and the
reasoning; the models carry the constraints.

---

## Collections

22 collections. 19 were named in the brief; three deviations are explained at
the end.

### Identity

**`users`** — `email` (unique, lowercase, validated), `passwordHash`
(`select: false`, so a stray `find()` cannot serialise hashes to a client),
`fullName`, `avatarUrl`, `title`, `emailVerified`, `presence`, `isOnline`,
`lastActiveAt`, `defaultWorkspace`, `disabledAt`.
Indexes: unique `email`; text on `fullName` and `email`; `{ isOnline, lastActiveAt }`.

**`usersettings`** — one per user. Theme, language, timezone, notification
toggles, meeting defaults, and `aiConsent` (`allowTranscription`,
`allowSummaries`, `updatedAt`). The consent flags are checked before any speech
is stored, and the timestamp records when consent was given.

**`refreshtokens`** — `tokenHash` (SHA-256; the raw token is never stored),
`replacedBy` for the rotation chain, `revokedAt`, `userAgent`, `ip`, `expiresAt`.
TTL index on `expiresAt`, so expired sessions are removed by MongoDB with no
cleanup job.

**`verificationtokens`** — email verification and password reset. Hashed,
single-use, TTL-expiring. One live token per purpose per user.

### Workspaces

**`workspaces`** — `name`, `slug` (unique), `owner`, `settings`, `archivedAt`.
Archive rather than delete: messages, meetings and transcripts stay
recoverable.

**`workspacemembers`** — `{ workspace, user }` unique, plus `role`, `invitedBy`,
`joinedAt`.

> **Deviation 1.** The brief embedded membership in the workspace document.
> "Which workspaces am I in?" is the most frequent authorisation query in the
> app, and an embedded array would force a scan of every workspace document on
> each request. A separate collection answers it from the `{ user, joinedAt }`
> index and keeps membership unbounded in size.

**`workspaceinvitations`** — hashed token, invited `email`, `role`, `status`,
`expiresAt`. A partial unique index on `{ workspace, email }` where
`status: "pending"` means re-inviting updates the existing row instead of
erroring.

**`teams`** — `name` unique per workspace, `visibility`, and `members` as an
embedded array. Teams are small by design (a squad, a department), so the
embedded array is the cheaper read. Channels get their own membership
collection because they are not bounded the same way.

**`channels`** — `name` unique per workspace, lowercase and pattern-validated,
`visibility`, optional `team`, `pinnedMessages`, `lastMessageAt`,
`messageCount`.

**`channelmembers`** — `{ channel, user }` unique, `role`, `lastReadAt`,
`lastReadMessage`, `muted`. `lastReadAt` is what makes an unread count a range
query instead of a scan of the messages collection.

### Chat

**`conversations`** — `type` (`direct` | `group`), and for a direct
conversation a `directKey`: the two participant ids sorted and joined by `:`.

> This is the one piece of denormalisation worth calling out. Without it,
> finding or deduplicating a DM means an `$all` array query across every
> conversation in the workspace. With it, a partial unique index on
> `{ workspace, directKey }` makes it one indexed read **and** makes duplicate
> DMs impossible at the database level rather than by convention.

**`conversationmembers`** — `{ conversation, user }` unique, `lastReadAt`,
`muted`, `leftAt`. Leaving is soft, so a departed member's messages stay
attributable.

**`messages`** — exactly one of `channel`, `conversation` or `meeting` is set,
enforced by a `pre("validate")` hook. `body` (≤8000), `parentMessage` for a
one-level thread with `replyCount` and `lastReplyAt` on the parent,
`attachments`, `mentions`, `reactions`, `readBy`, `editedAt`, `deletedAt`,
`deletedBy`, `systemEvent`.
Indexes: `{ channel, createdAt: -1 }`, `{ conversation, createdAt: -1 }`,
`{ meeting, createdAt: 1 }`, `{ parentMessage, createdAt: 1 }`,
`{ mentions, createdAt: -1 }`, text on `body`.

Deletion is soft: the row survives so thread structure and counts stay correct,
while `body` and `attachments` are cleared.

### Meetings

**`meetings`** — `roomName` (unique, the join code), `host`, `coHosts`,
`status`, `scheduledStart`/`scheduledEnd` with the organiser's IANA `timezone`,
`actualStart`/`actualEnd`/`durationSeconds`, `invitees`, an `access` object
(`openToAll`, `waitingRoomEnabled`, `locked`, `allowScreenShare`,
`allowParticipantUnmute`, `requireWorkspaceMembership`), `recording`,
`transcription`, `notes`, `reminderSentAt`.

Storing the timezone alongside an absolute instant is what lets a reminder
render in the organiser's own zone rather than the server's.

**`meetingparticipants`** — `{ meeting, user }` unique, `role`,
`admissionStatus`, `admissionDecidedBy`/`At`, a `sessions` array of
`{ joinedAt, leftAt }`, `totalSecondsInMeeting`, `rsvp`.

> This collection replaces the pre-2.0 in-process `Map`. Host identity and
> waiting-room decisions used to vanish on restart and were wrong on any second
> instance — a host who reconnected stopped being the host. The `sessions` array
> also makes attendance honest for someone who drops and rejoins.

**`meetingtranscripts`** — one per meeting. `segments` with `speaker`,
`speakerLabel`, `text`, `startMs`/`endMs`, `language` and `source` (`live` |
`whisper` | `manual`), plus a flattened `fullText` maintained on write and
capped at 500 KB so the text index has one field to search and a long meeting
cannot exhaust an M0 cluster.

**`meetingsummaries`** — structured fields (`executiveSummary`,
`discussionPoints`, `decisions`, `problems`, `suggestions`, `followUps`) plus
`rawOutput` and `aiModel`. `rawOutput` is never overwritten by an edit, so a
human correction does not erase what the model actually produced.

**`meetingtaskproposals`** — AI-extracted action items awaiting review:
`description`, `suggestedAssignee` (only when the transcript names someone
unambiguously), `suggestedDueDate`, `suggestedPriority`, `sourceExcerpt`,
`status`, `reviewedBy`, `createdTask`.

> **Deviation 2.** The brief listed both `MeetingTasks` and `Tasks`. Rather than
> two near-identical collections, this is the pre-approval staging area and
> `tasks` holds real work. Nothing a model inferred can appear in anyone's task
> list until a person approves it, which the brief also requires. Approval
> creates the `Task` and links back here.

### Work

**`tasks`** — `title`, `status`, `priority`, `assignees`, `team`, `meeting`,
`originProposal`, `source` (`manual` | `ai_meeting` | `ai_chat`), `dueDate`,
`dueReminderSentAt`, `completedAt`/`completedBy`, embedded `comments`, `labels`,
`position` for manual Kanban ordering. A `pre("save")` hook keeps `completedAt`
honest in both directions so callers cannot forget it.

**`notifications`** — `user`, `type`, `title`, `body`, `actor`, `link`,
`entity`, `readAt`. TTL index drops them after 90 days: a notification is
transient and should not grow forever.

**`files`** (model `File`) — Cloudinary metadata only: `providerPublicId`,
`url`, `secureUrl`, `thumbnailUrl`, `mimeType`, `size`, `kind`, plus the scope
it was shared into (`channel` / `conversation` / `meeting` / `message`). Bytes
live in Cloudinary; MongoDB never stores media.

**`auditlogs`** — `action`, `actor`, `targetKind`/`targetId`, `metadata`, `ip`,
`userAgent`. One-year TTL. Credentials and message bodies are never written
here.

> **Deviation 3.** The brief did not list a `RefreshToken` or
> `VerificationToken` collection, but it did require secure refresh-token
> handling and password-reset and email-verification workflows. These are what
> those require: hashed, revocable, TTL-expiring records.

---

## Patterns used throughout

**Hashed secrets, never raw.** Refresh tokens, verification tokens and
invitation tokens are stored as SHA-256 hashes. A database leak hands out no
live sessions and no usable invitations.

**TTL indexes instead of cleanup jobs.** Expired sessions, tokens,
notifications and audit rows are removed by MongoDB. There is no cron to forget
to run.

**Partial unique indexes for real-world uniqueness.** "One pending invitation
per email per workspace" and "one direct conversation per pair" are database
constraints, not application conventions.

**Read marks on membership rows.** `lastReadAt` on `channelmembers` and
`conversationmembers` turns an unread count into a bounded range query.

**Soft delete where history matters.** Workspaces archive; messages and
conversation membership soft-delete; files soft-delete before storage removal
so a failed Cloudinary call cannot leave a reachable orphan.

**Counters maintained on write.** `messageCount`, `replyCount`,
`lastMessageAt`, `lastMessagePreview` and `totalSecondsInMeeting` are updated
at write time, because recomputing them on read is what makes a list view slow.

---

## Index summary

| Collection | Indexes |
|---|---|
| `users` | unique `email`; text `fullName,email`; `{isOnline,lastActiveAt}` |
| `refreshtokens` | unique `tokenHash`; `user`; TTL `expiresAt` |
| `verificationtokens` | `user`; `tokenHash`; TTL `expiresAt` |
| `workspaces` | unique `slug`; `owner`; text `name,description` |
| `workspacemembers` | unique `{workspace,user}`; `{user,joinedAt:-1}` |
| `workspaceinvitations` | `workspace`; `tokenHash`; partial unique `{workspace,email}` where pending |
| `teams` | unique `{workspace,name}`; `members`; text |
| `channels` | unique `{workspace,name}`; `{workspace,lastMessageAt:-1}`; text |
| `channelmembers` | unique `{channel,user}`; `{user,workspace}` |
| `conversations` | partial unique `{workspace,directKey}`; `{workspace,lastMessageAt:-1}` |
| `conversationmembers` | unique `{conversation,user}`; `{user,workspace}` |
| `messages` | `{channel,createdAt:-1}`; `{conversation,createdAt:-1}`; `{meeting,createdAt}`; `{parentMessage,createdAt}`; `{mentions,createdAt:-1}`; text `body` |
| `meetings` | unique `roomName`; `{host,scheduledStart:-1}`; `{invitees,scheduledStart:-1}`; `{workspace,status,scheduledStart:-1}`; text |
| `meetingparticipants` | unique `{meeting,user}`; `{meeting,admissionStatus}`; `{user,createdAt:-1}` |
| `meetingtranscripts` | unique `meeting`; `workspace`; text `fullText` |
| `meetingsummaries` | `meeting`; `workspace`; text |
| `meetingtaskproposals` | `meeting`; `workspace`; `status` |
| `tasks` | `{workspace,status,position}`; `{assignees,status,dueDate}`; `{workspace,dueDate}`; `meeting`; text |
| `notifications` | `{user,createdAt:-1}`; `{user,readAt}`; TTL 90d |
| `files` | `{workspace,createdAt:-1}`; `{channel,createdAt:-1}`; `{conversation,createdAt:-1}`; text `name` |
| `auditlogs` | `{workspace,createdAt:-1}`; `actor`; TTL 1y |

Mongoose creates these on first connection. On a large existing collection,
build them with `background: true` before deploying.

---

## Migration from the JSON store

`backend/data/users.json` was the only pre-2.0 store, and it sat on Render's
ephemeral filesystem — wiped on every deploy, which is why it holds almost
nothing.

```bash
cd backend
npm run migrate:users -- --dry-run   # report
npm run migrate:users               # import
```

bcrypt hashes carry over, so existing passwords keep working. Legacy ids were
UUIDs and not valid ObjectIds, so MongoDB assigns new ones; nothing referenced
the old ids. The script is idempotent — an email that already exists is skipped,
never overwritten. Delete the JSON file afterwards; nothing reads it at runtime.
