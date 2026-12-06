import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { ENV } from '../config/env';

export interface AdapterHealthStatus {
  ok: boolean;
  latencyMs: number;
  error?: string;
  checkedInMs: number;
}

export interface AdapterHealthReport {
  opensea: AdapterHealthStatus;
  scatter: AdapterHealthStatus;
}

@Injectable()
export class AdapterHealthService {
  private cache?: { at: number; report: AdapterHealthReport };

  constructor(@Inject(ENV) private readonly env: Env) {}

  async get(force = false): Promise<AdapterHealthReport> {
    if (!force && this.cache && Date.now() - this.cache.at < 60_000) return this.cache.report;

    const [opensea, scatter] = await Promise.all([
      this.check('opensea', this.env.OPENSEA_API_URL, this.env.FEATURE_OPENSEA_ADAPTER),
      this.check('scatter', this.env.SCATTER_API_URL, this.env.FEATURE_SCATTER_ADAPTER),
    ]);
    const report = { opensea, scatter };
    this.cache = { at: Date.now(), report };
    return report;
  }

  private async check(
    platform: 'opensea' | 'scatter',
    url: string,
    enabled: boolean,
  ): Promise<AdapterHealthStatus> {
    const started = Date.now();
    if (!enabled) {
      return {
        ok: false,
        latencyMs: 0,
        checkedInMs: Date.now() - started,
        error: 'adapter disabled',
      };
    }

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(platform === 'opensea' && this.env.OPENSEA_API_KEY
            ? { 'X-API-KEY': this.env.OPENSEA_API_KEY }
            : {}),
        },
        signal: AbortSignal.timeout(4_000),
      });

      // Root/JSON endpoints commonly return 404 or redirect for a bare health probe.
      // A response proves the dependency is reachable; 429/401/403 indicate degraded authentication/rate limiting.
      const ok = response.status < 500 && ![429, 401, 403].includes(response.status);
      return {
        ok,
        latencyMs: Date.now() - started,
        checkedInMs: Date.now() - started,
        ...(!ok ? { error: `HTTP ${response.status}` } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        checkedInMs: Date.now() - started,
        error: error instanceof Error ? error.message : 'unknown adapter error',
      };
    }
  }
}
