import { describe, expect, it } from 'vitest';
import type { OpenSeaDropPayload } from './client';
import {
  mapOpenSeaDrop,
  openSeaPriceWei,
  openSeaStageCurrency,
  stageTypeFromOpenSea,
} from './drop';

const ZERO = '0x0000000000000000000000000000000000000000';
const CONTRACT = '0x4fbb1325584e24e199d467b7217dc5944581bac0';

const payload: OpenSeaDropPayload = {
  collection_slug: 'koi-no-yokan',
  collection_name: 'Koi No Yokan',
  chain: 'ethereum',
  contract_address: CONTRACT,
  max_supply: '169',
  stages: [
    {
      uuid: 'public',
      stage_type: 'public_sale',
      label: 'Public',
      price: '69000000000000000',
      price_currency_address: ZERO,
      start_time: '2027-09-15T16:30:00Z',
      end_time: '2027-09-15T16:35:00Z',
      max_per_wallet: '10',
      allowlist_wallet_count: null,
      max_token_supply_for_stage: null,
    },
    {
      uuid: 'friends',
      stage_type: 'signed_presale',
      label: 'Friends & Family ',
      price: '50000000000000000',
      price_currency_address: ZERO,
      start_time: '2026-09-15T15:30:00Z',
      end_time: '2026-09-15T16:00:00Z',
      max_per_wallet: '10',
      allowlist_wallet_count: 25,
      max_token_supply_for_stage: null,
    },
    {
      uuid: 'holders',
      stage_type: 'signed_presale',
      label: 'Holders & Collectors',
      price: '60000000000000000',
      price_currency_address: ZERO,
      start_time: '2026-09-15T16:00:00Z',
      end_time: '2026-09-15T16:30:00Z',
      max_per_wallet: '10',
      allowlist_wallet_count: 76,
      max_token_supply_for_stage: null,
    },
  ],
};

describe('mapOpenSeaDrop', () => {
  it('sorts stages by start time and maps the OS2 fields', () => {
    const drop = mapOpenSeaDrop(payload, 'ethereum');

    expect(drop.platform).toBe('opensea');
    expect(drop.platformRef).toBe('koi-no-yokan');
    expect(drop.capability).toBe('best-effort');
    expect(drop.stages.map((stage) => stage.label)).toEqual([
      'Friends & Family',
      'Holders & Collectors',
      'Public',
    ]);

    expect(drop.stages[0]).toMatchObject({
      index: 0,
      type: 'signed',
      priceWei: '50000000000000000',
      currency: { symbol: 'ETH', decimals: 18 },
      maxPerWallet: 10,
      allowlistCount: 25,
      supply: '169',
    });
    expect(drop.stages[0].startTime?.toISOString()).toBe('2026-09-15T15:30:00.000Z');
    expect(drop.stages[2]).toMatchObject({
      index: 2,
      type: 'public',
      priceWei: '69000000000000000',
      maxPerWallet: 10,
      supply: '169',
    });
  });

  it('maps NFT community signed-presale stages to allowlists', () => {
    const drop = mapOpenSeaDrop(
      {
        ...payload,
        stages: [
          {
            uuid: 'community',
            stage_type: 'signed_presale',
            label: 'NFT community',
            price: '0',
            price_currency_address: ZERO,
            max_per_wallet: '1',
          },
        ],
      },
      'ink',
    );

    expect(drop.stages[0]).toMatchObject({
      type: 'allowlist',
      label: 'NFT community',
      maxPerWallet: 1,
    });
  });

  it('uses an ERC-20 currency when the stage price address is not native', () => {
    const erc20 = '0x00000000000000000000000000000000000000aa';
    const drop = mapOpenSeaDrop(
      {
        ...payload,
        stages: [
          {
            stage_type: 'public_sale',
            label: 'Public',
            price: '1000',
            price_currency_address: erc20,
          },
        ],
      },
      'base',
    );

    expect(drop.stages[0].currency).toEqual({
      symbol: 'TOKEN',
      address: erc20,
      decimals: 18,
    });
  });

  it('returns an empty stage list when OpenSea has no stages', () => {
    const drop = mapOpenSeaDrop({ ...payload, stages: [] }, 'ethereum');
    expect(drop.stages).toEqual([]);
  });
});

describe('stageTypeFromOpenSea', () => {
  it.each([
    ['public_sale', 'public'],
    ['signed_presale', 'signed'],
    ['allowlist_sale', 'allowlist'],
    ['gtd_sale', 'gtd'],
    ['token_gated', 'token-gated'],
  ] as const)('maps %s to %s', (type, expected) => {
    expect(stageTypeFromOpenSea(type, 'Stage')).toBe(expected);
  });

  it('maps community signed-presale labels to allowlists', () => {
    expect(stageTypeFromOpenSea('signed_presale', 'NFT community')).toBe('allowlist');
  });

  it('falls back to the label for an unknown stage type', () => {
    expect(stageTypeFromOpenSea('mystery_sale', 'Public Mint')).toBe('public');
    expect(stageTypeFromOpenSea(undefined, 'Allowlist')).toBe('allowlist');
    expect(stageTypeFromOpenSea(undefined, 'Something else')).toBe('unknown');
  });
});

describe('openSeaPriceWei', () => {
  it('keeps smallest-unit integers exact', () => {
    expect(openSeaPriceWei('5600000000000000')).toBe('5600000000000000');
    expect(openSeaPriceWei('0')).toBe('0');
  });

  it('converts a decimal whole-token fallback to 18 decimals', () => {
    expect(openSeaPriceWei('0.0056')).toBe('5600000000000000');
    expect(openSeaPriceWei('1')).toBe('1');
    expect(openSeaPriceWei('1.5')).toBe('1500000000000000000');
    expect(openSeaPriceWei(undefined)).toBe('0');
  });
});

describe('openSeaStageCurrency', () => {
  it('uses the chain native currency for the zero address', () => {
    expect(openSeaStageCurrency('polygon', ZERO)).toEqual({ symbol: 'POL', decimals: 18 });
    expect(openSeaStageCurrency('base')).toEqual({ symbol: 'ETH', decimals: 18 });
  });
});
