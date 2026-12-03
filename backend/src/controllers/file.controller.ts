import type { Request, Response } from "express";
import { Types } from "mongoose";
import { FileAsset } from "../models/FileAsset.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import {
  assertUploadAllowed,
  classifyKind,
  destroy,
  isStorageConfigured,
  safeFileName,
  signedUploadParams,
  uploadBuffer
} from "../services/cloudinary.service.js";
import { canAccessChannel, canAccessConversation, canAccessMeeting } from "../services/access.service.js";
import { recordAudit } from "../services/audit.service.js";
import { roleAtLeast } from "../types/roles.js";
import { env } from "../config/env.js";
import { parsedQuery } from "../utils/validated.js";

export async function status(_req: Request, res: Response) {
  return ok(res, {
    configured: isStorageConfigured(),
    maxUploadBytes: env.limits.maxUploadBytes,
    message: isStorageConfigured()
      ? "File uploads are available."
      : "File uploads are turned off because the Cloudinary environment variables are not set."
  });
}

/** A file must be scoped to something the uploader can already post into. */
async function resolveScope(
  req: Request,
  workspaceId: Types.ObjectId,
  scope: { channelId?: string; conversationId?: string; meetingId?: string }
) {
  const user = currentUser(req);

  if (scope.channelId) {
    const { channel } = await canAccessChannel(scope.channelId, user._id);
    if (String(channel.workspace) !== String(workspaceId)) {
      throw ApiError.badRequest("That channel is in a different workspace.");
    }
    return { channel: channel._id };
  }
  if (scope.conversationId) {
    const { conversation } = await canAccessConversation(scope.conversationId, user._id);
    if (String(conversation.workspace) !== String(workspaceId)) {
      throw ApiError.badRequest("That conversation is in a different workspace.");
    }
    return { conversation: conversation._id };
  }
  if (scope.meetingId) {
    const { meeting } = await canAccessMeeting(scope.meetingId, user._id);
    return { meeting: meeting._id };
  }
  return {};
}

export async function upload(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    fileBase64: string;
    filename: string;
    mimeType: string;
    channelId?: string;
    conversationId?: string;
    meetingId?: string;
  };

  const buffer = Buffer.from(body.fileBase64, "base64");
  // Validate against the real decoded size, not a client-declared one.
  assertUploadAllowed(body.mimeType, buffer.length);

  const scope = await resolveScope(req, workspace._id, body);
  const name = safeFileName(body.filename);

  const result = await uploadBuffer({
    buffer,
    filename: name,
    mimeType: body.mimeType,
    folder: `auraclave/${String(workspace._id)}`
  });

  const file = await FileAsset.create({
    workspace: workspace._id,
    uploadedBy: user._id,
    name,
    mimeType: body.mimeType,
    size: buffer.length,
    kind: classifyKind(body.mimeType),
    providerPublicId: result.publicId,
    url: result.url,
    secureUrl: result.secureUrl,
    thumbnailUrl: result.thumbnailUrl,
    ...scope
  });

  recordAudit({ action: "file.uploaded", workspace: workspace._id, actor: user._id, targetKind: "File", targetId: file._id }, req);

  return created(res, {
    id: String(file._id),
    name: file.name,
    url: file.secureUrl,
    thumbnailUrl: file.thumbnailUrl ?? null,
    mimeType: file.mimeType,
    size: file.size,
    kind: file.kind,
    createdAt: file.createdAt
  });
}

/**
 * Credentials for a browser-direct upload. Large files then go straight to
 * Cloudinary instead of through this server's request body.
 */
export async function signUpload(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const params = signedUploadParams(`auraclave/${String(workspace._id)}`);
  return ok(res, { ...params, maxUploadBytes: env.limits.maxUploadBytes });
}

/** Registers a file that the browser uploaded directly. */
export async function register(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    publicId: string;
    url: string;
    secureUrl: string;
    filename: string;
    mimeType: string;
    size: number;
    channelId?: string;
    conversationId?: string;
    meetingId?: string;
  };

  assertUploadAllowed(body.mimeType, body.size);
  const scope = await resolveScope(req, workspace._id, body);

  const file = await FileAsset.create({
    workspace: workspace._id,
    uploadedBy: user._id,
    name: safeFileName(body.filename),
    mimeType: body.mimeType,
    size: body.size,
    kind: classifyKind(body.mimeType),
    providerPublicId: body.publicId,
    url: body.url,
    secureUrl: body.secureUrl,
    ...scope
  });

  return created(res, { id: String(file._id), name: file.name, url: file.secureUrl, kind: file.kind });
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const page = parsePagination(req.query as Record<string, unknown>, 30);
  const query = parsedQuery<{ channelId?: string; conversationId?: string; kind?: string; q?: string }>(req);

  const conditions: Record<string, unknown>[] = [
    { workspace: workspace._id },
    { deletedAt: { $exists: false } }
  ];

  if (query.channelId) {
    const { channel } = await canAccessChannel(query.channelId, user._id);
    conditions.push({ channel: channel._id });
  } else if (query.conversationId) {
    const { conversation } = await canAccessConversation(query.conversationId, user._id);
    conditions.push({ conversation: conversation._id });
  } else {
    // Without an explicit scope, show only files the caller can reach: their
    // own uploads, and files shared into channels they belong to.
    const { ChannelMember } = await import("../models/ChannelMember.js");
    const { ConversationMember } = await import("../models/ConversationMember.js");
    const [channels, conversations] = await Promise.all([
      ChannelMember.find({ workspace: workspace._id, user: user._id }).select("channel").lean(),
      ConversationMember.find({ workspace: workspace._id, user: user._id, leftAt: { $exists: false } })
        .select("conversation")
        .lean()
    ]);

    conditions.push({
      $or: [
        { uploadedBy: user._id },
        { channel: { $in: channels.map((row) => row.channel) } },
        { conversation: { $in: conversations.map((row) => row.conversation) } }
      ]
    });
  }

  if (query.kind) conditions.push({ kind: query.kind });
  if (query.q) conditions.push({ $text: { $search: query.q } });

  const filter = { $and: conditions };

  const [rows, total] = await Promise.all([
    FileAsset.find(filter)
      .sort({ createdAt: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ uploadedBy: { _id: Types.ObjectId; fullName: string; avatarUrl?: string } }>(
        "uploadedBy",
        "fullName avatarUrl"
      )
      .lean(),
    FileAsset.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((file) => ({
      id: String(file._id),
      name: file.name,
      url: file.secureUrl,
      thumbnailUrl: file.thumbnailUrl ?? null,
      mimeType: file.mimeType,
      size: file.size,
      kind: file.kind,
      channelId: file.channel ? String(file.channel) : null,
      conversationId: file.conversation ? String(file.conversation) : null,
      meetingId: file.meeting ? String(file.meeting) : null,
      uploadedBy: file.uploadedBy
        ? {
            id: String(file.uploadedBy._id),
            fullName: file.uploadedBy.fullName,
            avatarUrl: file.uploadedBy.avatarUrl ?? ""
          }
        : null,
      createdAt: file.createdAt
    })),
    pageMeta(total, page)
  );
}

export async function getOne(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);

  const file = await FileAsset.findOne({
    _id: String(req.params.fileId),
    workspace: workspace._id,
    deletedAt: { $exists: false }
  });
  if (!file) throw ApiError.notFound("File not found.");

  // Re-check the scope the file was shared into, not just workspace membership.
  if (file.channel) await canAccessChannel(String(file.channel), user._id);
  else if (file.conversation) await canAccessConversation(String(file.conversation), user._id);
  else if (file.meeting) await canAccessMeeting(String(file.meeting), user._id);

  return ok(res, {
    id: String(file._id),
    name: file.name,
    url: file.secureUrl,
    thumbnailUrl: file.thumbnailUrl ?? null,
    mimeType: file.mimeType,
    size: file.size,
    kind: file.kind,
    uploadedBy: String(file.uploadedBy),
    createdAt: file.createdAt
  });
}

export async function remove(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace, role } = currentWorkspace(req);

  const file = await FileAsset.findOne({ _id: String(req.params.fileId), workspace: workspace._id });
  if (!file) throw ApiError.notFound("File not found.");

  if (String(file.uploadedBy) !== String(user._id) && !roleAtLeast(role, "admin")) {
    throw ApiError.forbidden("Only the uploader or a workspace admin can delete this file.");
  }

  // Soft-delete first: if the storage call fails the record is still hidden,
  // and a retry can finish the job.
  file.deletedAt = new Date();
  await file.save();

  try {
    await destroy(file.providerPublicId, file.kind);
  } catch {
    // Left for a retry; the file is no longer reachable through the API.
  }

  recordAudit({ action: "file.deleted", workspace: workspace._id, actor: user._id, targetKind: "File", targetId: file._id }, req);
  return ok(res, { deleted: true });
}
