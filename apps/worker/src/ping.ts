import { loadEnv } from '@mintiny/config';
import { QUEUES, createQueue, createRedis } from '@mintiny/events';

async function main(): Promise<void> {
  const env = loadEnv();
  const queue = createQueue(QUEUES.system, createRedis(env.REDIS_URL));

  const job = await queue.add(
    'bootstrap.ping',
    { at: new Date().toISOString(), source: 'worker:ping' },
    { removeOnComplete: 100 },
  );

  console.log(`Queued system job ${job.id}. Watch the worker log for "system ping round-tripped".`);
  await queue.close();
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('[worker:ping] failed', error);
  process.exit(1);
});
