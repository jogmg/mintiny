import type { PublicClient } from 'viem';

export type GasPreset = 'low' | 'standard' | 'fast';

export interface MintTransaction {
  account: `0x${string}`;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
}

export type MintSimulationCode = 'SIMULATION_REVERTED' | 'INSUFFICIENT_FUNDS' | 'RPC_TIMEOUT';

export interface MintSimulationSuccess {
  ok: true;
  gasLimit: bigint;
  blockNumber?: bigint;
}

export interface MintSimulationFailure {
  ok: false;
  code: MintSimulationCode;
  message: string;
  retryable: boolean;
}

export type MintSimulationResult = MintSimulationSuccess | MintSimulationFailure;

export interface MintGasEstimate {
  preset: GasPreset;
  mode: 'eip1559' | 'legacy';
  gasLimit: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
  estimatedCostWei: bigint;
}

export interface MintFeeEstimateOptions {
  preset?: GasPreset;
  feeCeilingWei?: bigint;
}

export interface MintGasOptions extends MintFeeEstimateOptions {
  estimateBlockNumber?: boolean;
}

export async function simulateMintTransaction(
  client: PublicClient,
  transaction: MintTransaction,
  options: MintGasOptions = {},
): Promise<MintSimulationResult> {
  try {
    await client.call({
      account: transaction.account,
      to: transaction.to,
      data: transaction.data,
      value: transaction.value,
    });

    const gasLimit = await client.estimateGas({
      account: transaction.account,
      to: transaction.to,
      data: transaction.data,
      value: transaction.value,
    });

    let blockNumber: bigint | undefined;
    if (options.estimateBlockNumber) {
      const block = await client.getBlock({ blockTag: 'latest' });
      blockNumber = block.number;
    }

    return { ok: true, gasLimit, blockNumber };
  } catch (error) {
    return classifyMintSimulationError(error);
  }
}

export async function estimateMintGas(
  client: PublicClient,
  transaction: MintTransaction,
  options: MintFeeEstimateOptions = {},
): Promise<MintGasEstimate> {
  const gasLimit = await client.estimateGas({
    account: transaction.account,
    to: transaction.to,
    data: transaction.data,
    value: transaction.value,
  });

  const preset = options.preset ?? 'standard';
  const fees = await client.estimateFeesPerGas().catch(async () => ({
    gasPrice: await client.getGasPrice(),
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  }));

  if (fees.maxFeePerGas !== undefined && fees.maxPriorityFeePerGas !== undefined) {
    const multiplier = presetMultiplier(preset);
    const maxFeePerGas = scaleFee(fees.maxFeePerGas, multiplier);
    const maxPriorityFeePerGas = scaleFee(fees.maxPriorityFeePerGas, multiplier);

    if (options.feeCeilingWei !== undefined && maxFeePerGas > options.feeCeilingWei) {
      throw new MintFeeCeilingExceededError(maxFeePerGas, options.feeCeilingWei);
    }

    return {
      preset,
      mode: 'eip1559',
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
      estimatedCostWei: maxFeePerGas * gasLimit,
    };
  }

  const gasPrice = scaleFee(
    fees.gasPrice ?? (await client.getGasPrice()),
    presetMultiplier(preset),
  );
  if (options.feeCeilingWei !== undefined && gasPrice > options.feeCeilingWei) {
    throw new MintFeeCeilingExceededError(gasPrice, options.feeCeilingWei);
  }

  return {
    preset,
    mode: 'legacy',
    gasLimit,
    gasPrice,
    estimatedCostWei: gasPrice * gasLimit,
  };
}

export class MintFeeCeilingExceededError extends Error {
  constructor(
    readonly proposedFeeWei: bigint,
    readonly ceilingWei: bigint,
  ) {
    super(`Estimated fee ${proposedFeeWei} wei exceeds the ${ceilingWei} wei fee ceiling`);
    this.name = 'MintFeeCeilingExceededError';
  }
}

export function classifyMintSimulationError(error: unknown): MintSimulationFailure {
  const text = error instanceof Error ? error.message : String(error);
  const combined = `${text} ${String(error)}`;

  if (/insufficient funds|not enough funds|exceeds the balance/i.test(combined)) {
    return {
      ok: false,
      code: 'INSUFFICIENT_FUNDS',
      message: 'The wallet does not have enough native currency for this mint and its gas.',
      retryable: false,
    };
  }

  if (/timeout|timed out|socket hang up|network/i.test(combined)) {
    return {
      ok: false,
      code: 'RPC_TIMEOUT',
      message: 'The RPC did not respond in time. No transaction was broadcast.',
      retryable: true,
    };
  }

  const fallbackMessage =
    'The mint call reverted during simulation. The drop may be closed, sold out, or the wallet may have reached its mint limit. No transaction was sent.';
  const message =
    text && !/raw call arguments:|version:\s*viem@/i.test(text) ? text : fallbackMessage;

  return {
    ok: false,
    code: 'SIMULATION_REVERTED',
    message: message || fallbackMessage,
    retryable: false,
  };
}

function presetMultiplier(preset: GasPreset): bigint {
  if (preset === 'low') return 80n;
  if (preset === 'fast') return 125n;
  return 100n;
}

function scaleFee(fee: bigint, multiplier: bigint): bigint {
  return (fee * multiplier) / 100n;
}
