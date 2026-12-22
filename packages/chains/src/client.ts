import { createPublicClient, fallback, http, type PublicClient } from 'viem';
import { CHAIN_REGISTRY, resolveRpcUrls, type ChainKey } from './registry';

export type RpcConfig = Partial<Record<string, string | undefined>>;

export function createChainClient(
  key: ChainKey,
  env: RpcConfig = {},
  options: { timeoutMs?: number; retryCount?: number } = {},
): PublicClient {
  const definition = CHAIN_REGISTRY[key];
  const urls = resolveRpcUrls(key, env);
  const timeout = options.timeoutMs ?? 15_000;
  const retryCount = options.retryCount ?? 1;

  const transport =
    urls.length > 1
      ? fallback(
          urls.map((url) => http(url, { timeout })),
          { retryCount, retryDelay: 200 },
        )
      : http(urls[0] ?? definition.defaultRpcUrl, { timeout, retryCount });

  return createPublicClient({
    chain: definition.chain,
    transport,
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
