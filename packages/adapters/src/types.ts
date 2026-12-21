import type { ErrorCode, ParsedPlatform } from '@mintiny/core';

export type Platform = 'opensea' | 'seadrop' | 'scatter' | 'manifold' | 'zora' | 'generic';

export type AdapterCapability = 'verified' | 'best-effort' | 'experimental';

export type StageType = 'public' | 'allowlist' | 'signed' | 'gtd' | 'token-gated' | 'unknown';

export type StageStatus = 'upcoming' | 'live' | 'ended' | 'unknown';

export interface Socials {
  website?: string;
  twitter?: string;
  discord?: string;
  telegram?: string;
}

export interface StageCurrency {
  symbol: string;
  address?: string;
  decimals: number;
}

/**
 * What the parser knows about a user input before any network call.
 * `platform` is a hint, not a promise: adapters still probe.
 */
export interface TargetHint {
  input: string;
  platform?: Platform | ParsedPlatform;
  chain?: string;
  contract?: `0x${string}`;
  tokenId?: string;
  slug?: string;
  claimId?: string;
}

export interface CollectionMetadata {
  chain: string;
  contract: `0x${string}`;
  platform: Platform;
  slug?: string;
  name: string;
  description?: string;
  image?: string;
  banner?: string;
  verified: boolean;
  maxSupply?: string;
  totalSupply?: string;
  socials: Socials;
  deployer?: string;
  capability: AdapterCapability;
  raw?: unknown;
}

export type ResolvedCollection = CollectionMetadata;

export interface NormalizedStage {
  index: number;
  type: StageType;
  label: string;
  startTime?: Date;
  endTime?: Date;
  priceWei: string;
  currency: StageCurrency;
  maxPerWallet?: number;
  supply?: string;
  allowlistCount?: number;
  raw?: unknown;
}

export interface NormalizedDrop {
  platform: Platform;
  platformRef?: string;
  stages: NormalizedStage[];
  capability: AdapterCapability;
  raw?: unknown;
}

export interface CacheStore {
  get<T = unknown>(key: string): Promise<T | undefined> | T | undefined;
  set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void> | void;
  del?(key: string): Promise<void> | void;
}

export interface AdapterLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;
}

export interface ContractRead {
  address: `0x${string}`;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
}

export interface ChainReader {
  readContract(call: ContractRead): Promise<unknown>;
  call(input: { to: `0x${string}`; data: `0x${string}` }): Promise<{ data?: `0x${string}` }>;
  getCode(address: `0x${string}`): Promise<`0x${string}` | undefined>;
  getBlockTimestamp(): Promise<number>;
}

export interface AdapterContext {
  getReader(chain: string): ChainReader;
  fetch: typeof fetch;
  now(): Date;
  opensea?: {
    apiKey?: string;
    apiUrl: string;
  };
  scatter?: {
    apiUrl: string;
  };
  cache?: CacheStore;
  logger?: AdapterLogger;
  features?: {
    opensea?: boolean;
    scatter?: boolean;
  };
}

export interface MintAdapter {
  readonly platform: Platform;
  readonly capability: AdapterCapability;

  /** Cheap detection. Must not throw for non-matches. */
  supports(hint: TargetHint): boolean;

  /**
   * Turn a hint into a concrete chain + contract + collection metadata.
   * Return `null` when the hint is not this adapter's target.
   */
  resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null>;

  /** Metadata + stages for an already-resolved collection. */
  fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop>;

  /** Optional: build a transaction for an adapter-supported stage. */
  buildMint?(args: MintBuildArgs): Promise<PreparedMint>;

  /** Optional: translate an adapter-specific revert or exception. */
  explainError?(error: unknown): MintExplanation;
}

export interface ResolveOutcome {
  collection: ResolvedCollection;
  drop: NormalizedDrop;
  adapter: MintAdapter;
}

export interface MintExplanation {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface PreparedMint {
  chainId: number;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  gasLimit?: bigint;
  approval?: { token: `0x${string}`; spender: `0x${string}`; amount: bigint };
  description: string;
}

export interface PlatformSession {
  platform: Platform;
  accessToken?: string;
  cookie?: string;
  raw?: unknown;
}

export interface MintBuildArgs {
  collection: ResolvedCollection;
  drop: NormalizedDrop;
  stage: NormalizedStage;
  wallet: `0x${string}`;
  quantity: number;
  ctx: AdapterContext;
  session?: PlatformSession;
}

export class MintPreflightError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'MintPreflightError';
  }
}
