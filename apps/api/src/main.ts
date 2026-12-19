import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { env } from './config/env';
import { initSentry } from './observability/sentry';
import { startTracing } from './observability/tracing';

async function bootstrap(): Promise<void> {
  const tracing = await startTracing(env);
  initSentry(env);

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    // Destroy open HTTP keep-alive and WebSocket connections during close().
    forceCloseConnections: true,
  });
  app.useLogger(app.get(Logger));
  app.use(cookieParser());
  app.useWebSocketAdapter(new WsAdapter(app));

  const server = app.getHttpAdapter().getInstance();
  server.set('trust proxy', env.TRUST_PROXY);

  app.enableCors({
    origin: env.CORS_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
  });

  app.setGlobalPrefix('v1', { exclude: ['health', 'metrics'] });
  app.useGlobalFilters(new AllExceptionsFilter());

  await app.listen(env.API_PORT, '0.0.0.0');

  const logger = app.get(Logger);
  logger.log(`Mintiny API listening on http://0.0.0.0:${env.API_PORT}`, 'Bootstrap');
  logger.log(`Public API base: ${env.API_URL}/v1`, 'Bootstrap');
  logger.log(`Scheduler host mode: ${env.SCHEDULER_HOST_MODE}`, 'Bootstrap');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(`${signal} received; shutting down`, 'Bootstrap');

    const forceExit = setTimeout(() => {
      logger.error('Shutdown timed out; forcing exit', 'Bootstrap');
      server.closeAllConnections?.();
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    try {
      await app.close();
      await tracing?.shutdown();
    } catch (error) {
      logger.error(
        error instanceof Error ? (error.stack ?? error.message) : String(error),
        undefined,
        'Bootstrap',
      );
    } finally {
      clearTimeout(forceExit);
      process.exit(0);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((error: unknown) => {
  console.error('Mintiny API failed to start', error);
  process.exit(1);
});
