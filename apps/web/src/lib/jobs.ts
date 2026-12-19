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

export type JobMode = 'now' | 'at' | 'open';

export type WalletFundingStatus = 'ok' | 'short' | 'unknown';

export interface WalletFundingView {
  walletId: string;
  address: string;
  status: WalletFundingStatus;
  /** The payment leg this wallet is expected to send. */
  priceWei: string;
  balanceWei?: string;
  /** Present only when the stage was open enough to estimate gas. */
  gasWei?: string;
  requiredWei?: string;
  message: string;
}

export interface JobFundingView {
  checkedAt: string;
  chain: string;
  symbol: string;
  decimals: number;
  gasKnown: boolean;
  summary: string;
  shortWalletIds: string[];
  wallets: WalletFundingView[];
}

export interface JobView {
  id: string;
  status: JobStatus;
  mode: JobMode;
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
  funding?: JobFundingView;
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
      return 'Getting ready';
    case 'waiting':
      return 'Waiting';
    case 'hot':
      return 'Ready';
    case 'firing':
      return 'Sending';
    case 'confirming':
      return 'Confirming';
    case 'succeeded':
      return 'Succeeded';
    case 'partial':
      return 'Partly done';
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

export function eventTypeLabel(type: string): string {
  switch (type) {
    case 'job.created':
      return 'Scheduled mint created';
    case 'job.prewarmed':
      return 'Prepared mint';
    case 'job.hot':
      return 'Ready to send';
    case 'job.funding':
      return 'Funding check';
    case 'job.note':
      return 'Note';
    default: {
      const prefix = 'job.';
      if (!type.startsWith(prefix)) return type;
      const status = type.slice(prefix.length) as JobStatus;
      return isActiveJob(status) || isTerminalJob(status) ? statusLabel(status) : type;
    }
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

export function fundingStatusLabel(status: WalletFundingStatus): string {
  if (status === 'ok') return 'Funded';
  if (status === 'short') return 'Needs funds';
  return 'Could not check';
}

export function fundingStatusClass(status: WalletFundingStatus): string {
  if (status === 'ok') return 'text-success';
  if (status === 'short') return 'text-danger';
  return 'text-warning';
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

export function modeLabel(mode: JobMode): string {
  switch (mode) {
    case 'now':
      return 'Mint now';
    case 'at':
      return 'At a set time';
    case 'open':
      return 'Watch for opening';
    default:
      return mode;
  }
}

/** Compact relative window used for watch-window selects and summaries. */
export function windowLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 3_600) {
    const minutes = Math.round(seconds / 60);
    return `${minutes} min`;
  }
  const hours = seconds / 3_600;
  return Number.isInteger(hours) ? `${hours} hr` : `${hours.toFixed(1)} hr`;
}

/**
 * The last moment an open-mode job may keep polling. Watch jobs run from the
 * stage open when it is known, and from creation otherwise.
 */
export function jobDeadline(
  job: Pick<JobView, 'mode' | 'runAt' | 'watchWindowSec'>,
): string | undefined {
  if (job.mode !== 'open' || !job.runAt) return undefined;
  const start = new Date(job.runAt).getTime();
  if (Number.isNaN(start)) return undefined;
  const windowSec = job.watchWindowSec > 0 ? job.watchWindowSec : 600;
  return new Date(start + windowSec * 1_000).toISOString();
}

/** Seconds until `runAt`, or undefined when it already passed or is missing. */
export function jobCountdownSeconds(job: Pick<JobView, 'runAt'>): number | undefined {
  if (!job.runAt) return undefined;
  const at = new Date(job.runAt).getTime();
  if (Number.isNaN(at)) return undefined;
  const seconds = Math.floor(at / 1_000);
  return seconds > Math.floor(Date.now() / 1_000) ? seconds : undefined;
}

/**
 * The trimmed shape sent in a live `job.updated` frame. It deliberately omits
 * denormalized display fields; merge it into the loaded job instead of
 * replacing it.
 */
export interface JobRealtimeUpdate {
  id: string;
  status: JobStatus;
  mode: JobMode;
  runAt?: string;
  dropId: string;
  stageId?: string;
  walletIds: string[];
  quantity: number;
  errorCode?: string;
  errorMessage?: string;
}

function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === 'string' && (ACTIVE_JOB_STATUSES as readonly string[]).includes(value);
}

function isTerminalStatus(value: unknown): value is JobStatus {
  return (
    typeof value === 'string' &&
    ['succeeded', 'partial', 'failed', 'cancelled', 'expired'].includes(value)
  );
}

export function parseJobUpdate(value: unknown): JobRealtimeUpdate | null {
  if (typeof value !== 'object' || value === null) return null;
  const source = value as Record<string, unknown>;
  if (typeof source.id !== 'string') return null;
  if (!isJobStatus(source.status) && !isTerminalStatus(source.status)) return null;
  if (source.mode !== 'now' && source.mode !== 'at' && source.mode !== 'open') return null;
  if (typeof source.dropId !== 'string') return null;
  if (!Array.isArray(source.walletIds)) return null;

  return {
    id: source.id,
    status: source.status,
    mode: source.mode,
    ...(typeof source.runAt === 'string' ? { runAt: source.runAt } : {}),
    dropId: source.dropId,
    ...(typeof source.stageId === 'string' ? { stageId: source.stageId } : {}),
    walletIds: source.walletIds.filter((id): id is string => typeof id === 'string'),
    quantity: typeof source.quantity === 'number' ? source.quantity : 1,
    ...(typeof source.errorCode === 'string' ? { errorCode: source.errorCode } : {}),
    ...(typeof source.errorMessage === 'string' ? { errorMessage: source.errorMessage } : {}),
  };
}

/** Merge a live frame into a loaded job without dropping display-only fields. */
export function mergeJobUpdate(current: JobView, update: JobRealtimeUpdate): JobView {
  return {
    ...current,
    id: update.id,
    status: update.status,
    mode: update.mode,
    runAt: update.runAt ?? current.runAt,
    dropId: update.dropId,
    stageId: update.stageId ?? current.stageId,
    walletIds: update.walletIds,
    quantity: update.quantity,
    errorCode: update.errorCode,
    errorMessage: update.errorMessage,
  };
}

export function isJobEvent(value: unknown): value is JobEventView {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { seq?: unknown }).seq === 'number' &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { createdAt?: unknown }).createdAt === 'string'
  );
}

export function maxEventSeq(job?: Pick<JobView, 'events'> | null): number {
  return (job?.events ?? []).reduce((max, event) => Math.max(max, event.seq), 0);
}

/** Merge replayed events into a job, keeping the sequence order stable. */
export function mergeJobEvents(current: JobView, incoming: JobEventView[]): JobView {
  const bySeq = new Map<number, JobEventView>();
  for (const event of current.events ?? []) bySeq.set(event.seq, event);
  for (const event of incoming) bySeq.set(event.seq, event);
  return {
    ...current,
    events: [...bySeq.values()].sort((a, b) => a.seq - b.seq),
  };
}
