export const WORKSPACE_ROLES = ["owner", "admin", "member", "guest"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

/** Higher wins. Used by requireWorkspaceRole to compare without long if-chains. */
export const ROLE_RANK: Record<WorkspaceRole, number> = {
  guest: 0,
  member: 1,
  admin: 2,
  owner: 3
};

export function roleAtLeast(actual: WorkspaceRole, minimum: WorkspaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[minimum];
}

export const TASK_STATUSES = ["todo", "in_progress", "in_review", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const MEETING_STATUSES = ["scheduled", "live", "ended", "cancelled"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const ADMISSION_STATUSES = ["waiting", "admitted", "rejected"] as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  "message",
  "mention",
  "meeting_invite",
  "meeting_reminder",
  "workspace_invite",
  "task_assigned",
  "task_due",
  "meeting_summary",
  "channel_announcement"
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
