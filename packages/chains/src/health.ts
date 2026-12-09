import type { PublicClient } from 'viem';
import { resolveRpcUrl, type ChainKey, CHAIN_REGISTRY } from './registry';

export interface ChainHealth {
  chain: ChainKey;
  ok: boolean;
  rpcUrl: string;
  blockNumber?: string;
  latencyMs: number;
  error?: string;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`RPC timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function checkChainHealth(
  client: PublicClient,
  key: ChainKey,
  env: Record<string, string | undefined> = {},
  timeoutMs = 1_500,
): Promise<ChainHealth> {
  const started = Date.now();
  try {
    const blockNumber = await withTimeout(client.getBlockNumber(), timeoutMs);
    return {
      chain: key,
      ok: true,
      rpcUrl: resolveRpcUrl(key, env),
      blockNumber: blockNumber.toString(),
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      chain: key,
      ok: false,
      rpcUrl: resolveRpcUrl(key, env),
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'unknown RPC error',
    };
  }
}

export async function checkChains(
  clients: Record<ChainKey, PublicClient>,
  env: Record<string, string | undefined> = {},
  timeoutMs = 1_500,
): Promise<ChainHealth[]> {
  const keys = Object.keys(CHAIN_REGISTRY) as ChainKey[];
  return Promise.all(keys.map((key) => checkChainHealth(clients[key], key, env, timeoutMs)));
}
