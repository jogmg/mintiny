import { describe, expect, it } from 'vitest';
import { AdapterRegistry } from './registry';
import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
} from './types';

const CONTRACT = '0x0000000000000000000000000000000000000003' as const;

function collection(platform: ResolvedCollection['platform']): ResolvedCollection {
  return {
    chain: 'base',
    contract: CONTRACT,
    platform,
    name: `${platform} collection`,
    verified: false,
    socials: {},
    capability: 'best-effort',
  };
}

function drop(platform: NormalizedDrop['platform']): NormalizedDrop {
  return { platform, stages: [], capability: 'best-effort' };
}

function adapter(
  platform: MintAdapter['platform'],
  behaviour: 'resolve' | 'null' | 'throw',
  order: string[],
): MintAdapter {
  return {
    platform,
    capability: 'best-effort',
    supports: (hint: TargetHint) => Boolean(hint.contract),
    async resolve() {
      order.push(platform);
      if (behaviour === 'throw') throw new Error(`${platform} failed`);
      if (behaviour === 'null') return null;
      return collection(platform);
    },
    async fetchDrop() {
      return drop(platform);
    },
  };
}

const ctx: AdapterContext = {
  getReader: () => {
    throw new Error('no reader in registry test');
  },
  fetch: (() => Promise.reject(new Error('no network in tests'))) as typeof fetch,
  now: () => new Date('2026-12-05T12:00:00Z'),
};

describe('AdapterRegistry', () => {
  it('uses the first adapter that resolves the target', async () => {
    const order: string[] = [];
    const registry = new AdapterRegistry()
      .register(adapter('opensea', 'null', order))
      .register(adapter('seadrop', 'resolve', order))
      .register(adapter('generic', 'resolve', order));

    const outcome = await registry.resolve({ input: CONTRACT, contract: CONTRACT }, ctx);

    expect(outcome?.adapter.platform).toBe('seadrop');
    expect(outcome?.collection.platform).toBe('seadrop');
    expect(order).toEqual(['opensea', 'seadrop']);
  });

  it('skips an adapter that throws and continues down the list', async () => {
    const order: string[] = [];
    const registry = new AdapterRegistry()
      .register(adapter('opensea', 'throw', order))
      .register(adapter('generic', 'resolve', order));

    const outcome = await registry.resolve({ input: CONTRACT, contract: CONTRACT }, ctx);

    expect(outcome?.adapter.platform).toBe('generic');
    expect(order).toEqual(['opensea', 'generic']);
  });

  it('returns null when no adapter supports the hint', async () => {
    const registry = new AdapterRegistry();
    expect(await registry.resolve({ input: 'https://scatter.art/c/foo' }, ctx)).toBeNull();
  });

  it('finds an adapter by platform', () => {
    const registry = new AdapterRegistry().register(adapter('generic', 'resolve', []));
    expect(registry.find('generic')?.platform).toBe('generic');
    expect(registry.find('seadrop')).toBeUndefined();
  });
});
