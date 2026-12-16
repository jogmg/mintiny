/**
 * Canonical chain keys and their EVM chain IDs. Keep this in sync with
 * `packages/chains/src/registry.ts`; adapters cannot import that package
 * without creating a dependency cycle, so the map lives here instead.
 */
const CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  base: 8453,
  polygon: 137,
  arbitrum: 42161,
  optimism: 10,
  zora: 7777777,
  bsc: 56,
  avalanche: 43114,
  bera: 80094,
  ink: 57073,
  robinhood: 4663,
  arc: 5042,
};

/**
 * Resolve a normalized chain key to its chain ID. Unknown chains are a hard
 * error: silently defaulting would build a valid transaction for the wrong
 * network.
 */
export function chainIdFor(chain: string): number {
  const id = CHAIN_IDS[chain];
  if (id === undefined) {
    throw new Error(`Unsupported chain "${chain}"`);
  }
  return id;
}

export function isKnownChain(chain: string): boolean {
  return CHAIN_IDS[chain] !== undefined;
}
