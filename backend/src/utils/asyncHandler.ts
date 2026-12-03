import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Express 4 does not forward rejected promises to the error middleware, so
 * every async handler is wrapped. Without this an awaited throw becomes an
 * unhandled rejection and the request hangs.
 */
export function asyncHandler<T extends Request = Request>(
  handler: (req: T, res: Response, next: NextFunction) => Promise<unknown> | unknown
): RequestHandler {
  return (req, res, next) => {
    void Promise.resolve(handler(req as unknown as T, res, next)).catch(next);
  };
}
