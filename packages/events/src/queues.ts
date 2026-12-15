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

/**
 * Stable BullMQ ids for the three delayed phases of a scheduled mint.
 *
 * BullMQ rejects custom job ids that contain `:` because the colon is its key
 * separator. The fire entry used `job:<id>` and was silently rejected, so the
 * job reached `hot` and then expired with `HOST_OFFLINE`. Both the API producer
 * and the worker sweeper must build these ids through this helper so the two
 * sides cannot drift.
 */
export function schedulerJobKeys(jobId: string): {
  fire: string;
  prewarm: string;
  hot: string;
} {
  return {
    fire: `job-${jobId}`,
    prewarm: `job-${jobId}-prewarm`,
    hot: `job-${jobId}-hot`,
  };
}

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
