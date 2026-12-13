export const ACTIVE_JOB_STATUSES = [
  'queued',
  'scheduled',
  'warming',
  'waiting',
  'hot',
  'firing',
  'confirming',
] as const;

export type JobStatus =
  | (typeof ACTIVE_JOB_STATUSES)[number]
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface TargetSnapshot {
  name?: string;
  image?: string;
  chain?: string;
  contract?: string;
  slug?: string;
  stageLabel?: string;
}

export interface JobEventView {
  seq: number;
  type: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message?: string;
  data?: unknown;
  createdAt: string;
}

export interface JobView {
  id: string;
  status: JobStatus;
  mode: 'now' | 'at' | 'open';
  runAt?: string;
  watchWindowSec: number;
  quantity: number;
  walletIds: string[];
  dropId: string;
  stageId?: string;
  target?: TargetSnapshot;
  protection: { mode: string; maxPriceWei?: string; maxTotalWei?: string };
  gasPreset: string;
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  events?: JobEventView[];
}

export interface NotificationView {
  id: string;
  channel: string;
  template: string;
  title: string;
  body: string;
  status: string;
  payload?: { jobId?: string; status?: string; message?: string };
  readAt?: string;
  sentAt?: string;
  createdAt: string;
}

export function isActiveJob(status: JobStatus): boolean {
  return (ACTIVE_JOB_STATUSES as readonly string[]).includes(status);
}

export function isTerminalJob(status: JobStatus): boolean {
  return ['succeeded', 'partial', 'failed', 'cancelled', 'expired'].includes(status);
}

export function statusLabel(status: JobStatus): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'scheduled':
      return 'Scheduled';
    case 'warming':
      return 'Warming';
    case 'waiting':
      return 'Waiting';
    case 'hot':
      return 'Hot';
    case 'firing':
      return 'Firing';
    case 'confirming':
      return 'Confirming';
    case 'succeeded':
      return 'Succeeded';
    case 'partial':
      return 'Partial';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
    default:
      return status;
  }
}

export function statusClass(status: JobStatus): string {
  if (status === 'succeeded') return 'text-success';
  if (status === 'partial' || status === 'warming' || status === 'waiting' || status === 'hot') {
    return 'text-warning';
  }
  if (status === 'failed' || status === 'expired') return 'text-danger';
  if (status === 'cancelled') return 'text-muted';
  return 'text-brand';
}

export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

export function formatWhen(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function targetLabel(target?: TargetSnapshot): string {
  if (!target) return 'Scheduled mint';
  return target.name ?? target.contract ?? 'Scheduled mint';
}
