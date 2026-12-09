'use client';

import { useEffect, useRef } from 'react';
import { apiUrl } from './api';

export interface RealtimeResume {
  /** Job whose persisted events should be replayed after a reconnect. */
  jobId: string;
  /** Last event sequence the client has already applied. */
  lastEventId: () => number;
}

export interface RealtimeOptions {
  resume?: RealtimeResume;
}

const MAX_RETRY_MS = 30_000;

/**
 * Subscribe to the authenticated `/ws` gateway with automatic reconnect.
 *
 * The latest callback and resume target are kept in refs so re-renders do not
 * reconnect. On reconnect the hook sends a `resume` frame with the client's
 * last event sequence; the gateway replays the missed `JobEvent` rows.
 */
export function useRealtimeEvents(
  onEvent: (event: Record<string, unknown>) => void,
  options: RealtimeOptions = {},
): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const resume = useRef(options.resume);
  resume.current = options.resume;

  useEffect(() => {
    const url = apiUrl('/ws').replace(/^http/, 'ws');
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let closed = false;
    let retries = 0;

    function schedule(): void {
      if (closed) return;
      const delay = Math.min(MAX_RETRY_MS, 1_000 * 2 ** retries);
      retries += 1;
      timer = window.setTimeout(connect, delay);
    }

    function connect(): void {
      if (closed) return;
      let next: WebSocket;
      try {
        next = new WebSocket(url);
      } catch {
        schedule();
        return;
      }
      socket = next;

      next.onopen = () => {
        retries = 0;
        const target = resume.current;
        if (!target) return;
        try {
          next.send(
            JSON.stringify({
              type: 'resume',
              jobId: target.jobId,
              lastEventId: target.lastEventId(),
            }),
          );
        } catch {
          // The polling fallback still keeps the page current.
        }
      };

      next.onmessage = (message) => {
        try {
          handler.current(JSON.parse(message.data) as Record<string, unknown>);
        } catch {
          // Ignore malformed frames.
        }
      };

      next.onclose = (event) => {
        // 1008 is a policy rejection (missing/expired session); do not loop.
        if (closed || event.code === 1008) return;
        schedule();
      };

      next.onerror = () => {
        try {
          next.close();
        } catch {
          // Ignore close errors; onclose handles reconnection.
        }
      };
    }

    connect();

    return () => {
      closed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      socket?.close();
    };
  }, []);
}
