import { Queue, Worker, type ConnectionOptions, type JobsOptions, type Processor } from 'bullmq';

export const QUEUES = {
  resolve: 'resolve',
  eligibility: 'eligibility',
  mintQuote: 'mint.quote',
  mintExecute: 'mint.execute',
  jobSchedule: 'job.schedule',
  jobWatch: 'job.watch',
  notify: 'notify',
  maintenance: 'maintenance',
  system: 'system',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export function createQueue(name: QueueName, connection: ConnectionOptions): Queue {
  return new Queue(name, { connection });
}

export function createWorker(
  name: QueueName,
  processor: Processor,
  connection: ConnectionOptions,
  options: { concurrency?: number } = {},
): Worker {
  return new Worker(name, processor, {
    connection,
    concurrency: options.concurrency ?? 5,
  });
}

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: 1_000,
  removeOnFail: 5_000,
};
