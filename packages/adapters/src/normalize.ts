import type {
  NormalizedDrop,
  NormalizedStage,
  StageCurrency,
  StageStatus,
  StageType,
} from './types';

const NATIVE_CURRENCIES: Record<string, StageCurrency> = {
  ethereum: { symbol: 'ETH', decimals: 18 },
  base: { symbol: 'ETH', decimals: 18 },
  arbitrum: { symbol: 'ETH', decimals: 18 },
  optimism: { symbol: 'ETH', decimals: 18 },
  zora: { symbol: 'ETH', decimals: 18 },
  ink: { symbol: 'ETH', decimals: 18 },
  bera: { symbol: 'BERA', decimals: 18 },
  bsc: { symbol: 'BNB', decimals: 18 },
  avalanche: { symbol: 'AVAX', decimals: 18 },
  polygon: { symbol: 'POL', decimals: 18 },
  robinhood: { symbol: 'ETH', decimals: 18 },
  arc: { symbol: 'USDC', decimals: 18 },
};

export function nativeCurrency(chain: string): StageCurrency {
  return NATIVE_CURRENCIES[chain] ?? { symbol: 'ETH', decimals: 18 };
}

export function unixToDate(value: number | bigint | string | undefined): Date | undefined {
  if (value === undefined || value === null) return undefined;
  const seconds = typeof value === 'bigint' ? Number(value) : Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return new Date(seconds * 1_000);
}

export function dateToUnix(value: Date | undefined): number | undefined {
  return value ? Math.floor(value.getTime() / 1_000) : undefined;
}

export function stageStatus(stage: NormalizedStage, now: Date = new Date()): StageStatus {
  const start = stage.startTime?.getTime();
  const end = stage.endTime?.getTime();
  const current = now.getTime();

  if (end !== undefined && end <= current) return 'ended';
  if (start !== undefined && start > current) return 'upcoming';
  if (start === undefined && end === undefined) return 'unknown';
  return 'live';
}

export function sortStages(stages: NormalizedStage[]): NormalizedStage[] {
  return [...stages]
    .sort((left, right) => {
      const leftStart = left.startTime?.getTime() ?? Number.POSITIVE_INFINITY;
      const rightStart = right.startTime?.getTime() ?? Number.POSITIVE_INFINITY;
      if (leftStart !== rightStart) return leftStart - rightStart;
      return left.index - right.index;
    })
    .map((stage, index) => ({ ...stage, index }));
}

export function makeStage(
  input: Omit<NormalizedStage, 'priceWei'> & { priceWei?: string | bigint },
): NormalizedStage {
  return {
    ...input,
    priceWei: input.priceWei === undefined ? '0' : input.priceWei.toString(),
  };
}

export function makeDrop(input: {
  platform: NormalizedDrop['platform'];
  platformRef?: string;
  stages: NormalizedStage[];
  capability: NormalizedDrop['capability'];
  raw?: unknown;
}): NormalizedDrop {
  return {
    platform: input.platform,
    ...(input.platformRef ? { platformRef: input.platformRef } : {}),
    stages: sortStages(input.stages),
    capability: input.capability,
    ...(input.raw !== undefined ? { raw: input.raw } : {}),
  };
}

export function stageTypeFromLabel(label: string): StageType {
  const value = label.toLowerCase();
  if (value.includes('gtd') || value.includes('guaranteed')) return 'gtd';
  if (
    value.includes('allow') ||
    value.includes('whitelist') ||
    value.includes('community') ||
    value.includes('members')
  )
    return 'allowlist';
  if (value.includes('signed') || value.includes('server')) return 'signed';
  if (value.includes('token') || value.includes('holder')) return 'token-gated';
  if (value.includes('public')) return 'public';
  return 'unknown';
}
