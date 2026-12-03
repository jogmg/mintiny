import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import type { ChainHealth } from '@mintiny/chains';
import { pingMongo } from '@mintiny/db';
import type IORedis from 'ioredis';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';
import { RpcHealthService } from './rpc-health.service';

export interface DependencyStatus {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

export interface HealthReport {
  status: 'ok' | 'degraded' | 'down';
  httpStatus: number;
  body: {
    status: 'ok' | 'degraded' | 'down';
    service: 'mintiny-api';
    version: string;
    uptimeSec: number;
    checkedInMs: number;
    dependencies: {
      mongo: DependencyStatus;
      redis: DependencyStatus;
      rpc: { ok: boolean; chains: ChainHealth[] };
    };
    scheduler: { hostMode: 'always_on' | 'best_effort'; guaranteed: boolean };
  };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    private readonly rpc: RpcHealthService,
  ) {}

  async check(): Promise<HealthReport> {
    const started = Date.now();
    const [mongo, redis, chains] = await Promise.all([
      pingMongo(),
      this.checkRedis(),
      this.rpc.getChains(),
    ]);

    const dependenciesOk = mongo.ok && redis.ok;
    const rpcOk = chains.every((chain) => chain.ok);
    const status: HealthReport['status'] = !dependenciesOk
      ? 'down'
      : rpcOk
        ? 'ok'
        : 'degraded';

    return {
      status,
      httpStatus: dependenciesOk ? 200 : 503,
      body: {
        status,
        service: 'mintiny-api',
        version: process.env.npm_package_version ?? '0.1.0',
        uptimeSec: Math.round(process.uptime()),
        checkedInMs: Date.now() - started,
        dependencies: {
          mongo,
          redis,
          rpc: { ok: rpcOk, chains },
        },
        scheduler: {
          hostMode: this.env.SCHEDULER_HOST_MODE,
          guaranteed: this.env.SCHEDULER_HOST_MODE === 'always_on',
        },
      },
    };
  }

  private async checkRedis(): Promise<DependencyStatus> {
    const started = Date.now();
    try {
      const pong = await this.redis.ping();
      return { ok: pong === 'PONG', latencyMs: Date.now() - started };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: error instanceof Error ? error.message : 'unknown Redis error',
      };
    }
  }
}
