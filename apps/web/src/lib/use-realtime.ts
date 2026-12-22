'use client';

import { useEffect, useRef, useState } from 'react';
import { apiUrl, refreshSession } from './api';

export type RealtimeStatus = 'connecting' | 'live' | 'offline';

export interface RealtimeState {
  /** Current socket state, used to show a live/polling indicator. */
  status: RealtimeStatus;
  /** Timestamp (ms) of the last frame received, or null before the first one. */
  lastEventAt: number | null;
}

export interface RealtimeResume {
  /** Job whose persisted events should be replayed after a reconnect. */
  jobId: string;
  /** Last event sequence the client has already applied. */
  lastEventId: () => number;
}

export interface RealtimeOptions {
  resume?: RealtimeResume;
  /**
   * Called when the socket opens again after a previous connection, so pages
   * can refetch anything missed while the connection was down.
   */
  onReconnect?: () => void;
}

const MAX_RETRY_MS = 30_000;

/**
 * Subscribe to the authenticated `/ws` gateway with automatic reconnect.
 *
 * The latest callback and resume target are kept in refs so re-renders do not
 * reconnect. On reconnect the hook sends a `resume` frame with the client's
 * last event sequence; the gateway replays the missed `JobEvent` rows.
 *
 * The returned status lets pages show whether frames are live or whether they
 * are currently relying on the polling fallback.
 */
export function useRealtimeEvents(
  onEvent: (event: Record<string, unknown>) => void,
  options: RealtimeOptions = {},
): RealtimeState {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const resume = useRef(options.resume);
  resume.current = options.resume;
  const reconnectHandler = useRef(options.onReconnect);
  reconnectHandler.current = options.onReconnect;
  const [status, setStatus] = useState<RealtimeStatus>('connecting');
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);

  useEffect(() => {
    const url = apiUrl('/ws').replace(/^http/, 'ws');
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let closed = false;
    let retries = 0;
    let authRetry = false;
    let hasConnected = false;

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
        setStatus('offline');
        schedule();
        return;
      }
      socket = next;
      setStatus('connecting');

      next.onopen = () => {
        if (socket !== next) return;
        retries = 0;
        authRetry = false;
        setStatus('live');
        if (hasConnected) reconnectHandler.current?.();
        hasConnected = true;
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
        if (socket !== next) return;
        setLastEventAt(Date.now());
        try {
          handler.current(JSON.parse(message.data) as Record<string, unknown>);
        } catch {
          // Ignore malformed frames.
        }
      };

      next.onclose = (event) => {
        if (closed || socket !== next) return;
        setStatus('offline');

        // 1008 is a policy rejection, usually an access cookie that expired
        // while the socket was idle. Rotate it once and reconnect; a failed
        // refresh means the session is really gone and the user must sign in.
        if (event.code === 1008) {
          if (authRetry) return;
          authRetry = true;
          void refreshSession().then((ok) => {
            if (closed || !ok) return;
            if (timer !== undefined) {
              window.clearTimeout(timer);
              timer = undefined;
            }
            retries = 0;
            connect();
          });
          return;
        }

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

    // Laptops and phones suspend sockets; reconnect as soon as the page is
    // visible again instead of waiting for the backoff timer.
    function handleVisibility(): void {
      if (closed || document.visibilityState !== 'visible') return;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      retries = 0;
      connect();
    }

    connect();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (timer !== undefined) window.clearTimeout(timer);
      socket?.close();
    };
  }, []);

  return { status, lastEventAt };
}
