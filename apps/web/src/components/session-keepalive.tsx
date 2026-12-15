'use client';

import { useEffect } from 'react';
import { refreshSessionIfStale } from '@/lib/api';

/** Access tokens live 15 minutes; refresh well before they expire while in use. */
const REFRESH_INTERVAL_MS = 10 * 60_000;

/**
 * Keeps the HttpOnly access cookie fresh while the tab is in use, so API calls,
 * the WebSocket gateway, and polling never run into an expired session. The
 * 30-day refresh cookie itself is rotated by `POST /v1/auth/refresh`.
 */
export function SessionKeepalive() {
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshSessionIfStale(REFRESH_INTERVAL_MS);
    };

    const timer = window.setInterval(refreshWhenVisible, REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refreshWhenVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  return null;
}
