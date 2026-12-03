import * as Sentry from '@sentry/node';
import type { Env } from '@mintiny/config';

let initialized = false;

export function initSentry(env: Env): void {
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.NODE_ENV === 'production' ? 0.1 : 1,
  });
  initialized = true;
}

export function captureException(error: unknown): void {
  if (initialized) Sentry.captureException(error);
}
