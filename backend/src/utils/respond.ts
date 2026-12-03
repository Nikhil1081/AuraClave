import type { Response } from "express";

/** Every success response is `{ data, meta? }` so clients can rely on one shape. */
export function ok<T>(res: Response, data: T, meta?: Record<string, unknown>) {
  return res.status(200).json(meta ? { data, meta } : { data });
}

export function created<T>(res: Response, data: T, meta?: Record<string, unknown>) {
  return res.status(201).json(meta ? { data, meta } : { data });
}

export function noContent(res: Response) {
  return res.status(204).send();
}
