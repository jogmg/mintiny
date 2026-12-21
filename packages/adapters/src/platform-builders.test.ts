import { describe, expect, it, vi } from 'vitest';
import { decodeAbiParameters, decodeFunctionData, parseAbiParameters } from 'viem';
import { ManifoldAdapter } from './manifold/adapter';
import { OpenSeaAdapter } from './opensea/adapter';
import { ScatterAdapter } from './scatter/adapter';
import { ZoraAdapter } from './zora/adapter';
import type {
  AdapterContext,
  ChainReader,
  ContractRead,
  MintAdapter,
  MintBuildArgs,
  NormalizedDrop,
  NormalizedStage,
  PreparedMint,
  ResolvedCollection,
} from './types';

const WALLET = '0x0000000000000000000000000000000000000001' as const;
const CONTRACT = '0x0000000000000000000000000000000000000002' as const;
const TOKEN = '0x0000000000000000000000000000000000000003' as const;
const SPENDER = '0x0000000000000000000000000000000000000004' as const;
const STRATEGY = '0x04E2516A2c207E84a1839755675dfd8eF6302F0a' as const;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

const BASE_STAGE: NormalizedStage = {
  index: 0,
  type: 'public',
  label: 'Public',
  priceWei: '1000000000000000',
  currency: { symbol: 'ETH', decimals: 18 },
};

function collection(
  platform: ResolvedCollection['platform'],
  overrides: Partial<ResolvedCollection> = {},
): ResolvedCollection {
  return {
    chain: 'base',
    contract: CONTRACT,
    platform,
    name: 'Test',
    verified: false,
    socials: {},
    capability: 'best-effort',
    ...overrides,
  };
}

function drop(
  platform: NormalizedDrop['platform'],
  overrides: Partial<NormalizedDrop> = {},
): NormalizedDrop {
  return {
    platform,
    capability: 'best-effort',
    stages: [BASE_STAGE],
    ...overrides,
  };
}

interface ReaderOptions {
  /** Value returned by the fixed-price strategy `sale` read. */
  sale?: unknown;
  /** Value returned by the collection `mintFee` read. */
  mintFee?: unknown;
  /** Value returned by price reads during generic probing. */
  priceWei?: bigint;
  blockTime?: number;
  /** Whether contract call probing finds a mint function. */
  probe?: 'success' | 'revert';
}

function reader(options: ReaderOptions = {}): ChainReader {
  return {
    readContract: vi.fn(async (call: ContractRead) => {
      switch (call.functionName) {
        case 'sale':
          return options.sale;
        case 'mintFee':
          return options.mintFee;
        case 'name':
          return 'Test';
        case 'symbol':
          return 'TEST';
        case 'totalSupply':
          return 1n;
        case 'maxSupply':
          return 10n;
        case 'owner':
          return WALLET;
        case 'mintPrice':
        case 'price':
        case 'cost':
        case 'PRICE':
          return options.priceWei;
        default:
          return undefined;
      }
    }),
    call: vi.fn(async () => {
      if (options.probe === 'revert') throw new Error('execution reverted');
      return { data: '0x' as const };
    }),
    getCode: vi.fn(async () => '0x6000' as const),
    getBlockTimestamp: vi.fn(async () => options.blockTime ?? 0),
  };
}

function context(chainReader: ChainReader): AdapterContext {
  return {
    getReader: () => chainReader,
    fetch: vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    now: () => new Date('2026-12-08T00:00:00Z'),
    scatter: { apiUrl: 'https://api.scatter.art/v1' },
  };
}

const ZORA_MINT_ABI = [
  {
    type: 'function',
    name: 'mint',
    stateMutability: 'payable',
    inputs: [
      { name: 'minter', type: 'address' },
      { name: 'tokenId', type: 'uint256' },
      { name: 'quantity', type: 'uint256' },
      { name: 'rewardsRecipients', type: 'address[]' },
      { name: 'minterArguments', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

function zoraArgs(prepared: PreparedMint) {
  const decoded = decodeFunctionData({ abi: ZORA_MINT_ABI, data: prepared.data });
  const [minter, tokenId, quantity, rewards, minterArguments] = decoded.args as readonly [
    `0x${string}`,
    bigint,
    bigint,
    readonly `0x${string}`[],
    `0x${string}`,
  ];
  const [mintTo] = decodeAbiParameters(parseAbiParameters('address'), minterArguments);
  return { minter, tokenId, quantity, rewards, mintTo };
}

describe('ZoraAdapter.buildMint', () => {
  it('charges the on-chain price plus mint fee and encodes the 1155 mint', async () => {
    const prepared = await new ZoraAdapter().buildMint({
      collection: collection('zora', { raw: { tokenId: '7' } }),
      drop: drop('zora'),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 3,
      ctx: context(
        reader({
          sale: [1000n, 2_000_000_000n, 5n, 1_000_000_000_000_000n, ZERO_ADDRESS],
          mintFee: 111_000_000_000_000n,
          blockTime: 1500,
        }),
      ),
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      value: 3_333_000_000_000_000n,
      description: 'zora collect #7 × 3',
    });
    expect(zoraArgs(prepared)).toMatchObject({
      minter: STRATEGY,
      tokenId: 7n,
      quantity: 3n,
      rewards: [],
      mintTo: WALLET,
    });
  });

  it('resolves the token ID from the persisted drop platformRef', async () => {
    const prepared = await new ZoraAdapter().buildMint({
      collection: collection('zora', { raw: undefined }),
      drop: drop('zora', { platformRef: '42', raw: { tokenId: undefined } }),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 2,
      ctx: context(
        reader({
          sale: [0n, 2_000_000_000n, 0n, 1_000_000_000_000_000n, ZERO_ADDRESS],
          mintFee: 111_000_000_000_000n,
          blockTime: 1500,
        }),
      ),
    });

    expect(prepared.description).toBe('zora collect #42 × 2');
    expect(zoraArgs(prepared).tokenId).toBe(42n);
  });

  it('prefers the token ID persisted on the selected stage', async () => {
    const prepared = await new ZoraAdapter().buildMint({
      collection: collection('zora', { raw: undefined }),
      drop: drop('zora', { platformRef: '42', raw: { tokenId: '1' } }),
      stage: { ...BASE_STAGE, raw: { tokenId: '9' } },
      wallet: WALLET,
      quantity: 1,
      ctx: context(
        reader({
          sale: [0n, 2_000_000_000n, 0n, 1_000_000_000_000_000n, ZERO_ADDRESS],
          mintFee: 111_000_000_000_000n,
          blockTime: 1500,
        }),
      ),
    });

    expect(prepared.description).toBe('zora collect #9 × 1');
    expect(zoraArgs(prepared).tokenId).toBe(9n);
  });

  it('rejects builds without a token ID', async () => {
    await expect(
      new ZoraAdapter().buildMint({
        collection: collection('zora', { raw: {} }),
        drop: drop('zora', { raw: {} }),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(reader()),
      }),
    ).rejects.toThrow('A Zora token ID is required');
  });

  it('rejects a sale that has not started', async () => {
    await expect(
      new ZoraAdapter().buildMint({
        collection: collection('zora', { raw: { tokenId: '7' } }),
        drop: drop('zora'),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(
          reader({
            sale: [2_000n, 3_000n, 0n, 1_000n, ZERO_ADDRESS],
            blockTime: 1500,
          }),
        ),
      }),
    ).rejects.toThrow('The Zora fixed-price sale has not started');
  });

  it('rejects a sale that has ended', async () => {
    await expect(
      new ZoraAdapter().buildMint({
        collection: collection('zora', { raw: { tokenId: '7' } }),
        drop: drop('zora'),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(
          reader({
            sale: [1_000n, 2_000n, 0n, 1_000n, ZERO_ADDRESS],
            blockTime: 2_500,
          }),
        ),
      }),
    ).rejects.toThrow('The Zora fixed-price sale has ended');
  });

  it('treats saleEnd == 0 as an ended sale', async () => {
    await expect(
      new ZoraAdapter().buildMint({
        collection: collection('zora', { raw: { tokenId: '7' } }),
        drop: drop('zora'),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(
          reader({
            sale: [0n, 0n, 0n, 1_000n, ZERO_ADDRESS],
            blockTime: 1,
          }),
        ),
      }),
    ).rejects.toThrow('The Zora fixed-price sale has ended');
  });

  it('falls back to the persisted stage price when the sale read fails', async () => {
    const prepared = await new ZoraAdapter().buildMint({
      collection: collection('zora', { raw: { tokenId: '7' } }),
      drop: drop('zora'),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 2,
      ctx: context(reader({ blockTime: 0 })),
    });

    // The fee fallback is not added when no on-chain sale exists; the stage
    // price already represents the full cost at quote time.
    expect(prepared.value).toBe(2_000_000_000_000_000n);
  });
});

describe('ZoraAdapter.fetchDrop', () => {
  it('builds a stage from the on-chain sale even without a detected mint function', async () => {
    const result = await new ZoraAdapter().fetchDrop(
      collection('zora', { raw: { tokenId: '7' } }),
      context(
        reader({
          sale: [1000n, 2_000_000_000n, 5n, 1_000_000_000_000_000n, ZERO_ADDRESS],
          mintFee: 111_000_000_000_000n,
          probe: 'revert',
        }),
      ),
    );

    expect(result.platform).toBe('zora');
    expect(result.platformRef).toBe('7');
    expect(result.stages).toHaveLength(1);
    expect(result.stages[0]).toMatchObject({
      type: 'public',
      label: 'Collect #7',
      priceWei: '1111000000000000',
      maxPerWallet: 5,
      startTime: new Date(1_000_000),
      endTime: new Date(2_000_000_000_000),
    });
  });

  it('omits the stage when a sale is unconfigured and no mint function exists', async () => {
    const result = await new ZoraAdapter().fetchDrop(
      collection('zora', { raw: { tokenId: '7' } }),
      context(
        reader({
          sale: [1000n, 0n, 0n, 1_000_000_000_000_000n, ZERO_ADDRESS],
          probe: 'revert',
        }),
      ),
    );

    expect(result.stages).toHaveLength(0);
    expect(result.capability).toBe('experimental');
  });
});

describe('ScatterAdapter.buildMint', () => {
  it('uses an exact Scatter server-provided transaction payload', async () => {
    const prepared = await new ScatterAdapter().buildMint({
      collection: collection('scatter'),
      drop: drop('scatter', {
        raw: { transaction: { to: CONTRACT, data: '0x1234', value: '2500000000000000' } },
      }),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 2,
      ctx: context(reader()),
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      data: '0x1234',
      value: 2_500_000_000_000_000n,
    });
    expect(prepared.approval).toBeUndefined();
  });

  it('parses ERC-20 approvals from the erc20s array', async () => {
    const prepared = await new ScatterAdapter().buildMint({
      collection: collection('scatter'),
      drop: drop('scatter', {
        raw: {
          transaction: { to: CONTRACT, data: '0x1234' },
          erc20s: [{ token: TOKEN, spender: SPENDER, amount: '5000' }],
        },
      }),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 2,
      ctx: context(reader()),
    });

    expect(prepared.value).toBe(2_000_000_000_000_000n);
    expect(prepared.approval).toEqual({ token: TOKEN, spender: SPENDER, amount: 5000n });
  });

  it('accepts a single approval object and defaults the spender to the mint target', async () => {
    const prepared = await new ScatterAdapter().buildMint({
      collection: collection('scatter'),
      drop: drop('scatter', {
        raw: {
          transaction: { to: CONTRACT, data: '0x1234', value: '1' },
          approval: { tokenAddress: TOKEN, requiredAmount: 7 },
        },
      }),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 1,
      ctx: context(reader()),
    });

    expect(prepared.approval).toEqual({ token: TOKEN, spender: CONTRACT, amount: 7n });
  });

  it('rejects multiple distinct ERC-20 approvals', async () => {
    await expect(
      new ScatterAdapter().buildMint({
        collection: collection('scatter'),
        drop: drop('scatter', {
          raw: {
            transaction: { to: CONTRACT, data: '0x1234' },
            erc20s: [
              { token: TOKEN, spender: SPENDER, amount: 1 },
              { token: STRATEGY, spender: SPENDER, amount: 1 },
            ],
          },
        }),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(reader()),
      }),
    ).rejects.toThrow('multiple ERC-20 approvals');
  });

  it('rejects malformed calldata', async () => {
    await expect(
      new ScatterAdapter().buildMint({
        collection: collection('scatter'),
        drop: drop('scatter', { raw: { transaction: { to: CONTRACT, data: '0x123' } } }),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(reader()),
      }),
    ).rejects.toThrow('malformed mint calldata');
  });

  it('rejects malformed transaction values', async () => {
    await expect(
      new ScatterAdapter().buildMint({
        collection: collection('scatter'),
        drop: drop('scatter', {
          raw: { transaction: { to: CONTRACT, data: '0x1234', value: 'not-a-number' } },
        }),
        stage: BASE_STAGE,
        wallet: WALLET,
        quantity: 1,
        ctx: context(reader()),
      }),
    ).rejects.toThrow('invalid transaction value');
  });

  it('falls back to a generic mint function when Scatter supplies no payload', async () => {
    const prepared = await new ScatterAdapter().buildMint({
      collection: collection('scatter'),
      drop: drop('scatter', { raw: {} }),
      stage: BASE_STAGE,
      wallet: WALLET,
      quantity: 2,
      ctx: context(reader()),
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      value: 2_000_000_000_000_000n,
      description: 'scatter generic mintPublic(uint256) × 2',
    });
  });

  it('explains insufficient funds and missing ERC-20 approvals', () => {
    const adapter = new ScatterAdapter();
    expect(adapter.explainError(new Error('insufficient funds for gas'))).toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    });
    expect(
      adapter.explainError(new Error('ERC20: transfer amount exceeds allowance')),
    ).toMatchObject({
      code: 'SIMULATION_REVERTED',
      message: 'The wallet has not approved the required ERC-20 amount for this mint.',
    });
  });
});

describe('ManifoldAdapter.buildMint', () => {
  const stage: NormalizedStage = { ...BASE_STAGE, priceWei: '5' };

  it('reuses the persisted probe and claim ID without touching the chain', async () => {
    const prepared = await new ManifoldAdapter().buildMint({
      collection: collection('manifold', { raw: { claimId: 'ignored' } }),
      drop: drop('manifold', { platformRef: 'claim-1', raw: {} }),
      stage: { ...stage, raw: { signature: 'mintPublic(uint256)', priceWei: '5' } },
      wallet: WALLET,
      quantity: 2,
      ctx: {
        ...context(reader()),
        getReader: () => {
          throw new Error('reader should not be used');
        },
      },
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      value: 10n,
      description: 'manifold claim claim-1 × 2',
    });
  });

  it('reuses a persisted probe from the drop raw payload', async () => {
    const prepared = await new ManifoldAdapter().buildMint({
      collection: collection('manifold'),
      drop: drop('manifold', {
        platformRef: 'claim-2',
        raw: { signature: 'mint(uint256)', priceWei: 5n },
      }),
      stage,
      wallet: WALLET,
      quantity: 1,
      ctx: context(reader({ probe: 'revert' })),
    });

    expect(prepared.description).toBe('manifold claim claim-2 × 1');
  });

  it('re-probes the contract when no persisted signature exists', async () => {
    const prepared = await new ManifoldAdapter().buildMint({
      collection: collection('manifold'),
      drop: drop('manifold', { raw: {} }),
      stage,
      wallet: WALLET,
      quantity: 1,
      ctx: context(reader()),
    });

    expect(prepared.description).toBe('manifold claim × 1');
  });

  it('falls back to the collection claim ID', async () => {
    const prepared = await new ManifoldAdapter().buildMint({
      collection: collection('manifold', { raw: { claimId: 'claim-3' } }),
      drop: drop('manifold', { raw: { signature: 'mintPublic(uint256)' } }),
      stage,
      wallet: WALLET,
      quantity: 1,
      ctx: context(reader({ probe: 'revert' })),
    });

    expect(prepared.description).toBe('manifold claim claim-3 × 1');
  });

  it('rejects when no mint function can be found', async () => {
    await expect(
      new ManifoldAdapter().buildMint({
        collection: collection('manifold'),
        drop: drop('manifold', { raw: {} }),
        stage,
        wallet: WALLET,
        quantity: 1,
        ctx: context(reader({ probe: 'revert' })),
      }),
    ).rejects.toThrow('No verified Manifold claim mint function is available');
  });
});

interface FakeAdapter {
  platform: 'seadrop' | 'generic';
  capability: 'verified' | 'experimental';
  supports: () => boolean;
  resolve: ReturnType<typeof vi.fn>;
  fetchDrop: ReturnType<typeof vi.fn>;
  buildMint: ReturnType<typeof vi.fn>;
}

const PREPARED: PreparedMint = {
  chainId: 1,
  to: CONTRACT,
  data: '0x1234',
  value: 1n,
  description: 'delegated',
};

function fakeAdapter(
  platform: 'seadrop' | 'generic',
  options: {
    resolved?: ResolvedCollection | null;
    drop?: NormalizedDrop | null;
    prepared?: PreparedMint;
  } = {},
): FakeAdapter {
  const resolved = options.resolved === undefined ? collection(platform) : options.resolved;
  const normalized =
    options.drop === undefined
      ? drop(platform, {
          stages: [
            { ...BASE_STAGE, index: 0, type: 'allowlist', label: 'Allowlist' },
            { ...BASE_STAGE, index: 1, type: 'public', label: 'Public' },
          ],
        })
      : options.drop;

  return {
    platform,
    capability: platform === 'seadrop' ? 'verified' : 'experimental',
    supports: () => true,
    resolve: vi.fn(async () => resolved),
    fetchDrop: vi.fn(async () => normalized),
    buildMint: vi.fn(async () => options.prepared ?? PREPARED),
  };
}

function openSeaArgs(stage: NormalizedStage = BASE_STAGE): MintBuildArgs {
  return {
    collection: collection('opensea', { chain: 'ethereum' }),
    drop: drop('opensea', {
      stages: [
        { ...BASE_STAGE, index: 0, type: 'allowlist', label: 'Allowlist' },
        { ...BASE_STAGE, index: 1, type: 'public', label: 'Public' },
      ],
    }),
    stage,
    wallet: WALLET,
    quantity: 2,
    ctx: context(reader()),
  };
}

describe('OpenSeaAdapter.buildMint', () => {
  it('delegates to SeaDrop and matches the on-chain stage by type', async () => {
    const seadrop = fakeAdapter('seadrop');
    const generic = fakeAdapter('generic');
    const adapter = new OpenSeaAdapter(
      undefined,
      seadrop as unknown as MintAdapter,
      generic as unknown as MintAdapter,
    );

    const prepared = await adapter.buildMint(openSeaArgs());

    expect(prepared).toBe(PREPARED);
    expect(seadrop.resolve).toHaveBeenCalledTimes(1);
    expect(seadrop.buildMint).toHaveBeenCalledTimes(1);
    expect(generic.resolve).not.toHaveBeenCalled();
    const delegated = seadrop.buildMint.mock.calls[0]![0] as MintBuildArgs;
    expect(delegated.stage).toMatchObject({ type: 'public', index: 1 });
  });

  it('matches by index when the requested type is absent', async () => {
    const seadrop = fakeAdapter('seadrop');
    const adapter = new OpenSeaAdapter(
      undefined,
      seadrop as unknown as MintAdapter,
      fakeAdapter('generic') as unknown as MintAdapter,
    );

    await adapter.buildMint(
      openSeaArgs({ ...BASE_STAGE, index: 0, type: 'signed', label: 'Signed' }),
    );

    const delegated = seadrop.buildMint.mock.calls[0]![0] as MintBuildArgs;
    expect(delegated.stage).toMatchObject({ type: 'allowlist', index: 0 });
  });

  it('falls back to the generic adapter when SeaDrop cannot resolve', async () => {
    const seadrop = fakeAdapter('seadrop', { resolved: null });
    const generic = fakeAdapter('generic');
    const adapter = new OpenSeaAdapter(
      undefined,
      seadrop as unknown as MintAdapter,
      generic as unknown as MintAdapter,
    );

    const prepared = await adapter.buildMint(openSeaArgs());

    expect(prepared).toBe(PREPARED);
    expect(seadrop.buildMint).not.toHaveBeenCalled();
    expect(generic.buildMint).toHaveBeenCalledTimes(1);
  });

  it('throws when neither underlying adapter can build', async () => {
    const adapter = new OpenSeaAdapter(
      undefined,
      fakeAdapter('seadrop', { resolved: null }) as unknown as MintAdapter,
      fakeAdapter('generic', { resolved: null }) as unknown as MintAdapter,
    );

    await expect(adapter.buildMint(openSeaArgs())).rejects.toThrow(
      'No supported mint implementation was found for contract',
    );
  });

  it('reports an unreachable chain instead of an unsupported contract', async () => {
    const adapter = new OpenSeaAdapter(
      undefined,
      fakeAdapter('seadrop', { resolved: null }) as unknown as MintAdapter,
      fakeAdapter('generic', { resolved: null }) as unknown as MintAdapter,
    );
    const args = openSeaArgs();
    args.ctx = {
      ...args.ctx,
      getReader: () => ({
        ...reader(),
        getBlockTimestamp: vi.fn(async () => {
          throw new Error('HTTP 525');
        }),
      }),
    };

    await expect(adapter.buildMint(args)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: expect.stringContaining('Could not read ethereum'),
      details: expect.objectContaining({ reason: 'HTTP 525' }),
    });
  });

  it('rejects an upcoming stage with a stage-specific error', async () => {
    const adapter = new OpenSeaAdapter();
    const stage = {
      ...BASE_STAGE,
      label: 'Collector Allowlist',
      startTime: new Date('2026-12-20T00:00:00Z'),
    };

    await expect(adapter.buildMint(openSeaArgs(stage))).rejects.toMatchObject({
      code: 'STAGE_NOT_OPEN',
      message: 'The Collector Allowlist mint stage has not started yet.',
    });
  });

  it('rejects an ended stage with a stage-specific error', async () => {
    const adapter = new OpenSeaAdapter();
    const stage = {
      ...BASE_STAGE,
      label: 'Public Sale',
      endTime: new Date('2026-12-01T00:00:00Z'),
    };

    await expect(adapter.buildMint(openSeaArgs(stage))).rejects.toMatchObject({
      code: 'STAGE_CLOSED',
      message: 'The Public Sale mint stage has ended.',
    });
  });

  it('explains insufficient funds', () => {
    const adapter = new OpenSeaAdapter();
    expect(adapter.explainError(new Error('insufficient funds for gas'))).toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    });
  });
});
