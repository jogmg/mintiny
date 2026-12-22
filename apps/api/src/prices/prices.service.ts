import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '@mintiny/core';
import type IORedis from 'ioredis';
import { ENV } from '../config/env';
import type { Env } from '@mintiny/config';
import { REDIS } from '../redis/redis.module';

const CACHE_KEY = 'prices:usd:v1';

/**
 * CoinGecko ids mapped to the ticker symbols that appear on stages, floors,
 * and transaction receipts. Aliases (WETH/ETH, MATIC/POL) share one rate so a
 * display only has to look up its own symbol.
 */
const SYMBOL_SOURCES: Record<string, readonly string[]> = {
  ethereum: ['ETH', 'WETH'],
  binancecoin: ['BNB'],
  'avalanche-2': ['AVAX'],
  'polygon-ecosystem-token': ['POL', 'MATIC'],
  'berachain-bera': ['BERA'],
  'usd-coin': ['USDC'],
  tether: ['USDT'],
};

const SOURCE_IDS = Object.keys(SYMBOL_SOURCES);

export interface PriceQuote {
  usd: number;
}

export interface PricesResponse {
  base: 'USD';
  source: 'coingecko';
  /** When the upstream rates were last fetched successfully. */
  updatedAt: string;
  /** True when the live refresh failed and the last good snapshot was served. */
  stale: boolean;
  prices: Record<string, PriceQuote>;
}

interface StoredPrices {
  updatedAt: string;
  prices: Record<string, PriceQuote>;
}

@Injectable()
export class PricesService {
  private readonly logger = new Logger('PricesService');
  private lastGood?: StoredPrices;
  private refreshInFlight?: Promise<StoredPrices>;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async getPrices(): Promise<PricesResponse> {
    const cached = await this.readCache();
    if (cached) {
      this.lastGood = cached;
      if (this.ageMs(cached.updatedAt) <= this.env.PRICE_CACHE_TTL_SEC * 1_000) {
        return this.toResponse(cached, false);
      }
    }

    try {
      const fresh = await this.refresh();
      await this.writeCache(fresh);
      return this.toResponse(fresh, false);
    } catch (cause) {
      const fallback = await this.fallbackPrices();
      if (fallback) {
        this.logger.warn(
          { error: cause instanceof Error ? cause.message : String(cause) },
          'USD price refresh failed; serving last good rates',
        );
        return this.toResponse(fallback, true);
      }
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'USD prices are temporarily unavailable', {
        cause,
      });
    }
  }

  private refresh(): Promise<StoredPrices> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.fetchUpstream().finally(() => {
        this.refreshInFlight = undefined;
      });
    }
    return this.refreshInFlight;
  }

  private async fetchUpstream(): Promise<StoredPrices> {
    const base = this.env.PRICE_API_URL.replace(/\/+$/, '');
    const url = `${base}/simple/price?ids=${encodeURIComponent(SOURCE_IDS.join(','))}&vs_currencies=usd`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.env.PRICE_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Price source answered HTTP ${response.status}`);
      }
      const payload = (await response.json()) as Record<string, { usd?: unknown } | undefined>;
      const prices: Record<string, PriceQuote> = {};

      for (const [id, symbols] of Object.entries(SYMBOL_SOURCES)) {
        const usd = payload?.[id]?.usd;
        if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) continue;
        for (const symbol of symbols) prices[symbol] = { usd };
      }

      if (Object.keys(prices).length === 0) {
        throw new Error('Price source returned no usable USD rates');
      }

      const stored: StoredPrices = { updatedAt: new Date().toISOString(), prices };
      this.lastGood = stored;
      return stored;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fallbackPrices(): Promise<StoredPrices | undefined> {
    const cached = await this.readCache();
    if (cached && this.ageMs(cached.updatedAt) <= this.env.PRICE_STALE_TTL_SEC * 1_000) {
      return cached;
    }
    if (
      this.lastGood &&
      this.ageMs(this.lastGood.updatedAt) <= this.env.PRICE_STALE_TTL_SEC * 1_000
    ) {
      return this.lastGood;
    }
    return undefined;
  }

  private toResponse(stored: StoredPrices, stale: boolean): PricesResponse {
    return {
      base: 'USD',
      source: 'coingecko',
      updatedAt: stored.updatedAt,
      stale,
      prices: stored.prices,
    };
  }

  private ageMs(iso: string): number {
    const at = Date.parse(iso);
    return Number.isNaN(at) ? Number.POSITIVE_INFINITY : Math.max(0, Date.now() - at);
  }

  private async readCache(): Promise<StoredPrices | undefined> {
    try {
      const raw = await this.redis.get(CACHE_KEY);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as StoredPrices;
      if (
        typeof parsed?.updatedAt !== 'string' ||
        typeof parsed?.prices !== 'object' ||
        parsed.prices === null
      ) {
        return undefined;
      }
      return parsed;
    } catch {
      return undefined;
    }
  }

  private async writeCache(stored: StoredPrices): Promise<void> {
    try {
      await this.redis.set(CACHE_KEY, JSON.stringify(stored), 'EX', this.env.PRICE_STALE_TTL_SEC);
    } catch {
      // Redis remains an optimization; the in-memory snapshot still serves.
    }
  }
}
