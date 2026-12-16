import { defineChain, type Chain } from 'viem';

export const CHAINS = {
  ethereum: defineChain({
    id: 1,
    name: 'Ethereum',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://eth-mainnet.public.blastapi.io'] } },
    blockExplorers: { default: { name: 'Etherscan', url: 'https://etherscan.io' } },
  }),
  base: defineChain({
    id: 8453,
    name: 'Base',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://mainnet.base.org'] } },
    blockExplorers: { default: { name: 'Basescan', url: 'https://basescan.org' } },
  }),
  polygon: defineChain({
    id: 137,
    name: 'Polygon',
    nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
    rpcUrls: { default: { http: ['https://polygon-rpc.com'] } },
    blockExplorers: { default: { name: 'Polygonscan', url: 'https://polygonscan.com' } },
  }),
  arbitrum: defineChain({
    id: 42161,
    name: 'Arbitrum One',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://arb1.arbitrum.io/rpc'] } },
    blockExplorers: { default: { name: 'Arbiscan', url: 'https://arbiscan.io' } },
  }),
  optimism: defineChain({
    id: 10,
    name: 'OP Mainnet',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://mainnet.optimism.io'] } },
    blockExplorers: {
      default: { name: 'Optimism Explorer', url: 'https://optimistic.etherscan.io' },
    },
  }),
  zora: defineChain({
    id: 7777777,
    name: 'Zora',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://rpc.zora.energy'] } },
    blockExplorers: { default: { name: 'Zora Explorer', url: 'https://explorer.zora.energy' } },
  }),
  bsc: defineChain({
    id: 56,
    name: 'BNB Smart Chain',
    nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
    rpcUrls: { default: { http: ['https://bsc-dataseed.binance.org'] } },
    blockExplorers: { default: { name: 'BscScan', url: 'https://bscscan.com' } },
  }),
  avalanche: defineChain({
    id: 43114,
    name: 'Avalanche C-Chain',
    nativeCurrency: { name: 'Avalanche', symbol: 'AVAX', decimals: 18 },
    rpcUrls: { default: { http: ['https://api.avax.network/ext/bc/C/rpc'] } },
    blockExplorers: { default: { name: 'Snowtrace', url: 'https://snowtrace.io' } },
  }),
  bera: defineChain({
    id: 80094,
    name: 'Berachain',
    nativeCurrency: { name: 'BERA', symbol: 'BERA', decimals: 18 },
    rpcUrls: { default: { http: ['https://rpc.berachain.com'] } },
    blockExplorers: { default: { name: 'Berascan', url: 'https://berascan.com' } },
  }),
  ink: defineChain({
    id: 57073,
    name: 'Ink',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://rpc-gel.inkonchain.com'] } },
    blockExplorers: { default: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' } },
  }),
  robinhood: defineChain({
    id: 4663,
    name: 'Robinhood Chain',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
    blockExplorers: {
      default: { name: 'Robinhood Chain Blockscout', url: 'https://robinhoodchain.blockscout.com' },
    },
  }),
  arc: defineChain({
    id: 5042,
    name: 'Arc',
    nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
    rpcUrls: {
      default: {
        http: ['https://rpc.mainnet.arc.io'],
        webSocket: ['wss://rpc.mainnet.arc.io'],
      },
    },
    blockExplorers: { default: { name: 'Arc Explorer', url: 'https://explorer.arc.io' } },
  }),
} satisfies Record<string, Chain>;

export type ChainKey = keyof typeof CHAINS;

export type RpcEnvKey =
  | 'RPC_ETHEREUM'
  | 'RPC_BASE'
  | 'RPC_POLYGON'
  | 'RPC_ARBITRUM'
  | 'RPC_OPTIMISM'
  | 'RPC_ZORA'
  | 'RPC_BSC'
  | 'RPC_AVALANCHE'
  | 'RPC_BERA'
  | 'RPC_INK'
  | 'RPC_ROBINHOOD'
  | 'RPC_ARC';

export interface ChainDefinition {
  key: ChainKey;
  chain: Chain;
  rpcEnvKey: RpcEnvKey;
  defaultRpcUrl: string;
  explorerUrl: string;
}

export const CHAIN_REGISTRY: Record<ChainKey, ChainDefinition> = {
  ethereum: {
    key: 'ethereum',
    chain: CHAINS.ethereum,
    rpcEnvKey: 'RPC_ETHEREUM',
    defaultRpcUrl: CHAINS.ethereum.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://etherscan.io',
  },
  base: {
    key: 'base',
    chain: CHAINS.base,
    rpcEnvKey: 'RPC_BASE',
    defaultRpcUrl: CHAINS.base.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://basescan.org',
  },
  polygon: {
    key: 'polygon',
    chain: CHAINS.polygon,
    rpcEnvKey: 'RPC_POLYGON',
    defaultRpcUrl: CHAINS.polygon.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://polygonscan.com',
  },
  arbitrum: {
    key: 'arbitrum',
    chain: CHAINS.arbitrum,
    rpcEnvKey: 'RPC_ARBITRUM',
    defaultRpcUrl: CHAINS.arbitrum.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://arbiscan.io',
  },
  optimism: {
    key: 'optimism',
    chain: CHAINS.optimism,
    rpcEnvKey: 'RPC_OPTIMISM',
    defaultRpcUrl: CHAINS.optimism.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://optimistic.etherscan.io',
  },
  zora: {
    key: 'zora',
    chain: CHAINS.zora,
    rpcEnvKey: 'RPC_ZORA',
    defaultRpcUrl: CHAINS.zora.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://explorer.zora.energy',
  },
  bsc: {
    key: 'bsc',
    chain: CHAINS.bsc,
    rpcEnvKey: 'RPC_BSC',
    defaultRpcUrl: CHAINS.bsc.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://bscscan.com',
  },
  avalanche: {
    key: 'avalanche',
    chain: CHAINS.avalanche,
    rpcEnvKey: 'RPC_AVALANCHE',
    defaultRpcUrl: CHAINS.avalanche.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://snowtrace.io',
  },
  bera: {
    key: 'bera',
    chain: CHAINS.bera,
    rpcEnvKey: 'RPC_BERA',
    defaultRpcUrl: CHAINS.bera.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://berascan.com',
  },
  ink: {
    key: 'ink',
    chain: CHAINS.ink,
    rpcEnvKey: 'RPC_INK',
    defaultRpcUrl: CHAINS.ink.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://explorer.inkonchain.com',
  },
  robinhood: {
    key: 'robinhood',
    chain: CHAINS.robinhood,
    rpcEnvKey: 'RPC_ROBINHOOD',
    defaultRpcUrl: CHAINS.robinhood.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://robinhoodchain.blockscout.com',
  },
  arc: {
    key: 'arc',
    chain: CHAINS.arc,
    rpcEnvKey: 'RPC_ARC',
    defaultRpcUrl: CHAINS.arc.rpcUrls.default.http[0] ?? '',
    explorerUrl: 'https://explorer.arc.io',
  },
};

export const CHAIN_KEYS = Object.keys(CHAIN_REGISTRY) as ChainKey[];

export function isChainKey(value: string): value is ChainKey {
  return value in CHAIN_REGISTRY;
}

export function getChain(key: ChainKey): ChainDefinition {
  return CHAIN_REGISTRY[key];
}

export function listChains(): ChainDefinition[] {
  return CHAIN_KEYS.map((key) => CHAIN_REGISTRY[key]);
}

export function resolveRpcUrl(
  key: ChainKey,
  env: Partial<Record<RpcEnvKey, string | undefined>> = {},
): string {
  const definition = CHAIN_REGISTRY[key];
  const override = env[definition.rpcEnvKey];
  return override && override.length > 0 ? override : definition.defaultRpcUrl;
}

export function explorerTxUrl(key: ChainKey, txHash: string): string {
  return `${CHAIN_REGISTRY[key].explorerUrl}/tx/${txHash}`;
}
