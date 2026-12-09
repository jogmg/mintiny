import { describe, expect, it, vi } from 'vitest';
import {
  decimalToWei,
  fetchScatterEligibleLists,
  isScatterPublicList,
  parseScatterInviteLists,
  resolveScatterEligibleWallet,
} from './eligibility';

const WALLET = '0x1111111111111111111111111111111111111111' as const;

function list(overrides: Record<string, unknown>) {
  return {
    id: 'list-1',
    root: '0x01',
    address: '0xd68a1d2Be4252F7dbaA8c2dBf1Bd2674Cc2dCe35',
    name: 'Whitelist',
    currency_address: '0x0000000000000000000000000000000000000000',
    currency_symbol: 'ETH',
    token_price: '0.01',
    decimals: 18,
    start_time: '2025-09-22T17:00:00.000Z',
    end_time: null,
    wallet_limit: 50,
    list_limit: 4294967295,
    unit_size: 1,
    created_at: '2025-09-22T15:02:14.106Z',
    updated_at: '2025-09-22T15:02:14.106Z',
    ...overrides,
  };
}

describe('Scatter eligible lists', () => {
  it('converts decimal token prices to base units without floating point', () => {
    expect(decimalToWei('0.0075', 18)).toBe('7500000000000000');
    expect(decimalToWei('0.01', 18)).toBe('10000000000000000');
    expect(decimalToWei('1', 6)).toBe('1000000');
    expect(decimalToWei('0', 18)).toBe('0');
    expect(decimalToWei('', 18)).toBe('0');
  });

  it('parses invite lists and treats the uint32 max as unlimited', () => {
    const lists = parseScatterInviteLists([
      list({ id: 'public', name: 'Public', token_price: '0.01', wallet_limit: 4294967295 }),
      list({ id: 'vip', name: 'VIP', token_price: '0.0075', wallet_limit: 3 }),
    ]);

    expect(lists).toHaveLength(2);
    expect(lists[0]?.priceWei).toBe('10000000000000000');
    expect(lists[0]?.walletLimit).toBeUndefined();
    expect(lists[0]?.listLimit).toBeUndefined();
    expect(lists[1]?.walletLimit).toBe(3);
    expect(isScatterPublicList(lists[0]!)).toBe(true);
    expect(isScatterPublicList(lists[1]!)).toBe(false);
  });

  it('selects the cheapest returned list', () => {
    const resolution = resolveScatterEligibleWallet(
      [
        list({ id: 'public', name: 'Public', token_price: '0.02' }),
        list({ id: 'vip', name: 'VIP', token_price: '0.0075' }),
      ],
      WALLET,
    );

    expect(resolution.eligible).toBe(true);
    expect(resolution.listId).toBe('vip');
    expect(resolution.name).toBe('VIP');
    expect(resolution.priceWei).toBe('7500000000000000');
    expect(resolution.maxMintable).toBe(50);
  });

  it('matches a specific stage list id', () => {
    const payload = [
      list({ id: 'public', name: 'Public', token_price: '0.02' }),
      list({ id: 'vip', name: 'VIP', token_price: '0.0075' }),
    ];

    const found = resolveScatterEligibleWallet(payload, WALLET, { stageListId: 'public' });
    expect(found.eligible).toBe(true);
    expect(found.listId).toBe('public');

    const missing = resolveScatterEligibleWallet(payload, WALLET, { stageListId: 'other' });
    expect(missing.found).toBe(false);
    expect(missing.eligible).toBe(false);
    expect(missing.reason).toContain('not present');
  });

  it('ignores lists that have already ended', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const payload = [
      list({ id: 'expired', name: 'Expired', end_time: '2025-01-01T00:00:00.000Z' }),
      list({ id: 'live', name: 'Live', end_time: null }),
    ];

    const resolution = resolveScatterEligibleWallet(payload, WALLET, { now });
    expect(resolution.listId).toBe('live');

    const ended = resolveScatterEligibleWallet([payload[0]], WALLET, { now });
    expect(ended.eligible).toBe(false);
  });

  it('reports an empty eligible set clearly', () => {
    const resolution = resolveScatterEligibleWallet([], WALLET);
    expect(resolution.found).toBe(false);
    expect(resolution.eligible).toBe(false);
    expect(resolution.reason).toContain('not eligible');
  });

  it('calls the real eligible-invite-lists endpoint with the wallet', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify([list({ id: 'vip', name: 'VIP', token_price: '0.0075' })]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ) as unknown as typeof globalThis.fetch;

    const resolution = await fetchScatterEligibleLists({
      fetch,
      apiUrl: 'https://api.scatter.art/v1',
      slug: 'test-drop',
      wallet: WALLET,
    });

    expect(resolution.eligible).toBe(true);
    expect(resolution.name).toBe('VIP');
    expect(fetch).toHaveBeenCalledWith(
      `https://api.scatter.art/v1/collection/test-drop/eligible-invite-lists?minterAddress=${WALLET}`,
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
  });

  it('surfaces a 404 as a clear reason', async () => {
    const fetch = vi.fn(
      async () => new Response('not found', { status: 404 }),
    ) as unknown as typeof globalThis.fetch;

    const resolution = await fetchScatterEligibleLists({
      fetch,
      apiUrl: 'https://api.scatter.art/v1',
      slug: 'missing',
      wallet: WALLET,
    });

    expect(resolution.found).toBe(false);
    expect(resolution.reason).toContain('does not expose invite lists');
  });
});
