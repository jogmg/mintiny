import { formatUnits } from 'viem';
import {
  normalizeOpenSeaChain,
  type OpenSeaClient,
  type OpenSeaCollectionStatsPayload,
  type OpenSeaListingPayload,
  type OpenSeaPricePayload,
} from './client';

export interface OpenSeaFloorQuote {
  /** Human-readable price amount, e.g. "0.42". */
  amount: string;
  /** Currency symbol, e.g. "ETH". */
  symbol: string;
  /** `verified` when the active listing agrees with OpenSea's reported floor. */
  confidence: 'verified' | 'reported';
}

export interface OpenSeaFloorTarget {
  slug?: string;
  chain: string;
  contract: string;
}

interface ParsedPrice {
  value: bigint;
  decimals: number;
  currency: string;
}

interface ParsedStatsFloor {
  amount: string;
  symbol: string;
}

/**
 * Resolve the lowest active listing floor for an OpenSea collection.
 *
 * The best-listings endpoint provides exact base-unit prices and lets us
 * verify that the listing is ACTIVE and matches the resolved chain/contract.
 * Collection stats are used as a cross-check and as a reported fallback when
 * the listings request is unavailable. No listing or any failed request
 * returns `undefined` so the UI never renders a fictitious `0` floor.
 */
export async function readOpenSeaFloor(
  client: Pick<OpenSeaClient, 'getCollectionStats' | 'getBestListings'>,
  target: OpenSeaFloorTarget,
): Promise<OpenSeaFloorQuote | undefined> {
  if (!target.slug) return undefined;

  const [stats, listings] = await Promise.all([
    client.getCollectionStats(target.slug).catch(() => null),
    client.getBestListings(target.slug, 20).catch(() => null),
  ]);

  const statsFloor = parseStatsFloor(stats);
  const listing = listings ? findBestListing(listings, target) : undefined;

  if (listing) {
    const amount = formatBaseUnits(listing.value, listing.decimals);
    const symbol = resolveSymbol(listing.currency, statsFloor);
    const agrees =
      statsFloor !== undefined &&
      normalizedSymbol(statsFloor.symbol) === normalizedSymbol(symbol) &&
      amountsAgree(statsFloor.amount, amount);
    return { amount, symbol, confidence: agrees ? 'verified' : 'reported' };
  }

  // An explicit empty listing page is a confirmed no-listing collection;
  // ignore potentially stale stats instead of surfacing an old floor.
  if (listings && listings.length === 0) return undefined;

  return statsFloor ? { ...statsFloor, confidence: 'reported' } : undefined;
}

function findBestListing(
  listings: OpenSeaListingPayload[],
  target: OpenSeaFloorTarget,
): ParsedPrice | undefined {
  const expectedChain = normalizeOpenSeaChain(target.chain);
  const expectedContract = target.contract.toLowerCase();

  for (const listing of listings) {
    if (listing.status !== 'ACTIVE') continue;
    if (listing.remaining_quantity !== undefined && listing.remaining_quantity <= 0) continue;

    const listingChain = normalizeOpenSeaChain(listing.chain);
    if (!expectedChain || !listingChain || listingChain !== expectedChain) continue;

    const assetContract = listing.asset?.contract?.trim().toLowerCase();
    if (!assetContract || assetContract !== expectedContract) continue;

    const price =
      parsePrice(listing.price_per_item) ?? parsePrice(listing.price?.current) ?? undefined;
    if (price) return price;
  }

  return undefined;
}

function parsePrice(price: OpenSeaPricePayload | undefined): ParsedPrice | undefined {
  if (!price || typeof price !== 'object') return undefined;

  const valueText = typeof price.value === 'string' ? price.value.trim() : '';
  if (!/^\d+$/.test(valueText)) return undefined;

  const value = BigInt(valueText);
  if (value <= 0n) return undefined;

  const decimals = price.decimals;
  if (
    typeof decimals !== 'number' ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  ) {
    return undefined;
  }

  const currency = typeof price.currency === 'string' ? price.currency.trim() : '';
  if (!currency) return undefined;

  return { value, decimals, currency };
}

function parseStatsFloor(
  payload: OpenSeaCollectionStatsPayload | null,
): ParsedStatsFloor | undefined {
  const rawPrice = payload?.total?.floor_price;
  const rawSymbol = payload?.total?.floor_price_symbol;
  const price = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
  const symbol = typeof rawSymbol === 'string' ? normalizeSymbol(rawSymbol) : '';

  if (!Number.isFinite(price) || price <= 0 || !symbol) return undefined;
  const amount = formatStatAmount(price);
  return amount ? { amount, symbol } : undefined;
}

function formatBaseUnits(value: bigint, decimals: number): string {
  const formatted = formatUnits(value, decimals);
  if (!formatted.includes('.')) return formatted;
  return formatted.replace(/\.?0+$/, '') || '0';
}

function formatStatAmount(value: number): string | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const fixed = value.toFixed(18);
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return trimmed === '0' || trimmed === '' ? undefined : trimmed;
}

function resolveSymbol(currency: string, statsFloor: ParsedStatsFloor | undefined): string {
  if (/^0x[0-9a-fA-F]{40}$/.test(currency)) {
    return statsFloor?.symbol ?? `${currency.slice(0, 6)}…${currency.slice(-4)}`;
  }
  return normalizeSymbol(currency);
}

function normalizeSymbol(value: string): string {
  const trimmed = value.trim();
  return /^[a-z0-9._-]+$/i.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}

function normalizedSymbol(value: string): string {
  return normalizeSymbol(value).toLowerCase();
}

function amountsAgree(left: string, right: string): boolean {
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  const tolerance = Math.max(1e-9, Math.max(Math.abs(a), Math.abs(b)) * 0.01);
  return Math.abs(a - b) <= tolerance;
}
