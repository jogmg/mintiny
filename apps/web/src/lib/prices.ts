import { formatUnits } from 'viem';

export type GasPresetKey = 'low' | 'standard' | 'fast' | 'aggressive';

/** Preset names used by the schedule form, mapped to the gas API names. */
export type ScheduleGasPreset = 'calm' | 'standard' | 'fast' | 'aggressive';

export const SCHEDULE_GAS_OPTIONS: {
  value: ScheduleGasPreset;
  api: GasPresetKey;
  label: string;
}[] = [
  { value: 'calm', api: 'low', label: 'Calm' },
  { value: 'standard', api: 'standard', label: 'Standard' },
  { value: 'fast', api: 'fast', label: 'Fast' },
  { value: 'aggressive', api: 'aggressive', label: 'Aggressive' },
];

export interface PriceQuote {
  usd: number;
}

export interface PricesResponse {
  base: 'USD';
  source: 'coingecko';
  /** When the upstream rates were last fetched successfully. */
  updatedAt: string;
  /** True when the live refresh failed and the last good snapshot was served. */
  stale: boolean;
  prices: Record<string, PriceQuote>;
}

export interface GasPresetView {
  preset: GasPresetKey;
  mode: 'eip1559' | 'legacy';
  feePerGasWei: string;
  gwei: number;
  maxFeePerGasWei?: string;
  maxPriorityFeePerGasWei?: string;
  gasPriceWei?: string;
}

export interface ChainGasResponse {
  chain: string;
  symbol: string;
  decimals: number;
  updatedAt: string;
  stale: boolean;
  presets: Record<GasPresetKey, GasPresetView>;
}

const SYMBOL_ALIASES: Record<string, string[]> = {
  WETH: ['ETH'],
  ETH: ['WETH'],
  MATIC: ['POL'],
  POL: ['MATIC'],
};

export function lookupUsdPrice(
  prices: Record<string, PriceQuote> | undefined,
  symbol: string,
): number | undefined {
  if (!prices) return undefined;
  const key = symbol.trim().toUpperCase();
  if (!key) return undefined;
  const direct = prices[key]?.usd;
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) return direct;
  for (const alias of SYMBOL_ALIASES[key] ?? []) {
    const value = prices[alias]?.usd;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

/** True only when the value is a valid raw wei amount above zero. */
export function isPositiveWei(value: string | bigint): boolean {
  try {
    return BigInt(value) > 0n;
  } catch {
    return false;
  }
}

/** True when the string can be interpreted as a raw integer wei amount. */
export function isValidWei(value: string): boolean {
  try {
    BigInt(value);
    return true;
  } catch {
    return false;
  }
}

/** Convert a raw wei value to a token amount suitable for USD math. */
export function tokenAmountFromWei(wei: string | bigint, decimals: number): number | undefined {
  try {
    const amount = Number(formatUnits(BigInt(wei), decimals));
    return Number.isFinite(amount) ? amount : undefined;
  } catch {
    return undefined;
  }
}

export function usdValueFor(
  tokenAmount: number | undefined,
  prices: Record<string, PriceQuote> | undefined,
  symbol: string,
): number | undefined {
  if (tokenAmount === undefined || !Number.isFinite(tokenAmount)) return undefined;
  const rate = lookupUsdPrice(prices, symbol);
  if (rate === undefined) return undefined;
  const value = tokenAmount * rate;
  return Number.isFinite(value) ? value : undefined;
}

export function formatTokenAmount(wei: string | bigint, decimals: number, symbol: string): string {
  try {
    const amount = formatUnits(BigInt(wei), decimals);
    const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
    return `${trimmed || '0'} ${symbol}`;
  } catch {
    return `${wei} wei`;
  }
}

/**
 * Format a USD amount for price hover panels. Small values keep enough
 * significant digits to stay meaningful (gas costs are often fractions of a
 * cent), while normal prices read like a quote.
 */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return '$0.00';
  if (value >= 1) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (value >= 0.01) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  if (value >= 0.0001) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    })}`;
  }
  if (value >= 0.00000001) {
    const fixed = value.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    return `$${fixed}`;
  }
  return '<$0.00000001';
}

export function formatGweiAmount(gwei: number): string {
  if (!Number.isFinite(gwei) || gwei < 0) return '—';
  if (gwei === 0) return '0';
  if (gwei >= 1) {
    return gwei.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  if (gwei >= 0.001) {
    return gwei.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return gwei.toLocaleString('en-US', { maximumFractionDigits: 9 });
}

/**
 * Trim long token amounts for compact display while keeping enough
 * significant digits for small prices. The raw string still feeds USD math.
 */
export function formatCompactAmount(amount: string, symbol: string): string {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return `${amount} ${symbol}`;
  if (value === 0) return `0 ${symbol}`;

  let maxDecimals: number;
  if (value >= 1000) {
    maxDecimals = 2;
  } else if (value >= 1) {
    maxDecimals = 4;
  } else {
    const magnitude = Math.floor(Math.log10(value));
    maxDecimals = Math.min(18, Math.max(4, -magnitude + 3));
  }

  const formatted = value.toLocaleString('en-US', {
    maximumFractionDigits: maxDecimals,
    useGrouping: false,
  });
  return `${formatted} ${symbol}`;
}

export function formatRateAge(updatedAt: string, now: number = Date.now()): string {
  const then = Date.parse(updatedAt);
  if (Number.isNaN(then)) return 'update time unknown';
  const seconds = Math.max(0, Math.floor((now - then) / 1_000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** Sum every present per-wallet gas estimate, returning undefined when unknown. */
export function totalGasWei(wallets: { gasWei?: string }[] | undefined): bigint | undefined {
  if (!wallets || wallets.length === 0) return undefined;
  let total = 0n;
  let seen = false;
  for (const wallet of wallets) {
    if (!wallet.gasWei) continue;
    try {
      total += BigInt(wallet.gasWei);
      seen = true;
    } catch {
      continue;
    }
  }
  return seen ? total : undefined;
}
