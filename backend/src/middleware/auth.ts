import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/apiError.js";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: "access";
}

export function signAccessToken(userId: string, email: string): string {
  const payload: AccessTokenPayload = { sub: userId, email, type: "access" };
  return jwt.sign(payload, env.jwt.accessSecret, { expiresIn: env.jwt.accessTtl } as jwt.SignOptions);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const payload = jwt.verify(token, env.jwt.accessSecret) as AccessTokenPayload;
  if (payload.type !== "access") throw new Error("Wrong token type.");
  return payload;
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  return null;
}

/**
 * Loads the user from MongoDB on every request rather than trusting the token
 * body, so a disabled account or a changed name takes effect immediately.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = extractToken(req);
    if (!token) throw ApiError.unauthorized("Please sign in to continue.");

    let payload: AccessTokenPayload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw ApiError.unauthorized("Your session has expired. Please sign in again.");
    }

    const user = await User.findById(payload.sub);
    if (!user) throw ApiError.unauthorized("Your account could not be found.");
    if (user.disabledAt) throw ApiError.forbidden("This account has been disabled.");

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

/** Attaches req.user when a token is present, but never rejects. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) return next();
  try {
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub);
    if (user && !user.disabledAt) req.user = user;
  } catch {
    // Ignored on purpose: this route works signed out.
  }
  next();
}

export function currentUser(req: Request) {
  if (!req.user) throw ApiError.unauthorized();
  return req.user;
}
