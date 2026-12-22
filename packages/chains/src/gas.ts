import { decodeErrorResult, type PublicClient } from 'viem';

export type GasPreset = 'low' | 'standard' | 'fast' | 'aggressive';

export const GAS_PRESETS: readonly GasPreset[] = ['low', 'standard', 'fast', 'aggressive'];

export interface MintTransaction {
  account: `0x${string}`;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
}

export type MintSimulationCode =
  | 'SIMULATION_REVERTED'
  | 'INSUFFICIENT_FUNDS'
  | 'RATE_LIMITED'
  | 'RPC_TIMEOUT'
  | 'STAGE_NOT_OPEN'
  | 'STAGE_CLOSED'
  | 'MINT_SOLD_OUT'
  | 'WALLET_MINT_LIMIT_REACHED'
  | 'ALLOWLIST_NOT_ELIGIBLE';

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
  details?: Record<string, unknown>;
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

export interface GasFeeEstimate {
  preset: GasPreset;
  mode: 'eip1559' | 'legacy';
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
  /** All-in fee per unit of gas used to price a mint at this preset. */
  feePerGas: bigint;
}

export interface GasPresetClient {
  estimateFeesPerGas: PublicClient['estimateFeesPerGas'];
  getGasPrice: PublicClient['getGasPrice'];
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
  const fees = await readBaseFees(client);

  if (fees.maxFeePerGas !== undefined && fees.maxPriorityFeePerGas !== undefined) {
    const { maxFeePerGas, maxPriorityFeePerGas } = scaleEip1559Fees(
      fees.maxFeePerGas,
      fees.maxPriorityFeePerGas,
      preset,
    );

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

/**
 * Read the network fee for every preset without a transaction. The UI uses
 * these to label gas choices in gwei and to explain how each choice scales the
 * network estimate.
 */
export async function estimateGasFeePresets(
  client: GasPresetClient,
  options: Pick<MintFeeEstimateOptions, 'feeCeilingWei'> = {},
): Promise<GasFeeEstimate[]> {
  const fees = await readBaseFees(client);

  return GAS_PRESETS.map((preset) => {
    if (fees.maxFeePerGas !== undefined && fees.maxPriorityFeePerGas !== undefined) {
      const { maxFeePerGas, maxPriorityFeePerGas } = scaleEip1559Fees(
        fees.maxFeePerGas,
        fees.maxPriorityFeePerGas,
        preset,
      );
      if (options.feeCeilingWei !== undefined && maxFeePerGas > options.feeCeilingWei) {
        throw new MintFeeCeilingExceededError(maxFeePerGas, options.feeCeilingWei);
      }
      return {
        preset,
        mode: 'eip1559' as const,
        maxFeePerGas,
        maxPriorityFeePerGas,
        feePerGas: maxFeePerGas,
      };
    }

    const baseGasPrice = fees.gasPrice ?? 0n;
    const gasPrice = scaleFee(baseGasPrice, presetMultiplier(preset));
    if (options.feeCeilingWei !== undefined && gasPrice > options.feeCeilingWei) {
      throw new MintFeeCeilingExceededError(gasPrice, options.feeCeilingWei);
    }
    return {
      preset,
      mode: 'legacy' as const,
      gasPrice,
      feePerGas: gasPrice,
    };
  });
}

async function readBaseFees(
  client: Pick<GasPresetClient, 'estimateFeesPerGas' | 'getGasPrice'>,
): Promise<{
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
}> {
  return client.estimateFeesPerGas().catch(async () => ({
    gasPrice: await client.getGasPrice(),
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  }));
}

function scaleEip1559Fees(
  baseMaxFeePerGas: bigint,
  baseMaxPriorityFeePerGas: bigint,
  preset: GasPreset,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const multiplier = presetMultiplier(preset);
  return {
    maxFeePerGas: scaleFee(baseMaxFeePerGas, multiplier),
    maxPriorityFeePerGas: scaleFee(baseMaxPriorityFeePerGas, multiplier),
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

  const decodedName = decodeKnownRevertName(error);
  const classifiedText = `${decodedName ?? ''} ${combined}`;

  if (
    /MintingNotStarted|MintNotStarted|PublicSaleMintNotActive|SaleNotActive/i.test(classifiedText)
  ) {
    return {
      ok: false,
      code: 'STAGE_NOT_OPEN',
      message: 'The mint stage is not open yet.',
      retryable: true,
      details: { revert: decodedName },
    };
  }

  if (/MintingEnded|MintEnded|PublicSaleMintEnded|SaleEnded/i.test(classifiedText)) {
    return {
      ok: false,
      code: 'STAGE_CLOSED',
      message: 'The mint stage has ended.',
      retryable: false,
      details: { revert: decodedName },
    };
  }

  if (
    /ExceededMaxSupply|MaxSupplyExceeded|SoldOut|sold out|supply.*exhausted|MaxSupply/i.test(
      classifiedText,
    )
  ) {
    return {
      ok: false,
      code: 'MINT_SOLD_OUT',
      message: 'The mint is sold out or there is not enough remaining supply.',
      retryable: false,
      details: { revert: decodedName },
    };
  }

  if (
    /ExceededMaxMintPerWallet|MaxMintPerWallet|MintLimitReached|WalletMintLimit|MinterLimit|wallet.*mint.*limit|mint.*limit.*wallet|reached.*mint limit/i.test(
      classifiedText,
    )
  ) {
    return {
      ok: false,
      code: 'WALLET_MINT_LIMIT_REACHED',
      message: 'This wallet has reached the maximum number of NFTs allowed for this mint.',
      retryable: false,
      details: { revert: decodedName },
    };
  }

  if (/InvalidProof|NotInAllowlist|NotAllowlisted|Allowlist|Merkle/i.test(classifiedText)) {
    return {
      ok: false,
      code: 'ALLOWLIST_NOT_ELIGIBLE',
      message: 'This wallet is not eligible for the mint stage.',
      retryable: false,
      details: { revert: decodedName },
    };
  }

  if (isRateLimitError(combined)) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      message:
        'The public RPC is rate-limiting requests right now. Wait a moment and try again. No transaction was sent.',
      retryable: true,
    };
  }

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

export type MintBroadcastCode =
  | 'INSUFFICIENT_FUNDS'
  | 'NONCE_CONFLICT'
  | 'RATE_LIMITED'
  | 'RPC_TIMEOUT'
  | 'SIMULATION_REVERTED'
  | 'CONFLICT';

export interface MintBroadcastFailure {
  code: MintBroadcastCode;
  message: string;
  retryable: boolean;
  /** Collapsed original message, for logs and support details. */
  reason: string;
}

const MAX_REASON_LENGTH = 240;

/**
 * Flatten viem's wrapped error chain into the error names and messages it
 * exposes, so callers do not have to walk `cause` themselves.
 */
function errorFacts(error: unknown): { names: string[]; text: string } {
  const names: string[] = [];
  const text: string[] = [];
  let current: unknown = error;

  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    const candidate = current as {
      name?: unknown;
      message?: unknown;
      shortMessage?: unknown;
      details?: unknown;
      cause?: unknown;
    };
    if (typeof candidate.name === 'string' && candidate.name !== 'Error') {
      names.push(candidate.name);
    }
    for (const value of [candidate.shortMessage, candidate.message, candidate.details]) {
      if (typeof value === 'string' && value.trim() !== '') text.push(value);
    }
    current = candidate.cause;
  }

  if (typeof error === 'string') text.push(error);
  return { names, text: text.join(' ') };
}

/** Collapse a long RPC message into one readable line for logs and job errors. */
export function errorReason(error: unknown): string {
  const collapsed = errorFacts(error).text.replace(/\s+/g, ' ').trim();
  if (collapsed === '') return 'Unknown error';
  return collapsed.length > MAX_REASON_LENGTH
    ? `${collapsed.slice(0, MAX_REASON_LENGTH - 1)}…`
    : collapsed;
}

/**
 * Name a failure that happened while signing or broadcasting a mint.
 *
 * Signing and broadcasting raise framework errors, so without this the caller
 * can only report a generic failure and the real cause (no gas, stale nonce,
 * RPC timeout) is lost. Returns `undefined` for anything unrecognised so the
 * caller can fall back to a generic message that still includes `errorReason`.
 */
function isRateLimitError(text: string): boolean {
  return /\b429\b|too many requests|rate.?limit|compute units per second|exceeded.*capacity/i.test(
    text,
  );
}

export function classifyBroadcastError(error: unknown): MintBroadcastFailure | undefined {
  const { names, text } = errorFacts(error);
  const reason = errorReason(error);
  const named = (name: string) => names.includes(name);

  if (
    named('InsufficientFundsError') ||
    /insufficient funds|exceeds the balance|not enough funds/i.test(text)
  ) {
    return {
      code: 'INSUFFICIENT_FUNDS',
      message: 'The wallet does not have enough native currency for this mint and its gas.',
      retryable: false,
      reason,
    };
  }

  if (
    named('ExecutionRevertedError') ||
    named('CallExecutionError') ||
    /execution reverted|reverted with/i.test(text)
  ) {
    return {
      code: 'SIMULATION_REVERTED',
      message: classifyMintSimulationError(error).message,
      retryable: false,
      reason,
    };
  }

  if (
    named('NonceTooLowError') ||
    named('NonceMaxValueError') ||
    named('NonceMismatchError') ||
    /nonce too low|invalid nonce|nonce.*(already|has been) used/i.test(text)
  ) {
    return {
      code: 'NONCE_CONFLICT',
      message:
        'The wallet nonce changed before the mint was broadcast, usually because another transaction is still pending. Wait for it to confirm and retry.',
      retryable: true,
      reason,
    };
  }

  if (
    named('ReplacementUnderpricedError') ||
    named('FeeCapTooLowError') ||
    /replacement transaction underpriced|transaction underpriced|less than block base fee|fee cap/i.test(
      text,
    )
  ) {
    return {
      code: 'CONFLICT',
      message:
        'Network fees changed before the mint was broadcast. Retry to rebuild the transaction with current fees.',
      retryable: true,
      reason,
    };
  }

  if (isRateLimitError(text)) {
    return {
      code: 'RATE_LIMITED',
      message:
        'The public RPC is rate-limiting requests right now. Wait a moment and try again. No transaction was sent.',
      retryable: true,
      reason,
    };
  }

  if (
    named('TimeoutError') ||
    named('HttpRequestError') ||
    named('WebSocketRequestError') ||
    /timed out|timeout|socket hang up|fetch failed|econnreset|http request failed/i.test(text)
  ) {
    return {
      code: 'RPC_TIMEOUT',
      message:
        'The RPC did not confirm the broadcast in time. Check the wallet activity before retrying; the transaction may still be pending.',
      retryable: true,
      reason,
    };
  }

  return undefined;
}

const KNOWN_MINT_REVERT_ABI = [
  { type: 'error', name: 'MintQuantityCannotBeZero', inputs: [] },
  { type: 'error', name: 'MintNotStarted', inputs: [] },
  { type: 'error', name: 'MintingNotStarted', inputs: [] },
  { type: 'error', name: 'MintEnded', inputs: [] },
  { type: 'error', name: 'MintingEnded', inputs: [] },
  { type: 'error', name: 'PublicSaleMintNotActive', inputs: [] },
  { type: 'error', name: 'PublicSaleMintEnded', inputs: [] },
  { type: 'error', name: 'ExceededMaxSupply', inputs: [] },
  { type: 'error', name: 'MaxSupplyExceeded', inputs: [] },
  { type: 'error', name: 'ExceededMaxMintPerWallet', inputs: [] },
  { type: 'error', name: 'MintLimitReached', inputs: [] },
  { type: 'error', name: 'InvalidProof', inputs: [] },
  { type: 'error', name: 'NotInAllowlist', inputs: [] },
  { type: 'error', name: 'OnlyAllowlisted', inputs: [] },
] as const;

function revertData(error: unknown): `0x${string}` | undefined {
  if (!error || typeof error !== 'object') return undefined;

  const candidates = [
    (error as { data?: unknown }).data,
    (error as { cause?: { data?: unknown } }).cause?.data,
    (error as { cause?: { cause?: { data?: unknown } } }).cause?.cause?.data,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && /^0x[0-9a-fA-F]*$/.test(candidate)) {
      return candidate as `0x${string}`;
    }
  }
  return undefined;
}

function decodeKnownRevertName(error: unknown): string | undefined {
  const data = revertData(error);
  if (!data) return undefined;
  try {
    const decoded = decodeErrorResult({ abi: KNOWN_MINT_REVERT_ABI, data });
    return decoded.errorName;
  } catch {
    return undefined;
  }
}

function presetMultiplier(preset: GasPreset): bigint {
  if (preset === 'low') return 80n;
  if (preset === 'fast') return 125n;
  if (preset === 'aggressive') return 150n;
  return 100n;
}

function scaleFee(fee: bigint, multiplier: bigint): bigint {
  return (fee * multiplier) / 100n;
}
