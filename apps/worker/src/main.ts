import { loadEnv } from '@mintiny/config';
import { connectMongo, disconnectMongo } from '@mintiny/db';
import { QUEUES, createQueue, createRedis, createWorker, type QueueName } from '@mintiny/events';
import pino from 'pino';
import type { Worker } from 'bullmq';
import { SchedulerSweeper } from './scheduler/sweeper';

const env = loadEnv();
const logger = pino({ level: env.LOG_LEVEL, name: 'mintiny-worker' });

// The API owns the `job.schedule` dispatcher (mint execution lives there); the
// worker owns the durable sweeper that re-enqueues missed jobs.
const WORKER_QUEUES: QueueName[] = [
  QUEUES.system,
  QUEUES.maintenance,
  QUEUES.resolve,
  QUEUES.eligibility,
  QUEUES.mintQuote,
  QUEUES.mintExecute,
  QUEUES.notify,
];

async function start(): Promise<void> {
  await connectMongo({
    uri: env.MONGODB_URI,
    dbName: env.MONGODB_DB,
    dnsServers: env.DNS_SERVERS,
  });
  logger.info('connected to MongoDB');

  const sweeper = new SchedulerSweeper(env, logger);
  await sweeper.sweep().catch((error: unknown) => {
    logger.warn({ err: error }, 'initial scheduler sweep failed');
  });

  const workers: Worker[] = WORKER_QUEUES.map((name) =>
    createWorker(
      name,
      async (job) => {
        switch (job.name) {
          case 'bootstrap.ping':
            logger.info({ jobId: job.id, data: job.data }, 'system ping round-tripped');
            return { ok: true, receivedAt: new Date().toISOString() };
          case 'maintenance.tick':
            await sweeper
              .sweep()
              .catch((error: unknown) => logger.warn({ err: error }, 'scheduler sweep failed'));
            return { ok: true };
          default:
            logger.warn({ queue: name, job: job.name }, 'no processor registered');
            return { ok: false, skipped: true };
        }
      },
      createRedis(env.REDIS_URL),
      { concurrency: name === QUEUES.mintExecute ? env.MINT_CONCURRENCY : 5 },
    ),
  );

  for (const worker of workers) {
    worker.on('failed', (job, error) => {
      logger.error({ queue: worker.name, jobId: job?.id, err: error }, 'job failed');
    });
  }

  const maintenanceQueue = createQueue(QUEUES.maintenance, createRedis(env.REDIS_URL));
  await maintenanceQueue.add(
    'maintenance.tick',
    {},
    {
      repeat: { every: 60_000 },
      jobId: 'maintenance.tick',
      removeOnComplete: 100,
      removeOnFail: 100,
    },
  );

  const systemQueue = createQueue(QUEUES.system, createRedis(env.REDIS_URL));
  await systemQueue.add(
    'bootstrap.ping',
    { at: new Date().toISOString() },
    { removeOnComplete: 100 },
  );

  logger.info(
    {
      queues: WORKER_QUEUES,
      schedulerHostMode: env.SCHEDULER_HOST_MODE,
    },
    'worker started',
  );

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'worker shutting down');
    await Promise.all(workers.map((worker) => worker.close()));
    await maintenanceQueue.close();
    await systemQueue.close();
    await sweeper.close();
    await disconnectMongo();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch(async (error: unknown) => {
  logger.error({ err: error }, 'worker failed to start');
  await disconnectMongo().catch(() => undefined);
  process.exit(1);
});
