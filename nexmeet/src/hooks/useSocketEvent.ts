import { useEffect, useRef } from "react";
import { subscribe } from "../lib/socket.js";

/**
 * Subscribes to a socket event for the life of a component.
 *
 * The handler is held in a ref so a new closure on every render does not
 * resubscribe — which would otherwise detach and reattach the listener
 * constantly and drop events in between.
 *
 * Subscription goes through the socket module rather than through a socket
 * instance. Reading the instance here meant a component that mounted before
 * the connection existed found `null`, returned early, and — since the effect
 * only depends on the event name — never tried again, so that component
 * silently received nothing for as long as it stayed mounted.
 */
export function useSocketEvent<T = unknown>(event: string, handler: (payload: T) => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => subscribe<T>(event, (payload) => handlerRef.current(payload)), [event]);
}
