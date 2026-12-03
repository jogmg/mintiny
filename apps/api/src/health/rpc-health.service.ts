import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { checkChains, createAllClients, type ChainHealth } from '@mintiny/chains';
import { ENV } from '../config/env';

interface HealthCache {
  at: number;
  chains: ChainHealth[];
}

const CACHE_TTL_MS = 15_000;

@Injectable()
export class RpcHealthService {
  private cache?: HealthCache;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async getChains(force = false): Promise<ChainHealth[]> {
    if (!force && this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) {
      return this.cache.chains;
    }

    const rpcEnv = this.env as unknown as Record<string, string | undefined>;
    const clients = createAllClients(rpcEnv, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 0,
    });
    const chains = await checkChains(clients, rpcEnv, this.env.RPC_HEALTH_TIMEOUT_MS);
    this.cache = { at: Date.now(), chains };
    return chains;
  }
}
