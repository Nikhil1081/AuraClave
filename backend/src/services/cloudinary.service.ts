import { v2 as cloudinary } from "cloudinary";
import crypto from "crypto";
import { env } from "../config/env.js";
import { ApiError } from "../utils/apiError.js";

const UNAVAILABLE =
  "File storage is not configured on this server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.";

let configured = false;

function ensure() {
  if (!env.cloudinary.configured) throw ApiError.unavailable(UNAVAILABLE);
  if (!configured) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true
    });
    configured = true;
  }
  return cloudinary;
}

export function isStorageConfigured(): boolean {
  return env.cloudinary.configured;
}

const ALLOWED_MIME = new Set([
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/avif",
  "video/mp4", "video/webm", "video/quicktime",
  "audio/mpeg", "audio/wav", "audio/webm", "audio/ogg", "audio/mp4",
  "application/pdf", "text/plain", "text/csv", "text/markdown",
  "application/json",
  "application/zip",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation"
]);

export function classifyKind(mimeType: string): "image" | "video" | "audio" | "document" | "other" {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  if (
    mimeType === "application/pdf" ||
    mimeType.startsWith("text/") ||
    mimeType.includes("word") ||
    mimeType.includes("excel") ||
    mimeType.includes("spreadsheet") ||
    mimeType.includes("presentation")
  ) {
    return "document";
  }
  return "other";
}

/** Rejects by declared type and size before a single byte is forwarded. */
export function assertUploadAllowed(mimeType: string, size: number) {
  if (!ALLOWED_MIME.has(mimeType)) {
    throw ApiError.badRequest(`Files of type ${mimeType || "unknown"} are not allowed.`);
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw ApiError.badRequest("The file appears to be empty.");
  }
  if (size > env.limits.maxUploadBytes) {
    const mb = Math.round(env.limits.maxUploadBytes / (1024 * 1024));
    throw ApiError.badRequest(`Files must be ${mb}MB or smaller.`);
  }
}

/** Strips directory traversal and control characters from a client filename. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f<>:"|?*]/g, "_").slice(0, 300) || "file";
}

export interface UploadResult {
  publicId: string;
  url: string;
  secureUrl: string;
  bytes: number;
  format?: string;
  thumbnailUrl?: string;
}

export async function uploadBuffer(options: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  folder: string;
}): Promise<UploadResult> {
  const client = ensure();
  const kind = classifyKind(options.mimeType);
  const resourceType = kind === "image" ? "image" : kind === "video" || kind === "audio" ? "video" : "raw";
  const dataUri = `data:${options.mimeType};base64,${options.buffer.toString("base64")}`;

  const result = await client.uploader.upload(dataUri, {
    folder: options.folder,
    resource_type: resourceType,
    // Random id keeps one user's upload from overwriting another's same-named file.
    public_id: `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`,
    use_filename: false,
    unique_filename: true,
    overwrite: false
  });

  return {
    publicId: result.public_id,
    url: result.url,
    secureUrl: result.secure_url,
    bytes: result.bytes,
    format: result.format,
    thumbnailUrl:
      kind === "image"
        ? client.url(result.public_id, { width: 320, height: 320, crop: "fill", secure: true, format: "webp" })
        : undefined
  };
}

export async function destroy(publicId: string, kind: string): Promise<void> {
  const client = ensure();
  const resourceType = kind === "image" ? "image" : kind === "video" || kind === "audio" ? "video" : "raw";
  await client.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
}

/**
 * Credentials for a browser-direct (signed) upload, so large files never pass
 * through this server. The secret is used to sign and is never returned.
 */
export function signedUploadParams(folder: string): {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  folder: string;
  signature: string;
} {
  ensure();
  const timestamp = Math.round(Date.now() / 1000);
  const signature = cloudinary.utils.api_sign_request(
    { folder, timestamp },
    env.cloudinary.apiSecret as string
  );
  return {
    cloudName: env.cloudinary.cloudName as string,
    apiKey: env.cloudinary.apiKey as string,
    timestamp,
    folder,
    signature
  };
}
