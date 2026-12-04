import { useEffect, useRef } from "react";
import { getSocket } from "../lib/socket.js";

/**
 * Subscribes to a socket event for the life of a component.
 *
 * The handler is held in a ref so a new closure on every render does not
 * resubscribe — which would otherwise detach and reattach the listener
 * constantly and drop events in between.
 */
export function useSocketEvent<T = unknown>(event: string, handler: (payload: T) => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const listener = (payload: T) => handlerRef.current(payload);
    socket.on(event, listener);
    return () => {
      socket.off(event, listener);
    };
  }, [event]);
}
