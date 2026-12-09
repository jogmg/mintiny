'use client';

import { useEffect, useRef } from 'react';
import { apiUrl } from './api';

/**
 * Subscribe to the authenticated `/ws` gateway and invoke `onEvent` for every
 * frame. The latest callback is kept in a ref so re-renders do not reconnect.
 */
export function useRealtimeEvents(onEvent: (event: Record<string, unknown>) => void): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    const url = apiUrl('/ws').replace(/^http/, 'ws');
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      return;
    }

    socket.onmessage = (message) => {
      try {
        handler.current(JSON.parse(message.data) as Record<string, unknown>);
      } catch {
        // Ignore malformed frames; polling still keeps the page current.
      }
    };

    return () => socket.close();
  }, []);
}
