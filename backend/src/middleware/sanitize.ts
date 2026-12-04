import type { NextFunction, Request, Response } from "express";

const FORBIDDEN_PREFIX = /^\$/;
const DOTTED = /\./;

/**
 * Strips keys starting with `$` or containing `.` so a body like
 * `{ email: { $ne: null } }` cannot turn an equality filter into an operator.
 * Written in-place rather than reassigning req.query, which is a getter in
 * Express 5.
 */
function clean(value: unknown, depth = 0): void {
  if (depth > 8 || value === null || typeof value !== "object") return;

  if (Array.isArray(value)) {
    for (const item of value) clean(item, depth + 1);
    return;
  }

  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_PREFIX.test(key) || DOTTED.test(key)) {
      delete (value as Record<string, unknown>)[key];
      continue;
    }
    clean((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function sanitizeRequest(req: Request, _res: Response, next: NextFunction) {
  clean(req.body);
  clean(req.params);
  clean(req.query);
  next();
}
