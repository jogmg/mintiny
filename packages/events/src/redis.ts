import IORedis, { type RedisOptions } from 'ioredis';

export function parseRedisUrl(url: string): RedisOptions {
  const parsed = new URL(url);
  const dbPath = parsed.pathname.replace(/^\//, '');
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username || undefined,
    password: parsed.password || undefined,
    db: dbPath ? Number(dbPath) : 0,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
  };
}

export function createRedis(url: string, options: RedisOptions = {}): IORedis {
  return new IORedis({
    ...parseRedisUrl(url),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...options,
  });
}
