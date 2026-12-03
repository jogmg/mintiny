import { createPublicClient, http, type PublicClient } from 'viem';
import { CHAIN_REGISTRY, resolveRpcUrl, type ChainKey } from './registry';

export type RpcConfig = Partial<Record<string, string | undefined>>;

export function createChainClient(
  key: ChainKey,
  env: RpcConfig = {},
  options: { timeoutMs?: number; retryCount?: number } = {},
): PublicClient {
  const definition = CHAIN_REGISTRY[key];
  const url = resolveRpcUrl(key, env);
  return createPublicClient({
    chain: definition.chain,
    transport: http(url, {
      timeout: options.timeoutMs ?? 15_000,
      retryCount: options.retryCount ?? 1,
    }),
  });
}

export function createAllClients(
  env: RpcConfig = {},
  options: { timeoutMs?: number; retryCount?: number } = {},
): Record<ChainKey, PublicClient> {
  const entries = (Object.keys(CHAIN_REGISTRY) as ChainKey[]).map((key) => [
    key,
    createChainClient(key, env, options),
  ]);
  return Object.fromEntries(entries) as Record<ChainKey, PublicClient>;
}
