'use client';

import type { RealtimeStatus } from '@/lib/use-realtime';

const STATUS: Record<RealtimeStatus, { label: string; dot: string; tone: string; title: string }> =
  {
    live: {
      label: 'Live',
      dot: 'bg-success',
      tone: 'text-success',
      title: 'Updates stream over the authenticated WebSocket',
    },
    connecting: {
      label: 'Connecting…',
      dot: 'bg-warning',
      tone: 'text-warning',
      title: 'Opening the live update socket',
    },
    offline: {
      label: 'Polling',
      dot: 'bg-muted',
      tone: 'text-muted',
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
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium ${state.tone}`}
      title={state.title}
    >
      <span className={`h-2 w-2 rounded-full ${state.dot}`} aria-hidden="true" />
      {state.label}
    </span>
  );
}
