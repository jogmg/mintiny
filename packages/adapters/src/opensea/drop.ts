import { makeDrop, makeStage, nativeCurrency, stageTypeFromLabel } from '../normalize';
import type { NormalizedDrop, NormalizedStage, StageCurrency, StageType } from '../types';
import type { OpenSeaDropPayload } from './client';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/**
 * Map the OS2 stage type onto the normalized stage vocabulary. OpenSea uses
 * `public_sale`, `signed_presale`, and allowlist-style values; unknown values
 * fall back to the label so a new stage type still renders sensibly.
 */
export function stageTypeFromOpenSea(type: string | undefined, label: string): StageType {
  const value = type?.toLowerCase() ?? '';
  if (value.includes('public')) return 'public';
  if (value.includes('gtd') || value.includes('guaranteed')) return 'gtd';
  if (value.includes('allowlist') || value.includes('allow_list')) return 'allowlist';
  if (value.includes('signed') || value.includes('presale') || value.includes('server')) {
    const labelType = stageTypeFromLabel(label);
    if (labelType === 'allowlist' || labelType === 'gtd' || labelType === 'token-gated') {
      return labelType;
    }
    return 'signed';
  }
  if (value.includes('token')) return 'token-gated';
  return stageTypeFromLabel(label);
}

export function openSeaStageCurrency(chain: string, address?: string): StageCurrency {
  if (!address || address.toLowerCase() === ZERO_ADDRESS) {
    return nativeCurrency(chain);
  }
  return { symbol: 'TOKEN', address: address.toLowerCase(), decimals: 18 };
}

/**
 * OpenSea returns prices as smallest-unit integer strings (wei for ETH). Keep
 * that path exact and accept a decimal fallback for API variants that send
 * whole-token values.
 */
export function openSeaPriceWei(value: string | undefined): string {
  if (!value) return '0';
  const text = value.trim();
  if (/^\d+$/.test(text)) return text;

  const [whole = '0', fraction = ''] = text.split('.');
  if (!/^\d+$/.test(whole)) return '0';
  const padded = fraction.padEnd(18, '0').slice(0, 18);
  return `${whole}${padded}`.replace(/^0+(?=\d)/, '');
}

function toNumber(value: string | number | null | undefined): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed) : undefined;
}

/**
 * Convert an OpenSea drop payload into a normalized drop. `makeDrop` sorts the
 * stages by start time, which is required because the API stores them in drop
 * order (the public stage is often first even though it runs last).
 */
export function mapOpenSeaDrop(payload: OpenSeaDropPayload, chain: string): NormalizedDrop {
  const supply = payload.max_supply ?? payload.total_supply;
  const stages: NormalizedStage[] = (payload.stages ?? []).map((stage, index) => {
    const label = stage.label?.trim() || 'Mint';
    const startTime = toDate(stage.start_time);
    const endTime = toDate(stage.end_time);
    const maxPerWallet = toNumber(stage.max_per_wallet);
    const allowlistCount = toNumber(stage.allowlist_wallet_count);
    const stageSupply = stage.max_token_supply_for_stage ?? supply;

    return makeStage({
      index,
      type: stageTypeFromOpenSea(stage.stage_type, label),
      label,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
      priceWei: openSeaPriceWei(stage.price),
      currency: openSeaStageCurrency(chain, stage.price_currency_address),
      ...(maxPerWallet !== undefined ? { maxPerWallet } : {}),
      ...(stageSupply !== undefined && stageSupply !== null ? { supply: String(stageSupply) } : {}),
      ...(allowlistCount !== undefined ? { allowlistCount } : {}),
      raw: stage,
    });
  });

  return makeDrop({
    platform: 'opensea',
    ...(payload.collection_slug ? { platformRef: payload.collection_slug } : {}),
    stages,
    capability: 'best-effort',
    raw: payload,
  });
}
