import type { Request } from "express";

/**
 * The validate middleware replaces req.query/body/params with the zod-parsed
 * result, so the runtime shape is the schema's output rather than Express's
 * ParsedQs. These helpers say that once, instead of a double cast at each use.
 * Only call them on a route that ran validate() for that part of the request.
 */
export function parsedQuery<T>(req: Request): T {
  return req.query as unknown as T;
}

export function parsedBody<T>(req: Request): T {
  return req.body as T;
}
