import { describe, expect, it, vi } from 'vitest';
import { encodeErrorResult, type Abi, type PublicClient } from 'viem';
import {
  MintFeeCeilingExceededError,
  classifyBroadcastError,
  classifyMintSimulationError,
  errorReason,
  estimateMintGas,
  simulateMintTransaction,
  type MintTransaction,
} from './gas';

const transaction: MintTransaction = {
  account: '0x1111111111111111111111111111111111111111',
  to: '0x2222222222222222222222222222222222222222',
  data: '0x1234',
  value: 5n,
};

function mockClient(overrides: Record<string, unknown> = {}): PublicClient {
  return {
    call: vi.fn().mockResolvedValue({ data: '0x' }),
    estimateGas: vi.fn().mockResolvedValue(100_000n),
    getBlock: vi.fn().mockResolvedValue({ number: 123n }),
    estimateFeesPerGas: vi.fn().mockResolvedValue({
      maxFeePerGas: 20n,
      maxPriorityFeePerGas: 2n,
    }),
    getGasPrice: vi.fn().mockResolvedValue(10n),
    ...overrides,
  } as unknown as PublicClient;
}

describe('mint simulation', () => {
  it('simulates before estimating and returns the block number', async () => {
    const client = mockClient();
    const result = await simulateMintTransaction(client, transaction, {
      estimateBlockNumber: true,
    });

    expect(result).toEqual({ ok: true, gasLimit: 100_000n, blockNumber: 123n });
    expect(client.call).toHaveBeenCalledWith({
      account: transaction.account,
      to: transaction.to,
      data: transaction.data,
      value: transaction.value,
    });
  });

  it('blocks simulation reverts', async () => {
    const client = mockClient({ call: vi.fn().mockRejectedValue(new Error('execution reverted')) });
    const result = await simulateMintTransaction(client, transaction);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('SIMULATION_REVERTED');
      expect(result.retryable).toBe(false);
    }
    expect(client.estimateGas).not.toHaveBeenCalled();
  });

  it('classifies insufficient funds', () => {
    const result = classifyMintSimulationError(new Error('insufficient funds for transfer'));
    expect(result.code).toBe('INSUFFICIENT_FUNDS');
    expect(result.retryable).toBe(false);
  });

  it('classifies RPC timeouts as retryable', () => {
    const result = classifyMintSimulationError(new Error('network timeout'));
    expect(result.code).toBe('RPC_TIMEOUT');
    expect(result.retryable).toBe(true);
  });

  it('replaces raw unknown-revert dumps with actionable guidance', () => {
    const result = classifyMintSimulationError(
      new Error(
        'Execution reverted for an unknown reason. Raw Call Arguments: ... Version: viem@2',
      ),
    );

    expect(result.message).toContain('wallet may have reached its mint limit');
    expect(result.message).not.toContain('Raw Call Arguments');
  });

  it('classifies wallet limit reverts', () => {
    const result = classifyMintSimulationError(
      new Error('Execution reverted: wallet may have reached its mint limit'),
    );
    expect(result.code).toBe('WALLET_MINT_LIMIT_REACHED');
    expect(result.retryable).toBe(false);
  });

  it('classifies sold-out reverts', () => {
    const result = classifyMintSimulationError(new Error('sold out'));
    expect(result.code).toBe('MINT_SOLD_OUT');
    expect(result.retryable).toBe(false);
  });

  it('classifies wallet mint-limit revert messages', () => {
    const result = classifyMintSimulationError(
      new Error('ExceededMaxMintPerWallet: this wallet cannot mint more'),
    );

    expect(result.code).toBe('WALLET_MINT_LIMIT_REACHED');
    expect(result.message).toContain('maximum number');
  });

  it('classifies sold-out revert messages', () => {
    const result = classifyMintSimulationError(new Error('ExceededMaxSupply'));

    expect(result.code).toBe('MINT_SOLD_OUT');
  });

  it('decodes known SeaDrop custom revert data', () => {
    const abi: Abi = [{ type: 'error', name: 'ExceededMaxMintPerWallet', inputs: [] }];
    const data = encodeErrorResult({ abi, errorName: 'ExceededMaxMintPerWallet' });
    const error = Object.assign(new Error('execution reverted'), { data });

    const result = classifyMintSimulationError(error);

    expect(result.code).toBe('WALLET_MINT_LIMIT_REACHED');
    expect(result.details?.revert).toBe('ExceededMaxMintPerWallet');
  });
});

describe('broadcast error classification', () => {
  it('names an unfunded wallet', () => {
    const error = Object.assign(
      new Error('The total cost of executing this transaction exceeds the balance of the account.'),
      { name: 'InsufficientFundsError' },
    );

    expect(classifyBroadcastError(error)).toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
      retryable: false,
    });
  });

  it('finds the cause inside a wrapped error chain', () => {
    const cause = Object.assign(new Error('insufficient funds for gas * price + value'), {
      name: 'InsufficientFundsError',
    });
    const error = Object.assign(new Error('Failed to send transaction'), {
      name: 'TransactionExecutionError',
      cause,
    });

    expect(classifyBroadcastError(error)?.code).toBe('INSUFFICIENT_FUNDS');
  });

  it('treats a stale nonce as retryable', () => {
    const error = Object.assign(new Error('nonce too low'), {
      name: 'NonceTooLowError',
    });

    expect(classifyBroadcastError(error)).toMatchObject({
      code: 'NONCE_CONFLICT',
      retryable: true,
    });
  });

  it('marks fee movement as retryable', () => {
    const error = new Error('replacement transaction underpriced');

    expect(classifyBroadcastError(error)).toMatchObject({ retryable: true });
  });

  it('does not treat an RPC timeout as a permanent failure', () => {
    const error = Object.assign(new Error('The request took too long to respond.'), {
      name: 'TimeoutError',
    });

    expect(classifyBroadcastError(error)).toMatchObject({
      code: 'RPC_TIMEOUT',
      retryable: true,
    });
  });

  it('reuses the simulation guidance for a send-time revert', () => {
    const error = new Error('Execution reverted: sold out');

    expect(classifyBroadcastError(error)).toMatchObject({
      code: 'SIMULATION_REVERTED',
      retryable: false,
    });
  });

  it('returns undefined for errors it cannot name', () => {
    expect(classifyBroadcastError(new Error('kaboom'))).toBeUndefined();
  });

  it('collapses long error text into one readable line', () => {
    const reason = errorReason(new Error(`line one\n\nline two ${'x'.repeat(400)}`));

    expect(reason).toContain('line one line two');
    expect(reason).not.toContain('\n');
    expect(reason.length).toBeLessThanOrEqual(240);
  });
});

describe('mint gas estimation', () => {
  it('estimates EIP-1559 fees and applies the preset', async () => {
    const client = mockClient();
    const result = await estimateMintGas(client, transaction, { preset: 'fast' });

    expect(result.mode).toBe('eip1559');
    expect(result.gasLimit).toBe(100_000n);
    expect(result.maxFeePerGas).toBe(25n);
    expect(result.maxPriorityFeePerGas).toBe(2n);
    expect(result.estimatedCostWei).toBe(2_500_000n);
  });

  it('falls back to legacy gas pricing', async () => {
    const client = mockClient({
      estimateFeesPerGas: vi.fn().mockRejectedValue(new Error('unsupported')),
    });
    const result = await estimateMintGas(client, transaction, { preset: 'low' });

    expect(result.mode).toBe('legacy');
    expect(result.gasPrice).toBe(8n);
    expect(result.estimatedCostWei).toBe(800_000n);
  });

  it('aborts at the configured fee ceiling', async () => {
    const client = mockClient();

    await expect(
      estimateMintGas(client, transaction, { feeCeilingWei: 10n }),
    ).rejects.toBeInstanceOf(MintFeeCeilingExceededError);
  });
});
