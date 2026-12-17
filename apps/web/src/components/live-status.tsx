'use client';

import type { RealtimeStatus } from '@/lib/use-realtime';

const STATUS: Record<
  RealtimeStatus,
  { label: string; dotClass: string; badgeClass: string; title: string }
> = {
  live: {
    label: 'Live',
    dotClass: 'bg-[var(--surface)]',
    badgeClass: 'badge-live',
    title: 'Updates stream over the authenticated WebSocket',
  },
  connecting: {
    label: 'Connecting…',
    dotClass: 'bg-[var(--warning)]',
    badgeClass: 'badge-warning',
    title: 'Opening the live update socket',
  },
  offline: {
    label: 'Polling',
    dotClass: 'bg-[var(--text-muted)]',
    badgeClass: 'badge-muted',
    title: 'Live updates are offline; the page refreshes on a timer',
  },
};

/**
 * Small connection indicator for pages that receive live job frames. When the
 * socket is offline the page still polls, so this is informational rather than
 * an error state.
 */
export function LiveStatusBadge({ status }: { status: RealtimeStatus }) {
  const state = STATUS[status];
  return (
    <span className={`badge ${state.badgeClass}`} title={state.title}>
      <span className={`badge-dot ${state.dotClass}`} aria-hidden="true" />
      {state.label}
    </span>
  );
}
