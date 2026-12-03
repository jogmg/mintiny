export const JOB_STATUSES = [
  'queued',
  'scheduled',
  'warming',
  'waiting',
  'hot',
  'firing',
  'confirming',
  'succeeded',
  'partial',
  'failed',
  'cancelled',
  'expired',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

const TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['scheduled', 'warming', 'firing', 'cancelled', 'expired', 'failed'],
  scheduled: ['queued', 'warming', 'cancelled', 'expired', 'failed'],
  warming: ['waiting', 'hot', 'firing', 'cancelled', 'expired', 'failed'],
  waiting: ['hot', 'firing', 'cancelled', 'expired', 'failed'],
  hot: ['firing', 'cancelled', 'expired', 'failed'],
  firing: ['confirming', 'succeeded', 'partial', 'failed'],
  confirming: ['succeeded', 'partial', 'failed'],
  succeeded: [],
  partial: [],
  failed: [],
  cancelled: [],
  expired: [],
};

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = [
  'succeeded',
  'partial',
  'failed',
  'cancelled',
  'expired',
];

export function isTerminal(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal job transition: ${from} -> ${to}`);
  }
}

export function nextStatuses(from: JobStatus): readonly JobStatus[] {
  return TRANSITIONS[from];
}
