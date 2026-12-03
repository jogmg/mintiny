import type { Env } from '@mintiny/config';
import type { NodeSDK } from '@opentelemetry/sdk-node';

/** Starts OTLP tracing only when an endpoint is configured. */
export async function startTracing(env: Env): Promise<NodeSDK | undefined> {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return undefined;

  const [{ NodeSDK: Sdk }, { OTLPTraceExporter }] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
  ]);

  const sdk = new Sdk({
    serviceName: 'mintiny-api',
    traceExporter: new OTLPTraceExporter({
      url: `${env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/, '')}/v1/traces`,
    }),
  });

  sdk.start();
  return sdk;
}
