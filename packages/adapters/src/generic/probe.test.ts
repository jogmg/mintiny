import { describe, expect, it } from 'vitest';
import { toFunctionSelector } from 'viem';
import type { AdapterContext, ChainReader } from '../types';
import { GenericAdapter } from './adapter';
import {
  detectMintFunction,
  probeGenericDrop,
  readGenericSupply,
  readMintPrice,
  revertData,
} from './probe';

const CONTRACT = '0x0000000000000000000000000000000000000002' as const;
const OWNER = '0x00000000000000000000000000000000000000aa' as const;
const WALLET = '0x00000000000000000000000000000000000000bb' as const;

const MINT_SELECTOR = toFunctionSelector('mint(uint256)');

function makeReader(
  options: {
    detected?: string;
    price?: bigint;
    revertWithDataFor?: string;
    hasCode?: boolean;
  } = {},
): ChainReader {
  const detected = options.detected ?? 'mint(uint256)';

  return {
    async readContract({ functionName }) {
      switch (functionName) {
        case 'name':
          return 'Generic Collection';
        case 'symbol':
          return 'GEN';
        case 'totalSupply':
          return 5n;
        case 'maxSupply':
          return 10n;
        case 'owner':
          return OWNER;
        case 'mintPrice':
          if (options.price === undefined) throw new Error('no price');
          return options.price;
        default:
          throw new Error(`unexpected call ${functionName}`);
      }
    },
    async call({ data }) {
      const selector = data.slice(0, 10);
      const expected = toFunctionSelector(detected);
      if (selector === expected) return { data: '0x' };

      if (options.revertWithDataFor && selector === toFunctionSelector(options.revertWithDataFor)) {
        throw Object.assign(new Error('execution reverted'), { data: '0xdeadbeef' });
      }

      throw new Error('execution reverted');
    },
    async getCode() {
      return options.hasCode === false ? '0x' : '0x6000';
    },
    async getBlockTimestamp() {
      return 1_000;
    },
  };
}

function makeContext(reader: ChainReader): AdapterContext {
  return {
    getReader: () => reader,
    fetch: (() => Promise.reject(new Error('no network in tests'))) as typeof fetch,
    now: () => new Date('2026-12-05T12:00:00Z'),
  };
}

describe('generic probes', () => {
  it('detects the first present mint signature', async () => {
    const candidate = await detectMintFunction(makeReader(), CONTRACT);
    expect(candidate?.id).toBe('mint(uint256)');
  });

  it('falls back to MAX_SUPPLY when maxSupply is unavailable', async () => {
    const base = makeReader();
    const reader: ChainReader = {
      ...base,
      async readContract(call) {
        if (call.functionName === 'maxSupply') throw new Error('missing maxSupply');
        if (call.functionName === 'MAX_SUPPLY') return 123n;
        return base.readContract(call);
      },
    };

    await expect(readGenericSupply(reader, CONTRACT)).resolves.toEqual({
      totalSupply: 5n,
      maxSupply: 123n,
    });
  });

  it('does not surface a zero max supply as a cap', async () => {
    const base = makeReader();
    const reader: ChainReader = {
      ...base,
      async readContract(call) {
        if (call.functionName === 'maxSupply' || call.functionName === 'MAX_SUPPLY') return 0n;
        return base.readContract(call);
      },
    };

    await expect(readGenericSupply(reader, CONTRACT)).resolves.toEqual({ totalSupply: 5n });
  });

  it('treats a revert with data as a present function', async () => {
    const candidate = await detectMintFunction(
      makeReader({
        detected: 'mint()',
        revertWithDataFor: 'mint(address,uint256)',
      }),
      CONTRACT,
    );
    expect(candidate?.id).toBe('mint(address,uint256)');
  });

  it('reads a price from the first available price function', async () => {
    expect(await readMintPrice(makeReader({ price: 1234n }), CONTRACT)).toBe(1234n);
    expect(await readMintPrice(makeReader(), CONTRACT)).toBeUndefined();
  });

  it('extracts revert data from nested errors', () => {
    expect(revertData({ cause: { data: '0xdeadbeef' } })).toBe('0xdeadbeef');
    expect(revertData(new Error('execution reverted'))).toBeUndefined();
  });

  it('builds a best-effort drop when a function and price are found', async () => {
    const reader = makeReader({ price: 500n });
    const ctx = makeContext(reader);
    const adapter = new GenericAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'ethereum', contract: CONTRACT },
      ctx,
    );

    expect(collection).toMatchObject({
      chain: 'ethereum',
      contract: CONTRACT,
      platform: 'generic',
      name: 'Generic Collection',
      maxSupply: '10',
      totalSupply: '5',
      deployer: OWNER,
    });

    const drop = await adapter.fetchDrop(collection!, ctx);
    expect(drop.capability).toBe('best-effort');
    expect(drop.stages).toHaveLength(1);
    expect(drop.stages[0]).toMatchObject({
      type: 'public',
      priceWei: '500',
      currency: { symbol: 'ETH', decimals: 18 },
    });

    const probe = await probeGenericDrop(reader, CONTRACT);
    expect(probe.signature).toBe('mint(uint256)');
    expect(probe.priceWei).toBe(500n);
  });

  it('builds generic mint calldata and total value', async () => {
    const reader = makeReader({ price: 500n });
    const ctx = makeContext(reader);
    const adapter = new GenericAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'ethereum', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    const prepared = await adapter.buildMint!({
      collection: collection!,
      drop,
      stage: drop.stages[0]!,
      wallet: WALLET,
      quantity: 3,
      ctx,
    });

    expect(prepared).toMatchObject({
      chainId: 1,
      to: CONTRACT,
      value: 1500n,
      description: 'generic mint(uint256) × 3',
    });
    expect(prepared.data.slice(0, 10)).toBe(MINT_SELECTOR);
  });

  it('encodes the wallet into address-taking generic signatures', async () => {
    const reader = makeReader({ detected: 'mint(address,uint256)', price: 250n });
    const ctx = makeContext(reader);
    const adapter = new GenericAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'ethereum', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    const prepared = await adapter.buildMint!({
      collection: collection!,
      drop,
      stage: drop.stages[0]!,
      wallet: WALLET,
      quantity: 2,
      ctx,
    });

    expect(prepared.data).toContain(WALLET.slice(2).toLowerCase());
    expect(prepared.value).toBe(500n);
  });

  it('rejects invalid quantities and exposes insufficient-funds explanations', async () => {
    const reader = makeReader({ price: 500n });
    const ctx = makeContext(reader);
    const adapter = new GenericAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'ethereum', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    await expect(
      adapter.buildMint!({
        collection: collection!,
        drop,
        stage: drop.stages[0]!,
        wallet: WALLET,
        quantity: 0,
        ctx,
      }),
    ).rejects.toThrow('Mint quantity must be a positive integer');

    expect(adapter.explainError!(new Error('insufficient funds')).code).toBe('INSUFFICIENT_FUNDS');
  });

  it('stays experimental when no mint function is found', async () => {
    const ctx = makeContext(makeReader({ detected: 'mint()' }));
    const adapter = new GenericAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'ethereum', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    expect(drop.stages).toHaveLength(1);
    expect(drop.capability).toBe('experimental');
  });

  it('returns null when the address has no contract code on the chain', async () => {
    const ctx = makeContext(makeReader({ hasCode: false }));
    const adapter = new GenericAdapter();

    expect(
      await adapter.resolve({ input: CONTRACT, chain: 'base', contract: CONTRACT }, ctx),
    ).toBeNull();
  });

  it('does not confuse the mint selector with other functions', async () => {
    const reader = makeReader({ detected: 'claim(uint256)' });
    const candidate = await detectMintFunction(reader, CONTRACT);
    expect(candidate?.id).toBe('claim(uint256)');
    expect(candidate?.id).not.toBe('mint(uint256)');
    expect(MINT_SELECTOR).toMatch(/^0x[0-9a-f]{8}$/);
  });
});
