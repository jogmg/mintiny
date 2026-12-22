import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createChainClient,
  estimateGasFeePresets,
  GAS_PRESETS,
  nativeCurrencyFor,
  type ChainKey,
  type GasPreset,
  type RpcConfig,
} from '@mintiny/chains';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import type IORedis from 'ioredis';
import { formatGwei } from 'viem';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';

const CACHE_PREFIX = 'gas:v1:';

export interface GasPresetView {
  preset: GasPreset;
  mode: 'eip1559' | 'legacy';
  /** All-in fee per unit of gas at this preset, in wei. */
  feePerGasWei: string;
  /** The same fee per gas expressed in gwei for display. */
  gwei: number;
  maxFeePerGasWei?: string;
  maxPriorityFeePerGasWei?: string;
  gasPriceWei?: string;
}

export interface ChainGasResponse {
  chain: ChainKey;
  symbol: string;
  decimals: number;
  /** When the upstream RPC estimate was last fetched successfully. */
  updatedAt: string;
  /** True when the live read failed and the last good estimate was served. */
  stale: boolean;
  presets: Record<GasPreset, GasPresetView>;
}

interface StoredGas {
  updatedAt: string;
  presets: Record<GasPreset, GasPresetView>;
}

@Injectable()
export class GasService {
  private readonly logger = new Logger('GasService');
  private readonly lastGood = new Map<ChainKey, StoredGas>();
  private readonly inFlight = new Map<ChainKey, Promise<StoredGas>>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async getChainGas(chain: ChainKey): Promise<ChainGasResponse> {
    const cached = await this.readCache(chain);
    if (cached) {
      this.lastGood.set(chain, cached);
      if (this.ageMs(cached.updatedAt) <= this.env.GAS_CACHE_TTL_SEC * 1_000) {
        return this.toResponse(chain, cached, false);
      }
    }

    try {
      const fresh = await this.refresh(chain);
      await this.writeCache(chain, fresh);
      return this.toResponse(chain, fresh, false);
    } catch (cause) {
      const fallback = await this.fallback(chain);
      if (fallback) {
        this.logger.warn(
          { chain, error: cause instanceof Error ? cause.message : String(cause) },
          'Gas estimate refresh failed; serving last good estimate',
        );
        return this.toResponse(chain, fallback, true);
      }
      throw new AppError('DEPENDENCY_UNAVAILABLE', `Gas estimates are unavailable for ${chain}`, {
        cause,
      });
    }
  }

  private refresh(chain: ChainKey): Promise<StoredGas> {
    const pending = this.inFlight.get(chain);
    if (pending) return pending;
    const request = this.fetchChain(chain).finally(() => {
      this.inFlight.delete(chain);
    });
    this.inFlight.set(chain, request);
    return request;
  }

  private async fetchChain(chain: ChainKey): Promise<StoredGas> {
    const client = createChainClient(chain, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 0,
    });
    const estimates = await estimateGasFeePresets(client);
    const presets = {} as Record<GasPreset, GasPresetView>;

    for (const estimate of estimates) {
      presets[estimate.preset] = {
        preset: estimate.preset,
        mode: estimate.mode,
        feePerGasWei: estimate.feePerGas.toString(),
        gwei: Number(formatGwei(estimate.feePerGas)),
        ...(estimate.maxFeePerGas !== undefined
          ? { maxFeePerGasWei: estimate.maxFeePerGas.toString() }
          : {}),
        ...(estimate.maxPriorityFeePerGas !== undefined
          ? { maxPriorityFeePerGasWei: estimate.maxPriorityFeePerGas.toString() }
          : {}),
        ...(estimate.gasPrice !== undefined ? { gasPriceWei: estimate.gasPrice.toString() } : {}),
      };
    }

    for (const preset of GAS_PRESETS) {
      if (!presets[preset]) {
        throw new Error(`Gas estimator did not return the ${preset} preset`);
      }
    }

    const stored: StoredGas = { updatedAt: new Date().toISOString(), presets };
    this.lastGood.set(chain, stored);
    return stored;
  }

  private async fallback(chain: ChainKey): Promise<StoredGas | undefined> {
    const cached = await this.readCache(chain);
    if (cached && this.ageMs(cached.updatedAt) <= this.env.GAS_STALE_TTL_SEC * 1_000) {
      return cached;
    }
    const memory = this.lastGood.get(chain);
    if (memory && this.ageMs(memory.updatedAt) <= this.env.GAS_STALE_TTL_SEC * 1_000) {
      return memory;
    }
    return undefined;
  }

  private toResponse(chain: ChainKey, stored: StoredGas, stale: boolean): ChainGasResponse {
    const currency = nativeCurrencyFor(chain);
    return {
      chain,
      symbol: currency.symbol,
      decimals: currency.decimals,
      updatedAt: stored.updatedAt,
      stale,
      presets: stored.presets,
    };
  }

  private ageMs(iso: string): number {
    const at = Date.parse(iso);
    return Number.isNaN(at) ? Number.POSITIVE_INFINITY : Math.max(0, Date.now() - at);
  }

  private async readCache(chain: ChainKey): Promise<StoredGas | undefined> {
    try {
      const raw = await this.redis.get(`${CACHE_PREFIX}${chain}`);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as StoredGas;
      if (typeof parsed?.updatedAt !== 'string' || typeof parsed?.presets !== 'object') {
        return undefined;
      }
      return parsed;
    } catch {
      return undefined;
    }
  }

  private async writeCache(chain: ChainKey, stored: StoredGas): Promise<void> {
    try {
      await this.redis.set(
        `${CACHE_PREFIX}${chain}`,
        JSON.stringify(stored),
        'EX',
        this.env.GAS_STALE_TTL_SEC,
      );
    } catch {
      // Redis remains an optimization; the in-memory snapshot still serves.
    }
  }
}
