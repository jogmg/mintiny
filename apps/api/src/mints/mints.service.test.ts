import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MintFeeCeilingExceededError } from '@mintiny/chains';

const mocks = vi.hoisted(() => ({
  Drop: { findById: vi.fn() },
  NftCollection: { findById: vi.fn() },
  Stage: { findById: vi.fn() },
  Wallet: { findOne: vi.fn(), findById: vi.fn(), deleteOne: vi.fn(), updateOne: vi.fn() },
  Quote: {
    create: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  MintExecution: {
    create: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  registryFind: vi.fn(),
  createChainClient: vi.fn(),
  simulateMintTransaction: vi.fn(),
  estimateMintGas: vi.fn(),
  createWalletClient: vi.fn(),
  decryptSecret: vi.fn(),
}));

vi.mock('@mintiny/db', () => mocks);
vi.mock('@mintiny/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/adapters')>();
  return { ...actual, createDefaultRegistry: () => ({ find: mocks.registryFind }) };
});
vi.mock('@mintiny/chains', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/chains')>();
  return {
    ...actual,
    createChainClient: mocks.createChainClient,
    simulateMintTransaction: mocks.simulateMintTransaction,
    estimateMintGas: mocks.estimateMintGas,
  };
});
vi.mock('@mintiny/vault', () => ({ decryptSecret: mocks.decryptSecret }));
vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem')>();
  return { ...actual, createWalletClient: mocks.createWalletClient };
});

import { MintsService } from './mints.service';

let executionRecord: Record<string, unknown> | null = null;

function redis() {
  const values = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => (values.delete(key) ? 1 : 0)),
  } as never;
}

const stage = () => ({
  _id: 'stage_1',
  dropId: 'drop_1',
  index: 0,
  type: 'public',
  label: 'Public',
  priceWei: '1000000000000000',
  currency: { symbol: 'ETH', decimals: 18 },
  createdAt: new Date(),
  updatedAt: new Date(),
});

function quote(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'quote_1',
    userId: 'user_1',
    walletId: 'wallet_1',
    stageId: 'stage_1',
    quantity: 2,
    unitPriceWei: '1000000000000000',
    totalPriceWei: '2000000000000000',
    gasUnits: '100000',
    gasWei: '50000000000000',
    totalWei: '2050000000000000',
    currency: { symbol: 'ETH', decimals: 18 },
    protection: { mode: 'auto', baselineUnitWei: '1000000000000000' },
    simulationOk: true,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('MintsService quote lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    executionRecord = null;
  });

  it('retrieves an unexpired quote for its owner', async () => {
    mocks.Quote.findOne.mockReturnValue({ lean: vi.fn().mockResolvedValue(quote()) });
    mocks.Stage.findById.mockResolvedValue(stage());
    const service = new MintsService({} as never, redis());

    const result = await service.getQuote('user_1', 'quote_1');

    expect(result.quoteId).toBe('quote_1');
    expect(result.estimatedTotalWei).toBe('2050000000000000');
  });

  it('rejects an expired quote', async () => {
    mocks.Quote.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(quote({ expiresAt: new Date(Date.now() - 1000) })),
    });
    const service = new MintsService({} as never, redis());

    await expect(service.getQuote('user_1', 'quote_1')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('consumes a quote atomically and rejects a second use', async () => {
    const consumed = quote({ consumedAt: new Date() });
    mocks.Quote.findOneAndUpdate
      .mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(consumed) })
      .mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
    mocks.Quote.findById.mockReturnValue({ lean: vi.fn().mockResolvedValue(consumed) });
    const service = new MintsService({} as never, redis());

    await expect(service.consumeQuote('user_1', 'quote_1')).resolves.toMatchObject({
      _id: 'quote_1',
    });
    await expect(service.consumeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('MintsService approvals and sessions', () => {
  const walletAddress = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
  const contract = '0x1111111111111111111111111111111111111111' as const;
  const token = '0x2222222222222222222222222222222222222222' as const;
  const spender = '0x3333333333333333333333333333333333333333' as const;

  const env = () =>
    ({
      KMS_PROVIDER: 'local',
      MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
      RPC_TIMEOUT_MS: 15_000,
      MINT_CONCURRENCY: 2,
      IPFS_GATEWAYS: 'https://ipfs.io/ipfs/',
    }) as never;

  function setupQuote(
    options: {
      stageType?: string;
      platform?: string;
      approval?: { token: `0x${string}`; spender: `0x${string}`; amount: bigint };
      allowance?: bigint;
      balance?: bigint | 'error';
      logs?: unknown[];
    } = {},
  ) {
    mocks.Stage.findById.mockResolvedValue({
      _id: 'stage_1',
      dropId: 'drop_1',
      index: 0,
      type: options.stageType ?? 'public',
      label: 'Stage',
      priceWei: '0',
      currency: { symbol: 'ETH', decimals: 18 },
      raw: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mocks.Drop.findById.mockResolvedValue({
      _id: 'drop_1',
      collectionId: 'collection_1',
      platform: options.platform ?? 'generic',
      capability: 'verified',
    });
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'collection_1',
      chain: 'base',
      contract,
      platform: options.platform ?? 'generic',
      name: 'Test collection',
      verified: false,
      socials: {},
      capability: 'verified',
    });
    mocks.Wallet.findOne.mockResolvedValue({
      _id: 'wallet_1',
      userId: 'user_1',
      address: walletAddress,
      custody: 'generated',
      chainScope: [],
      keyVersion: 1,
    });

    const buildMint = vi.fn().mockResolvedValue({
      chainId: 8453,
      to: contract,
      data: '0x1234',
      value: 0n,
      description: 'test mint',
      ...(options.approval ? { approval: options.approval } : {}),
    });
    mocks.registryFind.mockReturnValue({ buildMint, explainError: vi.fn() });

    mocks.createChainClient.mockReturnValue({
      getLogs: vi.fn().mockResolvedValue(options.logs ?? []),
      readContract: vi.fn().mockResolvedValue(options.allowance ?? 0n),
      getBalance: vi.fn().mockImplementation(async () => {
        if (options.balance === 'error') throw new Error('rpc down');
        return options.balance ?? 10n ** 18n;
      }),
    });
    mocks.simulateMintTransaction.mockResolvedValue({ ok: true, gasLimit: 50_000n });
    mocks.estimateMintGas.mockResolvedValue({
      mode: 'legacy',
      gasLimit: 50_000n,
      gasPrice: 1n,
      estimatedCostWei: 50_000n,
    });
    mocks.Quote.create.mockImplementation(async (input: Record<string, unknown>) => ({
      _id: 'quote_new',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...input,
    }));

    return { buildMint };
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects an unfunded wallet before the quote is created', async () => {
    setupQuote({ balance: 0n });
    const service = new MintsService(env(), redis());

    await expect(
      service.createQuote('user_1', { stageId: 'stage_1', walletId: 'wallet_1', quantity: 1 }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
      message: expect.stringContaining('Top it up'),
    });
    expect(mocks.Quote.create).not.toHaveBeenCalled();
  });

  it('still quotes when the balance read fails', async () => {
    setupQuote({ balance: 'error' });
    const service = new MintsService(env(), redis());

    const result = await service.createQuote('user_1', {
      stageId: 'stage_1',
      walletId: 'wallet_1',
      quantity: 1,
    });

    expect(result.quoteId).toBe('quote_new');
  });

  it('simulates the approval and marks the quote when the allowance is insufficient', async () => {
    setupQuote({ approval: { token, spender, amount: 1000n }, allowance: 0n });
    const service = new MintsService(env(), redis());

    const result = await service.createQuote('user_1', {
      stageId: 'stage_1',
      walletId: 'wallet_1',
      quantity: 1,
    });

    expect(result.prepared?.approvalRequired).toBe(true);
    expect(result.prepared?.approval).toEqual({ token, spender, amount: '1000' });
    expect(mocks.simulateMintTransaction).toHaveBeenCalledOnce();
    expect(mocks.simulateMintTransaction.mock.calls[0]![1]).toMatchObject({ to: token, value: 0n });
    expect(mocks.estimateMintGas.mock.calls[0]![1]).toMatchObject({ to: token, value: 0n });
    const persisted = mocks.Quote.create.mock.calls[0]![0] as {
      prepared: { approvalRequired?: boolean; approval?: unknown };
    };
    expect(persisted.prepared.approvalRequired).toBe(true);
    expect(persisted.prepared.approval).toEqual({ token, spender, amount: '1000' });
  });

  it('skips the approval and simulates the mint when the allowance already covers it', async () => {
    setupQuote({ approval: { token, spender, amount: 1000n }, allowance: 1000n });
    const service = new MintsService(env(), redis());

    const result = await service.createQuote('user_1', {
      stageId: 'stage_1',
      walletId: 'wallet_1',
      quantity: 1,
    });

    expect(result.prepared?.approvalRequired).toBeUndefined();
    expect(mocks.simulateMintTransaction).toHaveBeenCalledOnce();
    expect(mocks.simulateMintTransaction.mock.calls[0]![1]).toMatchObject({ to: contract });
    expect(mocks.estimateMintGas.mock.calls[0]![1]).toMatchObject({ to: contract });
  });

  it('derives a SeaDrop allowlist session from the latest AllowListUpdated event', async () => {
    const payload = [{ address: walletAddress, proof: [] }];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify(payload),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { buildMint } = setupQuote({
      stageType: 'allowlist',
      platform: 'seadrop',
      logs: [{ args: { allowListURI: 'https://example.com/allowlist.json' } }],
    });
    const service = new MintsService(env(), redis());

    await service.createQuote('user_1', {
      stageId: 'stage_1',
      walletId: 'wallet_1',
      quantity: 1,
    });

    expect(fetchMock).toHaveBeenCalledWith('https://example.com/allowlist.json');
    expect(buildMint).toHaveBeenCalledWith(
      expect.objectContaining({ session: { platform: 'seadrop', raw: payload } }),
    );
  });

  it('rejects a quote whose approval simulation fails', async () => {
    setupQuote({ approval: { token, spender, amount: 1000n }, allowance: 0n });
    mocks.simulateMintTransaction.mockResolvedValue({
      ok: false,
      code: 'SIMULATION_REVERTED',
      message: 'approval reverted',
      retryable: false,
    });
    const service = new MintsService(env(), redis());

    await expect(
      service.createQuote('user_1', { stageId: 'stage_1', walletId: 'wallet_1', quantity: 1 }),
    ).rejects.toMatchObject({ code: 'SIMULATION_REVERTED' });
    expect(mocks.Quote.create).not.toHaveBeenCalled();
  });
});

describe('MintsService execution lifecycle', () => {
  const privateKey = `0x${'0'.repeat(63)}1`;
  const walletAddress = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
  const contract = '0x1111111111111111111111111111111111111111' as const;
  const token = '0x2222222222222222222222222222222222222222' as const;
  const spender = '0x3333333333333333333333333333333333333333' as const;
  const receipt = { status: 'success', blockNumber: 123n, gasUsed: 21_000n };

  beforeEach(() => {
    vi.resetAllMocks();
    executionRecord = null;
    mocks.Wallet.findById.mockResolvedValue(null);
    mocks.Wallet.deleteOne.mockResolvedValue({ deletedCount: 0 });
    mocks.Wallet.updateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  function setupExecution(
    stagePriceWei = '1000000000000000',
    options: {
      approval?: { token: `0x${string}`; spender: `0x${string}`; amount: bigint };
      allowance?: bigint;
    } = {},
  ) {
    mocks.Quote.findOneAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(
        quote({
          prepared: {
            chainId: 8453,
            to: contract,
            data: '0x1234',
            value: '2000000000000000',
            ...(options.approval
              ? {
                  approval: {
                    token: options.approval.token,
                    spender: options.approval.spender,
                    amount: options.approval.amount.toString(),
                  },
                }
              : {}),
          },
        }),
      ),
    });
    mocks.Drop.findById.mockResolvedValue({ _id: 'drop_1', collectionId: 'collection_1' });
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'collection_1',
      chain: 'base',
      contract,
    });
    mocks.Stage.findById.mockResolvedValue({ ...stage(), priceWei: stagePriceWei });
    mocks.Wallet.findOne.mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          _id: 'wallet_1',
          userId: 'user_1',
          address: walletAddress,
          custody: 'generated',
          chainScope: [],
          encryptedKey: 'encrypted-key',
          keyVersion: 1,
        }),
      }),
    });
    mocks.MintExecution.findOne.mockReturnValue({
      lean: vi.fn().mockImplementation(async () => executionRecord),
    });
    mocks.MintExecution.create.mockImplementation(async (input: Record<string, unknown>) => {
      executionRecord = { _id: 'execution_1', ...input };
      return executionRecord;
    });
    mocks.MintExecution.updateOne.mockImplementation(
      async (_filter: unknown, update: { $set: Record<string, unknown> }) => {
        if (executionRecord) Object.assign(executionRecord, update.$set);
        return { modifiedCount: 1 };
      },
    );
    mocks.createChainClient.mockReturnValue({
      readContract: vi.fn().mockResolvedValue(options.allowance ?? 0n),
      waitForTransactionReceipt: vi.fn().mockResolvedValue(receipt),
      getTransactionReceipt: vi.fn().mockResolvedValue(receipt),
    });
    mocks.simulateMintTransaction.mockResolvedValue({ ok: true, gasLimit: 30_000n });
    mocks.estimateMintGas.mockResolvedValue({
      mode: 'legacy',
      gasLimit: 30_000n,
      gasPrice: 1_000_000_000n,
      estimatedCostWei: 30_000_000_000_000n,
    });
    mocks.decryptSecret.mockReturnValue(privateKey);
    mocks.createWalletClient.mockReturnValue({
      sendTransaction: vi.fn().mockResolvedValue(`0x${'a'.repeat(64)}`),
    });
  }

  const env = () =>
    ({
      KMS_PROVIDER: 'local',
      MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
      RPC_TIMEOUT_MS: 15_000,
      MINT_CONCURRENCY: 2,
    }) as never;

  it('simulates, signs once, and stores the successful receipt', async () => {
    setupExecution();
    const service = new MintsService(env(), redis());

    const result = await service.executeQuote('user_1', 'quote_1');

    expect(result).toMatchObject({
      executionId: 'execution_1',
      quoteId: 'quote_1',
      status: 'confirmed',
      txHash: `0x${'a'.repeat(64)}`,
      blockNumber: 123,
      gasUsed: '21000',
    });
    expect(mocks.simulateMintTransaction).toHaveBeenCalledOnce();
    expect(mocks.decryptSecret).toHaveBeenCalledWith(
      'encrypted-key',
      env().MASTER_KEY,
      'wallet:wallet_1|user:user_1|v1',
    );
    expect(mocks.createWalletClient).toHaveBeenCalledOnce();
  });

  it('sends and confirms an ERC-20 approval before broadcasting the mint', async () => {
    setupExecution('1000000000000000', {
      approval: { token, spender, amount: 1000n },
      allowance: 0n,
    });
    const approvalHash = `0x${'b'.repeat(64)}`;
    const mintHash = `0x${'a'.repeat(64)}`;
    const sendTransaction = vi
      .fn()
      .mockResolvedValueOnce(approvalHash)
      .mockResolvedValueOnce(mintHash);
    mocks.createWalletClient.mockReturnValue({ sendTransaction });
    const service = new MintsService(env(), redis());

    const result = await service.executeQuote('user_1', 'quote_1');

    expect(result.txHash).toBe(mintHash);
    expect(mocks.simulateMintTransaction).toHaveBeenCalledTimes(2);
    expect(mocks.estimateMintGas).toHaveBeenCalledTimes(2);
    expect(sendTransaction).toHaveBeenCalledTimes(2);
    expect(sendTransaction.mock.calls[0]![0]).toMatchObject({ to: token, value: 0n });
    expect(sendTransaction.mock.calls[1]![0]).toMatchObject({ to: contract });
    expect(mocks.decryptSecret).toHaveBeenCalledOnce();
  });

  it('skips the approval when the allowance is already sufficient', async () => {
    setupExecution('1000000000000000', {
      approval: { token, spender, amount: 1000n },
      allowance: 1000n,
    });
    const sendTransaction = vi.fn().mockResolvedValue(`0x${'a'.repeat(64)}`);
    mocks.createWalletClient.mockReturnValue({ sendTransaction });
    const service = new MintsService(env(), redis());

    const result = await service.executeQuote('user_1', 'quote_1');

    expect(result.txHash).toBe(`0x${'a'.repeat(64)}`);
    expect(mocks.simulateMintTransaction).toHaveBeenCalledOnce();
    expect(mocks.simulateMintTransaction.mock.calls[0]![1]).toMatchObject({ to: contract });
    expect(sendTransaction).toHaveBeenCalledOnce();
    expect(mocks.createWalletClient).toHaveBeenCalledOnce();
  });

  it('returns the existing execution instead of broadcasting twice', async () => {
    setupExecution();
    const service = new MintsService(env(), redis());
    await service.executeQuote('user_1', 'quote_1');

    const second = await service.executeQuote('user_1', 'quote_1');

    expect(second.status).toBe('confirmed');
    expect(mocks.Quote.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(mocks.createWalletClient).toHaveBeenCalledOnce();
  });

  it('consumes and rejects a quote when the current price exceeds protection', async () => {
    setupExecution('2000000000000000');
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'PRICE_ABOVE_LIMIT',
    });
    expect(mocks.Quote.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(mocks.createWalletClient).not.toHaveBeenCalled();
    expect(executionRecord).toMatchObject({ status: 'failed', errorCode: 'PRICE_ABOVE_LIMIT' });
  });

  it('does not broadcast when execution-time simulation fails', async () => {
    setupExecution();
    mocks.simulateMintTransaction.mockResolvedValue({
      ok: false,
      code: 'SIMULATION_REVERTED',
      message: 'Mint would revert',
      retryable: false,
    });
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'SIMULATION_REVERTED',
    });
    expect(mocks.createWalletClient).not.toHaveBeenCalled();
    expect(executionRecord).toMatchObject({ status: 'failed', errorCode: 'SIMULATION_REVERTED' });
  });

  it('fans out across distinct wallets and isolates each quote result', async () => {
    mocks.Quote.find.mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        { _id: 'quote_a', walletId: 'wallet_a' },
        { _id: 'quote_b', walletId: 'wallet_b' },
      ]),
    });
    const service = new MintsService(env(), redis());
    vi.spyOn(service, 'executeQuote').mockImplementation(async (_userId, quoteId) => {
      if (quoteId === 'quote_b') throw new Error('RPC unavailable');
      return {
        executionId: 'execution_a',
        quoteId,
        walletId: 'wallet_a',
        chain: 'base',
        status: 'confirmed',
      };
    });

    const results = await service.executeQuotes('user_1', ['quote_a', 'quote_b']);

    expect(results).toEqual([
      {
        quoteId: 'quote_a',
        execution: {
          executionId: 'execution_a',
          quoteId: 'quote_a',
          walletId: 'wallet_a',
          chain: 'base',
          status: 'confirmed',
        },
      },
      {
        quoteId: 'quote_b',
        error: {
          code: 'MINT_EXECUTION_FAILED',
          message: 'Mint execution failed before broadcast',
        },
      },
    ]);
  });

  it('applies the configured fee ceiling when estimating execution gas', async () => {
    setupExecution();
    const service = new MintsService({ ...env(), MINT_FEE_CEILING_WEI: 123n } as never, redis());

    await service.executeQuote('user_1', 'quote_1');

    expect(mocks.estimateMintGas).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      feeCeilingWei: 123n,
    });
  });

  it('maps a fee-ceiling breach to FEE_ABOVE_LIMIT', async () => {
    setupExecution();
    mocks.estimateMintGas.mockRejectedValue(new MintFeeCeilingExceededError(200n, 100n));
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'FEE_ABOVE_LIMIT',
    });
    expect(mocks.createWalletClient).not.toHaveBeenCalled();
  });

  it('names an unfunded broadcast instead of a generic conflict', async () => {
    setupExecution();
    mocks.createWalletClient.mockReturnValue({
      sendTransaction: vi.fn().mockRejectedValue(
        Object.assign(
          new Error(
            'The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.',
          ),
          { name: 'InsufficientFundsError' },
        ),
      ),
    });
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
      message: expect.not.stringContaining('Create a new quote'),
    });
    expect(executionRecord).toMatchObject({
      status: 'failed',
      errorCode: 'INSUFFICIENT_FUNDS',
    });
  });

  it('keeps the underlying reason for an unrecognised broadcast failure', async () => {
    setupExecution();
    mocks.createWalletClient.mockReturnValue({
      sendTransaction: vi.fn().mockRejectedValue(new Error('kaboom from the node')),
    });
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('kaboom from the node'),
    });
  });

  it('reports a decrypt failure as an internal error, not a bad quote', async () => {
    setupExecution();
    mocks.decryptSecret.mockImplementation(() => {
      throw new Error('Unsupported state or unable to authenticate data');
    });
    const service = new MintsService(env(), redis());

    await expect(service.executeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: expect.stringContaining('signing key'),
    });
    expect(mocks.createWalletClient).not.toHaveBeenCalled();
  });

  it('records lastUsedAt when a vault mint is broadcast', async () => {
    setupExecution();
    const service = new MintsService(env(), redis());

    await service.executeQuote('user_1', 'quote_1');

    expect(mocks.Wallet.updateOne).toHaveBeenCalledWith(
      { _id: 'wallet_1', userId: 'user_1' },
      { $set: { lastUsedAt: expect.any(Date) } },
    );
  });

  it('burns a vault wallet after a confirmed mint when requested', async () => {
    setupExecution();
    mocks.Wallet.findById.mockResolvedValue({
      _id: 'wallet_1',
      userId: 'user_1',
      burnAfterMint: true,
      custody: 'generated',
    });
    const service = new MintsService(env(), redis());

    await service.executeQuote('user_1', 'quote_1');

    expect(mocks.Wallet.deleteOne).toHaveBeenCalledWith({
      _id: 'wallet_1',
      userId: 'user_1',
    });
  });

  it('schedules ephemeral burn-after-mint wallets for delayed cleanup', async () => {
    setupExecution();
    mocks.Wallet.findById.mockResolvedValue({
      _id: 'wallet_1',
      userId: 'user_1',
      burnAfterMint: true,
      ephemeral: true,
      custody: 'imported',
    });
    const service = new MintsService(env(), redis());

    await service.executeQuote('user_1', 'quote_1');

    expect(mocks.Wallet.deleteOne).not.toHaveBeenCalled();
    expect(mocks.Wallet.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'wallet_1', ephemeral: true }),
      { $set: { ephemeralExpiresAt: expect.any(Date) } },
    );
    const burnCall = mocks.Wallet.updateOne.mock.calls.find(
      ([, update]) => 'ephemeralExpiresAt' in ((update as { $set?: object }).$set ?? {}),
    );
    const deadline = (burnCall?.[1] as { $set: { ephemeralExpiresAt: Date } }).$set
      .ephemeralExpiresAt;
    expect(deadline.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
  });
});

describe('MintsService external broadcast', () => {
  const walletAddress = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
  const txHash = `0x${'b'.repeat(64)}`;
  const receipt = { status: 'success' as const, blockNumber: 456n, gasUsed: 30_000n };
  const prepared = {
    chainId: 8453,
    to: '0x1111111111111111111111111111111111111111' as const,
    data: '0x1234' as const,
    value: 2000000000000000n,
  };
  const token = '0x2222222222222222222222222222222222222222' as const;
  const spender = '0x3333333333333333333333333333333333333333' as const;

  const env = () =>
    ({
      KMS_PROVIDER: 'local',
      MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
      RPC_TIMEOUT_MS: 15_000,
      MINT_CONCURRENCY: 2,
    }) as never;

  beforeEach(() => {
    vi.resetAllMocks();
    executionRecord = null;
    mocks.Wallet.findById.mockResolvedValue(null);
    mocks.Wallet.deleteOne.mockResolvedValue({ deletedCount: 0 });
  });

  function setupExternal(
    transaction: Record<string, unknown>,
    preparedPatch: Record<string, unknown> = {},
    allowance = 0n,
  ) {
    mocks.Quote.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(
        quote({
          prepared: {
            chainId: prepared.chainId,
            to: prepared.to,
            data: prepared.data,
            value: prepared.value.toString(),
            ...preparedPatch,
          },
        }),
      ),
    });
    mocks.Quote.findOneAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(quote({ consumedAt: new Date() })),
    });
    mocks.Drop.findById.mockResolvedValue({ _id: 'drop_1', collectionId: 'collection_1' });
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'collection_1',
      chain: 'base',
      contract: prepared.to,
    });
    mocks.Stage.findById.mockResolvedValue(stage());
    mocks.Wallet.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: 'wallet_1',
        userId: 'user_1',
        address: walletAddress,
        custody: 'external',
        chainScope: [],
      }),
    });
    mocks.MintExecution.findOne.mockReturnValue({
      lean: vi.fn().mockImplementation(async () => executionRecord),
    });
    mocks.MintExecution.create.mockImplementation(async (input: Record<string, unknown>) => {
      executionRecord = { _id: 'execution_ext', ...input };
      return executionRecord;
    });
    mocks.MintExecution.updateOne.mockImplementation(
      async (_filter: unknown, update: { $set: Record<string, unknown> }) => {
        if (executionRecord) Object.assign(executionRecord, update.$set);
        return { modifiedCount: 1 };
      },
    );
    const getTransaction = vi.fn().mockResolvedValue(transaction);
    mocks.createChainClient.mockReturnValue({
      readContract: vi.fn().mockResolvedValue(allowance),
      getTransaction,
      waitForTransactionReceipt: vi.fn().mockResolvedValue(receipt),
      getTransactionReceipt: vi.fn().mockResolvedValue(receipt),
    });
    return getTransaction;
  }

  const validTransaction = {
    from: walletAddress,
    to: prepared.to,
    value: prepared.value,
    input: prepared.data,
    chainId: 8453,
  };

  it('accepts a transaction that matches the quote', async () => {
    setupExternal(validTransaction);
    const service = new MintsService(env(), redis());

    const result = await service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash });

    expect(result).toMatchObject({
      executionId: 'execution_ext',
      status: 'confirmed',
      txHash,
    });
    expect(mocks.Quote.findOneAndUpdate).toHaveBeenCalledOnce();
  });

  it('retries when the RPC has not indexed a just-broadcast transaction yet', async () => {
    const getTransaction = setupExternal(validTransaction);
    getTransaction.mockRejectedValueOnce(
      new Error('TransactionNotFoundError: Transaction with hash could not be found'),
    );
    const service = new MintsService(env(), redis());

    const result = await service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash });

    expect(result).toMatchObject({ status: 'confirmed', txHash });
    expect(getTransaction).toHaveBeenCalledTimes(2);
  });

  it('accepts the transaction once a receipt is available before transaction metadata is indexed', async () => {
    const getTransaction = setupExternal(validTransaction);
    getTransaction.mockRejectedValue(
      new Error('TransactionNotFoundError: Transaction with hash could not be found'),
    );
    const service = new MintsService(env(), redis());

    const result = await service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash });

    expect(result).toMatchObject({ status: 'confirmed', txHash });
    expect(mocks.Quote.findOneAndUpdate).toHaveBeenCalledOnce();
  });

  it('rejects a transaction sent to a different target without consuming the quote', async () => {
    setupExternal({
      ...validTransaction,
      to: '0x2222222222222222222222222222222222222222',
    });
    const service = new MintsService(env(), redis());

    await expect(
      service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(mocks.Quote.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.MintExecution.create).not.toHaveBeenCalled();
  });

  it('rejects a transaction with mismatched calldata without consuming the quote', async () => {
    setupExternal({ ...validTransaction, input: '0xdeadbeef' });
    const service = new MintsService(env(), redis());

    await expect(
      service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(mocks.Quote.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a transaction from a different sender', async () => {
    setupExternal({
      ...validTransaction,
      from: '0x3333333333333333333333333333333333333333',
    });
    const service = new MintsService(env(), redis());

    await expect(
      service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(mocks.Quote.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects an external mint while the quoted approval is still outstanding', async () => {
    setupExternal(validTransaction, {
      approval: { token, spender, amount: '1000' },
    });
    const service = new MintsService(env(), redis());

    await expect(
      service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('approval is still outstanding'),
    });
    expect(mocks.Quote.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.MintExecution.create).not.toHaveBeenCalled();
  });

  it('accepts an external mint once the quoted approval allowance is satisfied', async () => {
    setupExternal(validTransaction, { approval: { token, spender, amount: '1000' } }, 1000n);
    const service = new MintsService(env(), redis());

    const result = await service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash });

    expect(result).toMatchObject({ executionId: 'execution_ext', status: 'confirmed' });
    expect(mocks.Quote.findOneAndUpdate).toHaveBeenCalledOnce();
  });

  it('rejects a quote with malformed stored approval without consuming it', async () => {
    setupExternal(validTransaction, { approval: { token: 'not-an-address' } });
    const service = new MintsService(env(), redis());

    await expect(
      service.submitExternalMint('user_1', { quoteId: 'quote_1', txHash }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Quote approval is malformed' });
    expect(mocks.Quote.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
