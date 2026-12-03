import type { Request } from "express";
import type { Types } from "mongoose";
import { AuditLog } from "../models/AuditLog.js";
import { logger } from "../config/logger.js";

export interface AuditEntry {
  action: string;
  workspace?: Types.ObjectId | string;
  actor?: Types.ObjectId | string;
  targetKind?: string;
  targetId?: Types.ObjectId | string;
  metadata?: Record<string, unknown>;
}

/**
 * Writes an audit row. Deliberately fire-and-forget: an audit failure must
 * never turn a successful user action into an error response.
 */
export function recordAudit(entry: AuditEntry, req?: Request): void {
  void AuditLog.create({
    action: entry.action,
    workspace: entry.workspace,
    actor: entry.actor ?? (req?.user ? req.user._id : undefined),
    targetKind: entry.targetKind,
    targetId: entry.targetId,
    metadata: entry.metadata,
    ip: req?.ip,
    userAgent: req?.headers["user-agent"]?.slice(0, 400)
  }).catch((error) => {
    logger.warn("Failed to write audit log", { action: entry.action, error: String(error) });
  });
}
