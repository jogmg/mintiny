import { describe, expect, it } from 'vitest';
import { decodeFunctionData } from 'viem';
import type { AdapterContext, ChainReader } from '../types';
import { SeadropAdapter } from './adapter';
import { SEADROP_MINT_ABI, ZERO_MERKLE_ROOT } from './abi';
import { allowlistAddressLeaf } from './allowlist';

const CONTRACT = '0x0000000000000000000000000000000000000001' as const;
const OWNER = '0x00000000000000000000000000000000000000aa' as const;
const SIGNER = '0x00000000000000000000000000000000000000bb' as const;
const TOKEN_GATED = '0x00000000000000000000000000000000000000cc' as const;

function makeContext(
  overrides: {
    root?: string;
    signers?: string[];
    tokenGated?: string[];
    allowedFeeRecipients?: string[];
    publicDrop?: readonly unknown[];
    mintStats?: readonly unknown[];
    blockTime?: number;
  } = {},
): AdapterContext {
  const reader: ChainReader = {
    async readContract({ functionName }) {
      switch (functionName) {
        case 'getMintStats':
          return overrides.mintStats ?? [0n, 100n, 10000n];
        case 'getPublicDrop':
          return overrides.publicDrop ?? [300000000000000n, 1000, 2000, 20, 0, false];
        case 'getAllowListMerkleRoot':
          return overrides.root ?? ZERO_MERKLE_ROOT;
        case 'getSigners':
          return overrides.signers ?? [];
        case 'getTokenGatedAllowedTokens':
          return overrides.tokenGated ?? [];
        case 'getAllowedFeeRecipients':
          return overrides.allowedFeeRecipients ?? [];
        case 'name':
          return 'Toadlings';
        case 'symbol':
          return 'TOAD';
        case 'totalSupply':
          return 100n;
        case 'maxSupply':
          return 10000n;
        case 'owner':
          return OWNER;
        default:
          throw new Error(`unexpected call ${functionName}`);
      }
    },
    async call() {
      return { data: '0x' };
    },
    async getCode() {
      return '0x6000';
    },
    async getBlockTimestamp() {
      return overrides.blockTime ?? 1_000;
    },
  };

  return {
    getReader: () => reader,
    fetch: (() => Promise.reject(new Error('no network in tests'))) as typeof fetch,
    now: () => new Date('2026-12-05T12:00:00Z'),
  };
}

describe('SeadropAdapter', () => {
  it('resolves a SeaDrop collection from on-chain stats and metadata', async () => {
    const adapter = new SeadropAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      makeContext(),
    );

    expect(collection).toMatchObject({
      chain: 'base',
      contract: CONTRACT,
      platform: 'seadrop',
      name: 'Toadlings',
      maxSupply: '10000',
      totalSupply: '100',
      deployer: OWNER,
    });
  });

  it('falls back to ERC-721 metadata when SeaDrop mint stats have no max supply', async () => {
    const adapter = new SeadropAdapter();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      makeContext({ mintStats: [0n, 100n, 0n] }),
    );

    expect(collection).toMatchObject({ maxSupply: '10000', totalSupply: '100' });
  });

  it('normalizes the public stage, price, supply, and window', async () => {
    const adapter = new SeadropAdapter();
    const ctx = makeContext();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    expect(drop.platform).toBe('seadrop');
    expect(drop.capability).toBe('verified');
    expect(drop.stages).toHaveLength(1);
    expect(drop.stages[0]).toMatchObject({
      type: 'public',
      label: 'Public',
      priceWei: '300000000000000',
      maxPerWallet: 20,
      supply: '10000',
      currency: { symbol: 'ETH', decimals: 18 },
    });
    expect(drop.stages[0]?.startTime?.toISOString()).toBe('1970-01-01T00:16:40.000Z');
    expect(drop.stages[0]?.endTime?.toISOString()).toBe('1970-01-01T00:33:20.000Z');
  });

  it('adds allowlist, signed, and token-gated stages when configured', async () => {
    const adapter = new SeadropAdapter();
    const ctx = makeContext({
      root: `0x${'11'.repeat(32)}`,
      signers: [SIGNER],
      tokenGated: [TOKEN_GATED],
    });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    expect(drop.stages.map((stage) => stage.type)).toEqual([
      'public',
      'allowlist',
      'signed',
      'token-gated',
    ]);
    expect(drop.capability).toBe('best-effort');
  });

  it('builds a public SeaDrop mint transaction', async () => {
    const adapter = new SeadropAdapter();
    const ctx = makeContext();
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    const prepared = await adapter.buildMint?.({
      collection: collection!,
      drop,
      stage: drop.stages[0]!,
      wallet: OWNER,
      quantity: 2,
      ctx,
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: '0x00005EA00Ac477B1030CE78506496e8C2dE24bf5',
      value: 600000000000000n,
      description: 'seadrop mintPublic × 2',
    });
    expect(prepared?.data).toMatch(/^0x/);
  });

  it('uses a configured fee recipient when the public drop restricts recipients', async () => {
    const adapter = new SeadropAdapter();
    const ctx = makeContext({
      publicDrop: [300000000000000n, 1000, 2000, 20, 0, true],
      allowedFeeRecipients: [SIGNER],
    });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);
    const prepared = await adapter.buildMint?.({
      collection: collection!,
      drop,
      stage: drop.stages[0]!,
      wallet: OWNER,
      quantity: 1,
      ctx,
    });

    const decoded = decodeFunctionData({
      abi: SEADROP_MINT_ABI,
      data: prepared!.data,
    }) as { functionName: string; args: readonly unknown[] };

    expect(decoded.functionName).toBe('mintPublic');
    expect(decoded.args[1]).toBe(SIGNER);
    expect((decoded.args[2] as string).toLowerCase()).toBe(OWNER.toLowerCase());
  });

  it('rejects a public drop with a zero end time before encoding', async () => {
    const adapter = new SeadropAdapter();
    const ctx = makeContext({ publicDrop: [0n, 1000, 0, 20, 0, false] });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);

    await expect(
      adapter.buildMint?.({
        collection: collection!,
        drop,
        stage: { ...drop.stages[0]!, type: 'public' },
        wallet: OWNER,
        quantity: 1,
        ctx,
      }),
    ).rejects.toThrow('The SeaDrop public stage is not currently open');
  });

  it('builds an allowlist mint transaction only for a matching wallet', async () => {
    const adapter = new SeadropAdapter();
    const leaf = allowlistAddressLeaf(OWNER);
    const ctx = makeContext({ root: leaf });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);
    const stage = drop.stages.find((candidate) => candidate.type === 'allowlist')!;

    const prepared = await adapter.buildMint?.({
      collection: collection!,
      drop,
      stage,
      wallet: OWNER,
      quantity: 1,
      ctx,
      session: {
        platform: 'seadrop',
        raw: {
          allowList: [{ address: OWNER, proof: [], mintPrice: '300000000000000' }],
        },
      },
    });

    expect(prepared?.description).toBe('seadrop mintAllowList × 1');
    expect(prepared?.value).toBe(300000000000000n);

    await expect(
      adapter.buildMint?.({
        collection: collection!,
        drop,
        stage,
        wallet: SIGNER,
        quantity: 1,
        ctx,
        session: {
          platform: 'seadrop',
          raw: { allowList: [{ address: OWNER, proof: [], mintPrice: '300000000000000' }] },
        },
      }),
    ).rejects.toThrow('This wallet is not in the allowlist for the current mint stage');
  });

  it('uses the allowlist stage window instead of the public window', async () => {
    const adapter = new SeadropAdapter();
    const leaf = allowlistAddressLeaf(OWNER);
    const ctx = makeContext({
      root: leaf,
      publicDrop: [300000000000000n, 0, 500, 20, 0, false],
    });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);
    const stage = drop.stages.find((candidate) => candidate.type === 'allowlist')!;

    const prepared = await adapter.buildMint?.({
      collection: collection!,
      drop,
      stage: {
        ...stage,
        startTime: new Date(900_000),
        endTime: new Date(1_100_000),
      },
      wallet: OWNER,
      quantity: 1,
      ctx,
      session: {
        platform: 'seadrop',
        raw: { allowList: [{ address: OWNER, proof: [], mintPrice: '300000000000000' }] },
      },
    });

    expect(prepared?.description).toBe('seadrop mintAllowList × 1');
  });

  it('uses signed allowlist mint params when the payload provides them', async () => {
    const adapter = new SeadropAdapter();
    const leaf = allowlistAddressLeaf(OWNER);
    const ctx = makeContext({ root: leaf, blockTime: 1 });
    const collection = await adapter.resolve(
      { input: CONTRACT, chain: 'base', contract: CONTRACT },
      ctx,
    );
    const drop = await adapter.fetchDrop(collection!, ctx);
    const stage = drop.stages.find((candidate) => candidate.type === 'allowlist')!;

    const prepared = await adapter.buildMint?.({
      collection: collection!,
      drop,
      stage,
      wallet: OWNER,
      quantity: 1,
      ctx,
      session: {
        platform: 'seadrop',
        raw: {
          allowList: [
            {
              address: OWNER,
              proof: [],
              mintParams: {
                mintPrice: '123',
                maxTotalMintableByWallet: 2,
                startTime: 1,
                endTime: 2,
                dropStageIndex: 7,
                maxTokenSupplyForStage: 99,
                feeBps: 0,
                restrictFeeRecipients: false,
              },
            },
          ],
        },
      },
    });

    expect(prepared?.value).toBe(123n);
    const decoded = decodeFunctionData({
      abi: SEADROP_MINT_ABI,
      data: prepared!.data,
    }) as { functionName: string; args: readonly unknown[] };

    expect(decoded.functionName).toBe('mintAllowList');
    expect(decoded.args[4]).toMatchObject({
      mintPrice: 123n,
      maxTotalMintableByWallet: 2n,
      startTime: 1n,
      endTime: 2n,
      dropStageIndex: 7n,
      maxTokenSupplyForStage: 99n,
      feeBps: 0n,
      restrictFeeRecipients: false,
    });
  });
});
