import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  parseAbiItem,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createDefaultRegistry,
  createViemReader,
  fetchAllowlistPayload,
  readSeadropMintStats,
  readSeadropPublicDrop,
  SEADROP_STANDARD_ADDRESS,
  type AdapterContext,
  type ChainReader,
  type NormalizedDrop,
  type Platform,
  type PlatformSession,
  type ResolvedCollection,
} from '@mintiny/adapters';
import {
  createChainClient,
  classifyBroadcastError,
  errorReason,
  estimateMintGas,
  explorerTxUrl,
  formatNativeAmount,
  getChain,
  isChainKey,
  MintFeeCeilingExceededError,
  resolveRpcUrl,
  simulateMintTransaction,
  type ChainKey,
  type RpcConfig,
} from '@mintiny/chains';
import type { Env } from '@mintiny/config';
import {
  AppError,
  assertPriceProtection,
  createPriceProtection,
  type PriceProtection,
} from '@mintiny/core';
import {
  Drop,
  MintExecution,
  NftCollection,
  Quote,
  Stage,
  Wallet,
  type DropDoc,
  type MintExecutionDoc,
  type NftCollectionDoc,
  type QuoteDoc,
  type StageDoc,
  type WalletDoc,
} from '@mintiny/db';
import { createKmsProvider, decryptSecret } from '@mintiny/vault';
import type IORedis from 'ioredis';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';
import type { CreateQuoteInput, SubmitExternalMintInput } from './mints.schemas';

const QUOTE_TTL_SECONDS = 60;
const ALLOWLIST_CACHE_TTL_SECONDS = 5 * 60;
/** Imported burn-after-mint keys are kept for 24 hours after the last run. */
export const EPHEMERAL_WALLET_RETENTION_MS = 24 * 60 * 60 * 1000;
const ALLOWLIST_UPDATED_EVENT = parseAbiItem(
  'event AllowListUpdated(address indexed nftContract, string allowListURI)',
);

export interface MintQuoteView {
  quoteId: string;
  stage: { id: string; type: string; label: string };
  quantity: number;
  unitPriceWei: string;
  totalPriceWei: string;
  estimatedGasUnits: string;
  estimatedGasWei: string;
  estimatedTotalWei: string;
  currency: { symbol: string; address?: string; decimals: number };
  protection: unknown;
  simulation: { ok: true };
  expiresAt: string;
  prepared?: {
    chainId: number;
    to: `0x${string}`;
    data: `0x${string}`;
    value: string;
    approvalRequired?: boolean;
    approval?: { token: `0x${string}`; spender: `0x${string}`; amount: string };
  };
}

export interface MintExecutionView {
  executionId: string;
  quoteId: string;
  walletId: string;
  chain: string;
  status: MintExecutionDoc['status'];
  txHash?: string;
  explorer?: string;
  blockNumber?: number;
  gasUsed?: string;
  errorCode?: string;
  errorMessage?: string;
}

export type MintBatchItem =
  | { quoteId: string; execution: MintExecutionView }
  | { quoteId: string; error: { code: string; message: string } };

interface StoredPreparedMint {
  chainId: number;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  approval?: { token: `0x${string}`; spender: `0x${string}`; amount: bigint };
}

interface ExternalTransaction {
  from?: string;
  to?: string | null;
  value?: bigint;
  input?: string;
  chainId?: number | null;
}

interface ReceiptOnlyExternalTransaction {
  receiptOnly: true;
}

@Injectable()
export class MintsService {
  private readonly logger = new Logger('MintsService');
  private readonly registry = createDefaultRegistry();
  private readonly readers = new Map<string, ChainReader>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async createQuote(
    userId: string,
    input: CreateQuoteInput,
    options: { ttlSeconds?: number } = {},
  ): Promise<MintQuoteView> {
    const ttlSeconds = Math.max(1, Math.floor(options.ttlSeconds ?? QUOTE_TTL_SECONDS));
    const {
      stage,
      chain,
      wallet,
      prepared,
      unitPriceWei,
      protection,
      client,
      gasTransaction,
      approvalRequired,
    } = await this.prepareMint(userId, input);

    const gas = await this.estimateGasOrThrow(client, gasTransaction, input.gasPreset);

    // Simulation does not charge gas, so a wallet with no native currency still
    // simulates cleanly and only fails once the mint is broadcast. Check the
    // native balance here so the user gets top-up guidance before scheduling.
    await this.assertNativeBalance(
      client,
      wallet.address,
      prepared.value + gas.estimatedCostWei,
      chain,
    );

    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const quote = await Quote.create({
      userId,
      walletId: wallet._id,
      stageId: stage._id,
      quantity: input.quantity,
      unitPriceWei,
      totalPriceWei: (BigInt(unitPriceWei) * BigInt(input.quantity)).toString(),
      gasUnits: gas.gasLimit.toString(),
      gasWei: gas.estimatedCostWei.toString(),
      totalWei: (gas.estimatedCostWei + prepared.value).toString(),
      currency: stage.currency,
      protection,
      prepared: {
        chainId: prepared.chainId,
        to: prepared.to,
        data: prepared.data,
        value: prepared.value.toString(),
        ...(prepared.gasLimit ? { gasLimit: prepared.gasLimit.toString() } : {}),
        ...(approvalRequired ? { approvalRequired: true } : {}),
        ...(prepared.approval
          ? {
              approval: {
                token: prepared.approval.token,
                spender: prepared.approval.spender,
                amount: prepared.approval.amount.toString(),
              },
            }
          : {}),
        description: prepared.description,
      },
      simulationOk: true,
      expiresAt,
    });

    await this.redis.set(
      `quote:v1:${quote._id}`,
      JSON.stringify({ quoteId: quote._id, userId }),
      'EX',
      ttlSeconds,
    );
    return this.quoteView(quote, stage);
  }

  /**
   * Resolve the wallet, adapter and simulation for a mint without persisting a
   * quote. `createQuote` and the pre-schedule funding estimate share this so a
   * preview sees exactly the transaction the job will sign.
   */
  private async prepareMint(userId: string, input: CreateQuoteInput) {
    const protectionInput = input.protection ?? { mode: 'auto' as const };

    const stage = await Stage.findById(input.stageId);
    if (!stage)
      throw new AppError('NOT_FOUND', 'Mint stage not found', {
        details: { stageId: input.stageId },
      });

    const drop = await Drop.findById(stage.dropId);
    if (!drop) throw new AppError('NOT_FOUND', 'Mint drop not found');

    const collection = await NftCollection.findById(drop.collectionId);
    if (!collection) throw new AppError('NOT_FOUND', 'Mint collection not found');

    const wallet = await Wallet.findOne({ _id: input.walletId, userId });
    if (!wallet)
      throw new AppError('NOT_FOUND', 'Wallet not found', {
        details: { walletId: input.walletId },
      });

    const chain = collection.chain;
    if (!isChainKey(chain)) {
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${chain}"`);
    }

    const adapter = this.registry.find(drop.platform as never);
    if (!adapter) {
      throw new AppError(
        'UNSUPPORTED_PLATFORM',
        `No mint adapter is available for ${drop.platform}`,
      );
    }

    const resolved = this.resolvedCollection(collection);
    const normalizedDrop = this.normalizedDrop(drop, stage, await this.stageQuery(stage));
    const ctx = this.context();
    const session = await this.sessionFor(
      chain,
      drop.platform,
      stage,
      collection.contract as `0x${string}`,
    );

    let prepared;
    try {
      prepared = await adapter.buildMint?.({
        collection: resolved,
        drop: normalizedDrop,
        stage: normalizedDrop.stages.find((item) => item.index === stage.index)!,
        wallet: wallet.address as `0x${string}`,
        quantity: input.quantity,
        ctx,
        ...(session ? { session } : {}),
      });
    } catch (error) {
      const explanation = adapter.explainError?.(error);
      if (explanation) {
        throw new AppError(explanation.code, explanation.message, {
          retryable: explanation.retryable,
          ...(explanation.details ? { details: explanation.details } : {}),
          cause: error,
        });
      }
      throw new AppError(
        'SIMULATION_REVERTED',
        error instanceof Error ? error.message : 'Mint preparation failed',
      );
    }

    if (!prepared) {
      throw new AppError('SIMULATION_REVERTED', 'This adapter cannot build a mint transaction');
    }

    if (drop.platform === 'seadrop' && stage.type === 'public') {
      await this.preflightSeadropMint(collection, stage, wallet.address, input.quantity);
    }

    const unitPriceWei = stage.priceWei;
    const protection =
      protectionInput.mode === 'auto'
        ? createPriceProtection('auto', { baselineUnitWei: unitPriceWei })
        : createPriceProtection(protectionInput.mode, {
            maxUnitWei: 'maxUnitWei' in protectionInput ? protectionInput.maxUnitWei : undefined,
            maxTotalWei: 'maxTotalWei' in protectionInput ? protectionInput.maxTotalWei : undefined,
          });

    assertPriceProtection({
      protection,
      quantity: input.quantity,
      unitPriceWei,
      actualValueWei: prepared.value,
    });

    const client = createChainClient(chain, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 1,
    });
    const mintTransaction = {
      account: wallet.address as `0x${string}`,
      to: prepared.to,
      data: prepared.data,
      value: prepared.value,
    };

    let approvalRequired = false;
    let simulation: Awaited<ReturnType<typeof simulateMintTransaction>>;
    if (prepared.approval) {
      const satisfied = await this.approvalSatisfied(
        client,
        wallet.address as `0x${string}`,
        prepared.approval,
      );
      if (satisfied) {
        simulation = await simulateMintTransaction(client, mintTransaction, {
          estimateBlockNumber: true,
        });
      } else {
        // The mint cannot be simulated before the allowance exists, so the
        // preflight validates the exact approval transaction instead.
        approvalRequired = true;
        simulation = await simulateMintTransaction(
          client,
          { account: wallet.address as `0x${string}`, ...this.approveCall(prepared.approval) },
          {},
        );
        if (!simulation.ok) {
          throw new AppError(
            simulation.code,
            `The ERC-20 approval would fail: ${simulation.message}`,
            {
              retryable: simulation.retryable,
              ...(simulation.details ? { details: simulation.details } : {}),
            },
          );
        }
      }
    } else {
      simulation = await simulateMintTransaction(client, mintTransaction, {
        estimateBlockNumber: true,
      });
    }

    if (!simulation.ok) {
      const code = simulation.code;
      throw new AppError(code, simulation.message, {
        retryable: simulation.retryable,
        ...(simulation.details ? { details: simulation.details } : {}),
      });
    }

    const gasTransaction =
      approvalRequired && prepared.approval
        ? { account: wallet.address as `0x${string}`, ...this.approveCall(prepared.approval) }
        : mintTransaction;

    return {
      stage,
      chain,
      collection,
      wallet,
      prepared,
      unitPriceWei,
      protection,
      client,
      gasTransaction,
      approvalRequired,
    };
  }

  private async estimateGasOrThrow(
    client: ReturnType<typeof createChainClient>,
    gasTransaction: {
      account: `0x${string}`;
      to: `0x${string}`;
      data: `0x${string}`;
      value: bigint;
    },
    preset: CreateQuoteInput['gasPreset'],
  ): Promise<Awaited<ReturnType<typeof estimateMintGas>>> {
    const feeCeilingWei = this.env.MINT_FEE_CEILING_WEI;
    try {
      return await estimateMintGas(client, gasTransaction, {
        preset: preset ?? 'standard',
        ...(feeCeilingWei !== undefined ? { feeCeilingWei } : {}),
      });
    } catch (error) {
      this.throwGasError(error);
    }
  }

  /**
   * Best-effort mint cost used before a job is scheduled.
   *
   * Unlike `createQuote` this persists nothing and never rejects. A stage that
   * has not opened, a wallet that is not on the allowlist, or a node that
   * refuses to estimate gas for an unfunded wallet all resolve to `undefined`,
   * and the caller falls back to the stage price with gas marked unknown. A
   * preview must never fail a schedule the user could still top up for.
   */
  async estimateMintCost(
    userId: string,
    input: CreateQuoteInput,
  ): Promise<{ valueWei: bigint; gasWei: bigint } | undefined> {
    try {
      const prepared = await this.prepareMint(userId, input);
      const gas = await estimateMintGas(prepared.client, prepared.gasTransaction, {
        preset: input.gasPreset ?? 'standard',
        ...(this.env.MINT_FEE_CEILING_WEI !== undefined
          ? { feeCeilingWei: this.env.MINT_FEE_CEILING_WEI }
          : {}),
      });
      return { valueWei: prepared.prepared.value as bigint, gasWei: gas.estimatedCostWei };
    } catch (error) {
      this.logger.debug(
        {
          stageId: input.stageId,
          walletId: input.walletId,
          reason: errorReason(error),
        },
        'Mint cost estimate unavailable; falling back to the stage price',
      );
      return undefined;
    }
  }

  async getQuote(userId: string, quoteId: string): Promise<MintQuoteView> {
    const quote = await Quote.findOne({ _id: quoteId, userId }).lean<QuoteDoc>();
    if (!quote) throw new AppError('NOT_FOUND', 'Quote not found');
    if (quote.consumedAt) throw new AppError('CONFLICT', 'Quote has already been used');
    if (quote.expiresAt <= new Date()) throw new AppError('CONFLICT', 'Quote has expired');

    const stage = await Stage.findById(quote.stageId);
    if (!stage) throw new AppError('NOT_FOUND', 'Quoted mint stage not found');
    return this.quoteView(quote, stage);
  }

  async consumeQuote(userId: string, quoteId: string): Promise<QuoteDoc> {
    const now = new Date();
    const quote = await Quote.findOneAndUpdate(
      { _id: quoteId, userId, consumedAt: { $exists: false }, expiresAt: { $gt: now } },
      { $set: { consumedAt: now } },
      { new: true },
    ).lean<QuoteDoc>();

    if (!quote) {
      const existing = await Quote.findById(quoteId).lean<QuoteDoc>();
      if (!existing) throw new AppError('NOT_FOUND', 'Quote not found');
      if (existing.userId !== userId)
        throw new AppError('FORBIDDEN', 'Quote belongs to another user');
      if (existing.expiresAt <= now) throw new AppError('CONFLICT', 'Quote has expired');
      throw new AppError('CONFLICT', 'Quote has already been used');
    }

    await this.redis.del(`quote:v1:${quoteId}`);
    return quote;
  }

  async executeQuote(userId: string, quoteId: string): Promise<MintExecutionView> {
    const previous = await MintExecution.findOne({ userId, quoteId }).lean<MintExecutionDoc>();
    if (previous) return this.executionView(previous);

    const quote = await this.consumeQuote(userId, quoteId);
    if (!quote.simulationOk || !quote.prepared) {
      throw new AppError('CONFLICT', 'Quote has no executable simulated transaction');
    }

    const stage = await Stage.findById(quote.stageId);
    if (!stage) throw new AppError('NOT_FOUND', 'Quoted mint stage not found');
    const drop = await Drop.findById(stage.dropId);
    if (!drop) throw new AppError('NOT_FOUND', 'Mint drop not found');
    const collection = await NftCollection.findById(drop.collectionId);
    if (!collection) throw new AppError('NOT_FOUND', 'Mint collection not found');
    if (!isChainKey(collection.chain)) {
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${collection.chain}"`);
    }

    const walletQuery = Wallet.findOne({ _id: quote.walletId, userId });
    const wallet = await walletQuery.select('+encryptedKey').lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    if (wallet.custody !== 'generated' && wallet.custody !== 'imported') {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Only vault-custodied wallets can sign mint-now');
    }
    if (!wallet.encryptedKey) throw new AppError('CONFLICT', 'Wallet has no encrypted signing key');
    if (wallet.chainScope.length > 0 && !wallet.chainScope.includes(collection.chain)) {
      throw new AppError('FORBIDDEN', 'Wallet is not enabled for this chain');
    }
    if (this.env.KMS_PROVIDER === 'local' && !this.env.MASTER_KEY) {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Local KMS is missing MASTER_KEY');
    }
    if (this.env.KMS_PROVIDER !== 'local' && !this.env.KMS_KEY_ID) {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Cloud KMS is missing KMS_KEY_ID');
    }

    const transaction = this.preparedTransaction(quote.prepared, wallet.address, collection.chain);
    const execution = await MintExecution.create({
      userId,
      quoteId,
      walletId: wallet._id,
      chain: collection.chain,
      contract: collection.contract,
      walletAddress: wallet.address,
      quantity: quote.quantity,
      unitPriceWei: quote.unitPriceWei,
      valueWei: transaction.value.toString(),
      status: 'preparing',
      startedAt: new Date(),
    });

    let txHash: Hex | undefined;
    try {
      if (drop.platform === 'seadrop' && stage.type === 'public') {
        await this.preflightSeadropMint(collection, stage, wallet.address, quote.quantity);
      }

      assertPriceProtection({
        protection: quote.protection as PriceProtection,
        quantity: quote.quantity,
        unitPriceWei: stage.priceWei,
        actualValueWei: transaction.value,
      });

      const client = this.chainClient(collection.chain);
      const mintTransaction = {
        account: wallet.address as `0x${string}`,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value,
      };

      // ERC-20 mints need an exact-amount allowance before the mint can run.
      // Send (and confirm) the approval first, then re-simulate the mint.
      let account: ReturnType<typeof privateKeyToAccount> | undefined;
      if (transaction.approval && transaction.approval.amount > 0n) {
        const satisfied = await this.approvalSatisfied(
          client,
          wallet.address as `0x${string}`,
          transaction.approval,
        );
        if (!satisfied) {
          account = await this.createSigner(wallet, userId);
          const approvalHash = await this.sendApproval(
            client,
            account,
            collection.chain,
            transaction.approval,
          );
          this.logger.log('Confirmed an ERC-20 approval for a mint quote', {
            quoteId,
            approvalHash,
          });
        }
      }

      const simulation = await simulateMintTransaction(client, mintTransaction, {
        estimateBlockNumber: true,
      });
      if (!simulation.ok) {
        throw new AppError(simulation.code, simulation.message, {
          retryable: simulation.retryable,
        });
      }

      let gas: Awaited<ReturnType<typeof estimateMintGas>>;
      try {
        gas = await estimateMintGas(client, mintTransaction, {
          ...(this.env.MINT_FEE_CEILING_WEI !== undefined
            ? { feeCeilingWei: this.env.MINT_FEE_CEILING_WEI }
            : {}),
        });
      } catch (error) {
        this.throwGasError(error);
      }
      account ??= await this.createSigner(wallet, userId);

      const chain = getChain(collection.chain as ChainKey);
      const walletClient = this.walletClientFor(account, collection.chain);
      txHash = await walletClient.sendTransaction({
        account,
        chain: chain.chain,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value,
        gas: gas.gasLimit,
        ...(gas.mode === 'eip1559'
          ? {
              maxFeePerGas: gas.maxFeePerGas,
              maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
            }
          : { gasPrice: gas.gasPrice }),
      });

      await MintExecution.updateOne(
        { _id: execution._id },
        {
          $set: {
            status: 'sent',
            txHash,
            explorer: explorerTxUrl(collection.chain as ChainKey, txHash),
          },
        },
      );

      await Wallet.updateOne({ _id: wallet._id, userId }, { $set: { lastUsedAt: new Date() } });

      try {
        const receipt = await client.waitForTransactionReceipt({
          hash: txHash,
          timeout: this.env.RPC_TIMEOUT_MS * 8,
        });
        await this.saveReceipt(execution._id, receipt);
      } catch {
        // The transaction may still be pending; the receipt endpoint can refresh it later.
      }
    } catch (error) {
      const safeError = this.executionError(error, {
        executionId: execution._id,
        quoteId,
        chain: collection.chain as ChainKey,
        walletAddress: wallet.address,
        ...(txHash ? { txHash } : {}),
      });
      await MintExecution.updateOne(
        { _id: execution._id },
        {
          $set: {
            status: txHash ? 'sent' : 'failed',
            ...(txHash ? { txHash } : {}),
            ...(!txHash
              ? {
                  errorCode: safeError.code,
                  errorMessage: safeError.message,
                  finishedAt: new Date(),
                }
              : {}),
          },
        },
      );
      throw safeError;
    }

    return this.getExecution(userId, execution._id);
  }

  async executeQuotes(userId: string, quoteIds: string[]): Promise<MintBatchItem[]> {
    const quotes = await Quote.find({ _id: { $in: quoteIds }, userId }).lean<QuoteDoc[]>();
    if (quotes.length !== quoteIds.length)
      throw new AppError('NOT_FOUND', 'One or more quotes were not found');
    if (new Set(quotes.map((quote) => quote.walletId)).size !== quoteIds.length) {
      throw AppError.validation('Only one quote per wallet may be executed in a batch.');
    }

    const results: Array<MintBatchItem | undefined> = new Array(quoteIds.length);
    let cursor = 0;
    const concurrency = Math.max(1, Math.min(this.env.MINT_CONCURRENCY, quoteIds.length));

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < quoteIds.length) {
          const index = cursor++;
          const quoteId = quoteIds[index]!;
          try {
            const execution = await this.executeQuote(userId, quoteId);
            results[index] = { quoteId, execution };
          } catch (error) {
            results[index] = {
              quoteId,
              error: {
                code: error instanceof AppError ? error.code : 'MINT_EXECUTION_FAILED',
                message:
                  error instanceof AppError
                    ? error.message
                    : 'Mint execution failed before broadcast',
              },
            };
          }
        }
      }),
    );

    return results as MintBatchItem[];
  }

  async getExecution(userId: string, executionId: string): Promise<MintExecutionView> {
    let execution = await MintExecution.findOne({
      _id: executionId,
      userId,
    }).lean<MintExecutionDoc>();
    if (!execution) throw new AppError('NOT_FOUND', 'Mint execution not found');

    if (execution.status === 'sent' && execution.txHash && isChainKey(execution.chain)) {
      try {
        const receipt = await this.chainClient(execution.chain).getTransactionReceipt({
          hash: execution.txHash as Hex,
        });
        await this.saveReceipt(execution._id, receipt);
        execution = {
          ...execution,
          status: receipt.status === 'success' ? 'confirmed' : 'reverted',
          blockNumber: Number(receipt.blockNumber),
          gasUsed: receipt.gasUsed.toString(),
          finishedAt: new Date(),
        };
      } catch {
        // A missing receipt is expected while a transaction is pending.
      }
    }

    if (execution.status === 'confirmed') {
      await this.burnWalletAfterMint(execution);
    }

    return this.executionView(execution);
  }

  private async burnWalletAfterMint(execution: MintExecutionDoc): Promise<void> {
    if (execution.status !== 'confirmed') return;

    try {
      const wallet = await Wallet.findById(execution.walletId);
      if (!wallet || wallet.userId !== execution.userId || !wallet.burnAfterMint) return;
      if (wallet.custody !== 'generated' && wallet.custody !== 'imported') return;

      if (wallet.ephemeral) {
        const deadline = new Date(
          (execution.finishedAt ?? new Date()).getTime() + EPHEMERAL_WALLET_RETENTION_MS,
        );
        await Wallet.updateOne(
          {
            _id: wallet._id,
            userId: execution.userId,
            ephemeral: true,
            $or: [{ ephemeralExpiresAt: null }, { ephemeralExpiresAt: { $lt: deadline } }],
          },
          { $set: { ephemeralExpiresAt: deadline } },
        );
        this.logger.log(
          `Scheduled ephemeral vault wallet ${wallet._id} for deletion after ${deadline.toISOString()}`,
        );
        return;
      }

      await Wallet.deleteOne({ _id: wallet._id, userId: execution.userId });
      this.logger.log(`Burned vault wallet ${wallet._id} after a confirmed mint`);
    } catch (error) {
      this.logger.warn('Could not burn a vault wallet after mint', {
        walletId: execution.walletId,
        error: String(error),
      });
    }
  }

  private async saveReceipt(
    executionId: string,
    receipt: { status: 'success' | 'reverted'; blockNumber: bigint; gasUsed: bigint },
  ): Promise<void> {
    await MintExecution.updateOne(
      { _id: executionId },
      {
        $set: {
          status: receipt.status === 'success' ? 'confirmed' : 'reverted',
          blockNumber: Number(receipt.blockNumber),
          gasUsed: receipt.gasUsed.toString(),
          finishedAt: new Date(),
        },
      },
    );
  }

  private executionView(execution: MintExecutionDoc): MintExecutionView {
    return {
      executionId: execution._id,
      quoteId: execution.quoteId,
      walletId: execution.walletId,
      chain: execution.chain,
      status: execution.status,
      ...(execution.txHash ? { txHash: execution.txHash } : {}),
      ...(execution.explorer ? { explorer: execution.explorer } : {}),
      ...(execution.blockNumber !== undefined ? { blockNumber: execution.blockNumber } : {}),
      ...(execution.gasUsed ? { gasUsed: execution.gasUsed } : {}),
      ...(execution.errorCode ? { errorCode: execution.errorCode } : {}),
      ...(execution.errorMessage ? { errorMessage: execution.errorMessage } : {}),
    };
  }

  private preparedTransaction(
    value: unknown,
    walletAddress: string,
    chainKey: string,
  ): StoredPreparedMint {
    if (!value || typeof value !== 'object' || !isChainKey(chainKey)) {
      throw new AppError('CONFLICT', 'Quote transaction is malformed');
    }
    const prepared = value as Record<string, unknown>;
    if (
      prepared.chainId !== getChain(chainKey).chain.id ||
      typeof prepared.to !== 'string' ||
      !/^0x[\da-f]{40}$/i.test(prepared.to) ||
      typeof prepared.data !== 'string' ||
      !/^0x(?:[\da-f]{2})*$/i.test(prepared.data) ||
      typeof prepared.value !== 'string' ||
      !/^\d+$/.test(prepared.value)
    ) {
      throw new AppError('CONFLICT', 'Quote transaction is malformed or targets another chain');
    }
    if (!/^0x[\da-f]{40}$/i.test(walletAddress)) {
      throw new AppError('CONFLICT', 'Wallet address is malformed');
    }

    let approval: StoredPreparedMint['approval'];
    if (prepared.approval !== undefined) {
      const value = prepared.approval;
      if (
        !value ||
        typeof value !== 'object' ||
        typeof (value as Record<string, unknown>).token !== 'string' ||
        !/^0x[\da-f]{40}$/i.test((value as Record<string, unknown>).token as string) ||
        typeof (value as Record<string, unknown>).spender !== 'string' ||
        !/^0x[\da-f]{40}$/i.test((value as Record<string, unknown>).spender as string) ||
        typeof (value as Record<string, unknown>).amount !== 'string' ||
        !/^\d+$/.test((value as Record<string, unknown>).amount as string)
      ) {
        throw new AppError('CONFLICT', 'Quote approval is malformed');
      }
      const parsed = value as { token: `0x${string}`; spender: `0x${string}`; amount: string };
      approval = {
        token: parsed.token,
        spender: parsed.spender,
        amount: BigInt(parsed.amount),
      };
    }

    return {
      chainId: prepared.chainId as number,
      to: prepared.to as `0x${string}`,
      data: prepared.data as `0x${string}`,
      value: BigInt(prepared.value),
      ...(approval ? { approval } : {}),
    };
  }

  /**
   * Reject a quote the wallet cannot pay for, with the numbers the user needs
   * to fix it. A failed balance read never blocks the quote: simulation already
   * approved it and execution classifies a real funding failure.
   */
  private async assertNativeBalance(
    client: ReturnType<typeof createChainClient>,
    address: string,
    requiredWei: bigint,
    chainKey: ChainKey,
  ): Promise<void> {
    let balanceWei: bigint;
    try {
      balanceWei = await client.getBalance({ address: address as `0x${string}` });
    } catch {
      return;
    }
    if (balanceWei >= requiredWei) return;

    const format = (value: bigint) => formatNativeAmount(value, chainKey);

    throw new AppError(
      'INSUFFICIENT_FUNDS',
      `This wallet has ${format(balanceWei)} but needs about ${format(requiredWei)} for the mint and its gas. Top it up and try again.`,
      {
        details: {
          chain: chainKey,
          walletAddress: address,
          balanceWei: balanceWei.toString(),
          requiredWei: requiredWei.toString(),
        },
      },
    );
  }

  private throwGasError(error: unknown): never {
    if (error instanceof MintFeeCeilingExceededError) {
      throw new AppError('FEE_ABOVE_LIMIT', error.message, {
        details: {
          proposedFeeWei: error.proposedFeeWei.toString(),
          ceilingWei: error.ceilingWei.toString(),
        },
      });
    }
    // Estimation can fail for the same reasons broadcasting does, so name it
    // here instead of letting the generic execution catch-all swallow it.
    const failure = classifyBroadcastError(error);
    if (failure) {
      throw new AppError(failure.code, failure.message, {
        cause: error,
        retryable: failure.retryable,
        details: { reason: failure.reason },
      });
    }
    throw error;
  }

  private chainClient(chain: ChainKey) {
    return createChainClient(chain, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 1,
    });
  }

  private async sessionFor(
    chain: ChainKey,
    platform: string,
    stage: StageDoc,
    contract: `0x${string}`,
  ): Promise<PlatformSession | undefined> {
    // Only SeaDrop-backed allowlists have a session payload this service can
    // derive server-side. OpenSea delegates to SeaDrop for on-chain mints.
    if (stage.type !== 'allowlist' && stage.type !== 'signed') return undefined;
    if (platform !== 'seadrop' && platform !== 'opensea') return undefined;

    const cacheKey = `seadrop:allowlist:v1:${chain}:${contract.toLowerCase()}`;
    const cached = await this.redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        return { platform: platform as Platform, raw: JSON.parse(cached) as unknown };
      } catch {
        // An unreadable cache entry is refetched below.
      }
    }

    try {
      const client = this.chainClient(chain);
      const uri = await this.readAllowlistUri(client, contract);
      if (!uri) return undefined;

      const payload = await fetchAllowlistPayload(
        (url) => globalThis.fetch(url),
        uri,
        this.env.IPFS_GATEWAYS.split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      );
      if (!payload) return undefined;

      await this.redis
        .set(cacheKey, JSON.stringify(payload), 'EX', ALLOWLIST_CACHE_TTL_SECONDS)
        .catch(() => undefined);
      return { platform: platform as Platform, raw: payload };
    } catch (error) {
      this.logger.warn('Could not resolve the SeaDrop allowlist session', {
        chain,
        contract,
        error: String(error),
      });
      return undefined;
    }
  }

  private async readAllowlistUri(
    client: ReturnType<typeof createChainClient>,
    contract: `0x${string}`,
  ): Promise<string | undefined> {
    const logs = await client.getLogs({
      address: SEADROP_STANDARD_ADDRESS,
      event: ALLOWLIST_UPDATED_EVENT,
      args: { nftContract: contract },
      fromBlock: 0n,
      toBlock: 'latest',
    });
    return logs.at(-1)?.args?.allowListURI;
  }

  /**
   * Turn a signing or broadcast failure into a named error.
   *
   * Without this the caller can only report that "mint execution failed", which
   * hides actionable causes such as an unfunded wallet, a pending nonce, or an
   * RPC timeout. AppErrors already carry their own code and message.
   */
  private executionError(
    error: unknown,
    context: {
      executionId: string;
      quoteId: string;
      chain: ChainKey;
      walletAddress: string;
      txHash?: Hex;
    },
  ): AppError {
    if (error instanceof AppError) return error;

    const failure = classifyBroadcastError(error);
    const reason = failure?.reason ?? errorReason(error);
    const log = {
      executionId: context.executionId,
      quoteId: context.quoteId,
      chain: context.chain,
      walletAddress: context.walletAddress,
      reason,
    };
    if (context.txHash) {
      this.logger.warn(log, 'Mint transaction broadcast without a confirmed receipt');
    } else {
      this.logger.error(log, 'Mint execution failed before broadcast');
    }

    const details = {
      executionId: context.executionId,
      chain: context.chain,
      walletAddress: context.walletAddress,
      reason,
      ...(context.txHash ? { txHash: context.txHash } : {}),
    };

    if (context.txHash) {
      return new AppError(
        'CONFLICT',
        'The transaction was broadcast, but receipt tracking is still pending.',
        { cause: error, details },
      );
    }

    if (!failure) {
      // Keep the original reason in the message: it is the only clue the user
      // gets, and it is far more useful than "create a new quote".
      return new AppError('CONFLICT', `Mint execution failed before broadcast: ${reason}`, {
        cause: error,
        details,
      });
    }

    return new AppError(failure.code, failure.message, {
      cause: error,
      details,
      retryable: failure.retryable,
    });
  }

  private approveCall(approval: NonNullable<StoredPreparedMint['approval']>): {
    to: `0x${string}`;
    data: `0x${string}`;
    value: bigint;
  } {
    return {
      to: approval.token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [approval.spender, approval.amount],
      }),
      value: 0n,
    };
  }

  private async approvalSatisfied(
    client: ReturnType<typeof createChainClient>,
    owner: `0x${string}`,
    approval: NonNullable<StoredPreparedMint['approval']>,
  ): Promise<boolean> {
    const allowance = (await client.readContract({
      address: approval.token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, approval.spender],
    })) as bigint;
    return allowance >= approval.amount;
  }

  private async createSigner(
    wallet: WalletDoc,
    userId: string,
  ): Promise<ReturnType<typeof privateKeyToAccount>> {
    const aad = `wallet:${wallet._id}|user:${userId}|v${wallet.keyVersion}`;
    let privateKey: Hex;
    try {
      privateKey = (await this.decryptWalletKey(wallet, aad)) as Hex;
    } catch (error) {
      throw new AppError(
        'INTERNAL_ERROR',
        'The wallet signing key could not be decrypted with the configured KMS key. Re-import the wallet or restore the key that encrypted it before retrying.',
        { cause: error, details: { walletId: wallet._id } },
      );
    }
    const account = privateKeyToAccount(privateKey);
    if (account.address.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new AppError('CONFLICT', 'The wallet key does not match its stored address');
    }
    return account;
  }

  private walletClientFor(account: ReturnType<typeof privateKeyToAccount>, chainKey: ChainKey) {
    return createWalletClient({
      account,
      chain: getChain(chainKey).chain,
      transport: http(resolveRpcUrl(chainKey, this.env as unknown as RpcConfig), {
        timeout: this.env.RPC_TIMEOUT_MS,
        retryCount: 1,
      }),
    });
  }

  private async sendApproval(
    client: ReturnType<typeof createChainClient>,
    account: ReturnType<typeof privateKeyToAccount>,
    chainKey: ChainKey,
    approval: NonNullable<StoredPreparedMint['approval']>,
  ): Promise<Hex> {
    const call = this.approveCall(approval);
    const transaction = { account: account.address, ...call };

    const simulation = await simulateMintTransaction(client, transaction);
    if (!simulation.ok) {
      throw new AppError(simulation.code, `The ERC-20 approval would fail: ${simulation.message}`, {
        retryable: simulation.retryable,
        ...(simulation.details ? { details: simulation.details } : {}),
      });
    }

    const gas = await estimateMintGas(client, transaction, {
      ...(this.env.MINT_FEE_CEILING_WEI !== undefined
        ? { feeCeilingWei: this.env.MINT_FEE_CEILING_WEI }
        : {}),
    }).catch((error: unknown) => this.throwGasError(error));

    const walletClient = this.walletClientFor(account, chainKey);
    const hash = await walletClient.sendTransaction({
      account,
      chain: getChain(chainKey).chain,
      ...call,
      gas: gas.gasLimit,
      ...(gas.mode === 'eip1559'
        ? {
            maxFeePerGas: gas.maxFeePerGas,
            maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
          }
        : { gasPrice: gas.gasPrice }),
    });

    try {
      const receipt = await client.waitForTransactionReceipt({
        hash,
        timeout: this.env.RPC_TIMEOUT_MS * 8,
      });
      if (receipt.status !== 'success') {
        throw new AppError('SIMULATION_REVERTED', 'The ERC-20 approval transaction reverted');
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('RPC_TIMEOUT', 'Timed out waiting for the ERC-20 approval to confirm', {
        retryable: true,
        cause: error,
      });
    }

    return hash;
  }

  private quoteView(quote: QuoteDoc, stage: StageDoc): MintQuoteView {
    const totalWei = BigInt(quote.totalPriceWei);
    const gasWei = BigInt(quote.gasWei ?? '0');
    return {
      quoteId: quote._id,
      stage: { id: stage._id, type: stage.type, label: stage.label },
      quantity: quote.quantity,
      unitPriceWei: quote.unitPriceWei,
      totalPriceWei: quote.totalPriceWei,
      estimatedGasUnits: quote.gasUnits ?? '0',
      estimatedGasWei: gasWei.toString(),
      estimatedTotalWei: (totalWei + gasWei).toString(),
      currency: quote.currency ?? stage.currency,
      protection: quote.protection,
      simulation: { ok: true },
      expiresAt: quote.expiresAt.toISOString(),
      ...(quote.prepared && typeof quote.prepared === 'object'
        ? (() => {
            const prepared = quote.prepared as {
              chainId: number;
              to: `0x${string}`;
              data: `0x${string}`;
              value: string;
              approvalRequired?: boolean;
              approval?: { token: `0x${string}`; spender: `0x${string}`; amount: string };
            };
            return {
              prepared: {
                chainId: prepared.chainId,
                to: prepared.to,
                data: prepared.data,
                value: prepared.value,
                ...(prepared.approvalRequired ? { approvalRequired: true } : {}),
                ...(prepared.approval
                  ? {
                      approval: {
                        token: prepared.approval.token,
                        spender: prepared.approval.spender,
                        amount: prepared.approval.amount,
                      },
                    }
                  : {}),
              },
            };
          })()
        : {}),
    };
  }

  private resolvedCollection(collection: NftCollectionDoc): ResolvedCollection {
    return {
      chain: collection.chain,
      contract: collection.contract as `0x${string}`,
      platform: collection.platform as never,
      ...(collection.slug ? { slug: collection.slug } : {}),
      name: collection.name,
      ...(collection.description ? { description: collection.description } : {}),
      ...(collection.image ? { image: collection.image } : {}),
      ...(collection.banner ? { banner: collection.banner } : {}),
      verified: collection.verified,
      ...(collection.maxSupply ? { maxSupply: collection.maxSupply } : {}),
      ...(collection.totalSupply ? { totalSupply: collection.totalSupply } : {}),
      socials: collection.socials,
      ...(collection.deployer ? { deployer: collection.deployer } : {}),
      capability: collection.capability,
    };
  }

  private normalizedDrop(drop: DropDoc, stage: StageDoc, extraRaw: unknown): NormalizedDrop {
    return {
      platform: drop.platform as never,
      ...(drop.platformRef ? { platformRef: drop.platformRef } : {}),
      capability: drop.capability,
      stages: [
        {
          index: stage.index,
          type: stage.type,
          label: stage.label,
          ...(stage.startTime ? { startTime: stage.startTime } : {}),
          ...(stage.endTime ? { endTime: stage.endTime } : {}),
          priceWei: stage.priceWei,
          currency: stage.currency,
          ...(stage.maxPerWallet !== undefined ? { maxPerWallet: stage.maxPerWallet } : {}),
          ...(stage.supply ? { supply: stage.supply } : {}),
          ...(stage.allowlistCount !== undefined ? { allowlistCount: stage.allowlistCount } : {}),
          ...(extraRaw !== undefined ? { raw: extraRaw } : {}),
        },
      ],
      ...(stage.raw !== undefined ? { raw: stage.raw } : {}),
    };
  }

  private async stageQuery(stage: StageDoc): Promise<unknown> {
    return stage.raw;
  }

  private context(): AdapterContext {
    return {
      getReader: (chain) => this.readerFor(chain),
      fetch: (input, init) => fetch(input, init),
      now: () => new Date(),
      opensea: {
        ...(this.env.OPENSEA_API_KEY ? { apiKey: this.env.OPENSEA_API_KEY } : {}),
        apiUrl: this.env.OPENSEA_API_URL,
      },
      scatter: { apiUrl: this.env.SCATTER_API_URL },
      logger: {
        warn: (message, meta) => this.logger.warn({ ...meta }, message),
        debug: (message, meta) => this.logger.debug({ ...meta }, message),
      },
      features: {
        opensea: this.env.FEATURE_OPENSEA_ADAPTER,
        scatter: this.env.FEATURE_SCATTER_ADAPTER,
      },
    };
  }

  private readerFor(chain: string): ChainReader {
    if (!isChainKey(chain))
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${chain}"`);
    const existing = this.readers.get(chain);
    if (existing) return existing;
    const client = createChainClient(chain, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 1,
    });
    const reader = createViemReader(client);
    this.readers.set(chain, reader);
    return reader;
  }

  async submitExternalMint(
    userId: string,
    input: SubmitExternalMintInput,
  ): Promise<MintExecutionView> {
    const existing = await MintExecution.findOne({
      userId,
      quoteId: input.quoteId,
    }).lean<MintExecutionDoc>();
    if (existing?.txHash) return this.executionView(existing);

    const quote = await Quote.findOne({ _id: input.quoteId, userId }).lean<QuoteDoc>();
    if (!quote) throw new AppError('NOT_FOUND', 'Quote not found');
    if (quote.consumedAt) throw new AppError('CONFLICT', 'Quote has already been used');
    if (quote.expiresAt <= new Date()) throw new AppError('CONFLICT', 'Quote has expired');
    if (!quote.simulationOk || !quote.prepared) {
      throw new AppError('CONFLICT', 'Quote has no executable simulated transaction');
    }

    const stage = await Stage.findById(quote.stageId);
    if (!stage) throw new AppError('NOT_FOUND', 'Quoted mint stage not found');
    const drop = await Drop.findById(stage.dropId);
    if (!drop) throw new AppError('NOT_FOUND', 'Mint drop not found');
    const collection = await NftCollection.findById(drop.collectionId);
    if (!collection) throw new AppError('NOT_FOUND', 'Mint collection not found');
    if (!isChainKey(collection.chain)) {
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${collection.chain}"`);
    }

    const wallet = await Wallet.findOne({ _id: quote.walletId, userId }).lean<WalletDoc>();
    if (!wallet || wallet.custody !== 'external') {
      throw new AppError(
        'UNSUPPORTED_PLATFORM',
        'External signing requires the connected external wallet',
      );
    }

    const transaction = this.preparedTransaction(quote.prepared, wallet.address, collection.chain);
    assertPriceProtection({
      protection: quote.protection as PriceProtection,
      quantity: quote.quantity,
      unitPriceWei: stage.priceWei,
      actualValueWei: transaction.value,
    });

    const client = this.chainClient(collection.chain);
    if (transaction.approval && transaction.approval.amount > 0n) {
      const satisfied = await this.approvalSatisfied(
        client,
        wallet.address as `0x${string}`,
        transaction.approval,
      );
      if (!satisfied) {
        throw new AppError(
          'CONFLICT',
          'The quoted ERC-20 approval is still outstanding. Approve the token before broadcasting the mint.',
        );
      }
    }
    const submitted = await this.findExternalTransaction(client, input.txHash as Hex);
    if (!submitted) {
      throw new AppError('CONFLICT', 'The transaction was not found on the expected chain');
    }
    if (!('receiptOnly' in submitted)) {
      this.assertExternalTransaction(submitted, transaction, wallet.address, collection.chain);
    }

    await this.consumeQuote(userId, input.quoteId);

    const execution = await MintExecution.create({
      userId,
      quoteId: quote._id,
      walletId: wallet._id,
      chain: collection.chain,
      contract: collection.contract,
      walletAddress: wallet.address,
      quantity: quote.quantity,
      unitPriceWei: quote.unitPriceWei,
      valueWei: transaction.value.toString(),
      status: 'sent',
      txHash: input.txHash,
      explorer: explorerTxUrl(collection.chain, input.txHash as Hex),
      startedAt: new Date(),
    });

    try {
      const receipt = await client.waitForTransactionReceipt({
        hash: input.txHash as Hex,
        timeout: this.env.RPC_TIMEOUT_MS * 8,
      });
      await this.saveReceipt(execution._id, receipt);
    } catch {
      // The transaction is broadcast; receipt polling can recover the result later.
    }

    return this.getExecution(userId, execution._id);
  }

  private async findExternalTransaction(
    client: ReturnType<typeof createChainClient>,
    txHash: Hex,
  ): Promise<ExternalTransaction | ReceiptOnlyExternalTransaction | null> {
    const attempts = 10;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const transaction = await client.getTransaction({ hash: txHash });
        if (transaction) return transaction;
      } catch {
        // The transaction lookup can lag behind the wallet's broadcast.
      }

      if (attempt >= 2) {
        try {
          await client.getTransactionReceipt({ hash: txHash });
          return { receiptOnly: true };
        } catch {
          // A missing receipt is expected while a transaction is pending or being indexed.
        }
      }

      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    return null;
  }

  private assertExternalTransaction(
    submitted: ExternalTransaction,
    prepared: StoredPreparedMint,
    walletAddress: string,
    chain: ChainKey,
  ): void {
    const expectedChainId = getChain(chain).chain.id;
    if (
      submitted.chainId !== undefined &&
      submitted.chainId !== null &&
      submitted.chainId !== expectedChainId
    ) {
      throw new AppError('CONFLICT', 'The transaction was broadcast on a different chain');
    }
    if (!submitted.from || submitted.from.toLowerCase() !== walletAddress.toLowerCase()) {
      throw new AppError('CONFLICT', 'The transaction sender does not match the quoted wallet');
    }
    if (!submitted.to || submitted.to.toLowerCase() !== prepared.to.toLowerCase()) {
      throw new AppError('CONFLICT', 'The transaction target does not match the quote');
    }
    if ((submitted.value ?? 0n) !== prepared.value) {
      throw new AppError('CONFLICT', 'The transaction value does not match the quote');
    }
    if ((submitted.input ?? '0x').toLowerCase() !== prepared.data.toLowerCase()) {
      throw new AppError('CONFLICT', 'The transaction calldata does not match the quote');
    }
  }

  private async decryptWalletKey(wallet: WalletDoc, aad: string): Promise<string> {
    if (this.env.KMS_PROVIDER === 'local') {
      return decryptSecret(wallet.encryptedKey!, this.env.MASTER_KEY!, aad);
    }

    if (!this.env.KMS_KEY_ID) {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Cloud KMS is missing KMS_KEY_ID');
    }

    if (!wallet.encryptedKey?.startsWith(`${this.env.KMS_PROVIDER}:v1:`)) {
      throw new AppError(
        'CONFLICT',
        'Wallet key envelope does not match the configured KMS provider',
      );
    }
    const provider = createKmsProvider({
      provider: this.env.KMS_PROVIDER,
      keyId: wallet.kmsKeyId ?? this.env.KMS_KEY_ID,
    });
    const prefix = `${this.env.KMS_PROVIDER}:v1:`;
    const ciphertext = Buffer.from(wallet.encryptedKey.slice(prefix.length), 'base64url');
    return (await provider.decrypt(ciphertext, aad)).toString('utf8');
  }

  private async preflightSeadropMint(
    collection: NftCollectionDoc,
    stage: StageDoc,
    walletAddress: string,
    quantity: number,
  ): Promise<void> {
    const reader = this.readerFor(collection.chain);
    const nftContract = collection.contract as `0x${string}`;
    const wallet = walletAddress as `0x${string}`;

    try {
      const [publicDrop, stats, blockTime] = await Promise.all([
        readSeadropPublicDrop(reader, nftContract, SEADROP_STANDARD_ADDRESS),
        readSeadropMintStats(reader, nftContract, wallet),
        reader.getBlockTimestamp(),
      ]);

      if (publicDrop.startTime > 0 && blockTime < publicDrop.startTime) {
        throw new AppError('STAGE_NOT_OPEN', 'The SeaDrop public mint has not started yet.', {
          details: { startTime: publicDrop.startTime, currentTime: blockTime },
        });
      }
      if (publicDrop.endTime > 0 && blockTime > publicDrop.endTime) {
        throw new AppError('STAGE_CLOSED', 'The SeaDrop public mint has ended.', {
          details: { endTime: publicDrop.endTime, currentTime: blockTime },
        });
      }

      if (stats.maxSupply > 0n) {
        const remainingSupply = stats.maxSupply - stats.currentTotalSupply;
        if (remainingSupply < BigInt(quantity)) {
          throw new AppError(
            'MINT_SOLD_OUT',
            remainingSupply === 0n
              ? 'The mint is sold out.'
              : `Only ${remainingSupply.toString()} mint(s) remain, but ${quantity} were requested.`,
            {
              details: {
                currentTotalSupply: stats.currentTotalSupply.toString(),
                maxSupply: stats.maxSupply.toString(),
                remainingSupply: remainingSupply < 0n ? '0' : remainingSupply.toString(),
                requestedQuantity: quantity,
              },
            },
          );
        }
      }

      if (publicDrop.maxTotalMintableByWallet > 0) {
        const remainingForWallet =
          BigInt(publicDrop.maxTotalMintableByWallet) - stats.minterNumMinted;
        if (remainingForWallet < BigInt(quantity)) {
          throw new AppError(
            'WALLET_MINT_LIMIT_REACHED',
            remainingForWallet <= 0n
              ? 'This wallet has reached the maximum number of NFTs allowed for this mint.'
              : `This wallet can mint ${remainingForWallet.toString()} more NFT(s), but ${quantity} were requested.`,
            {
              details: {
                walletMinted: stats.minterNumMinted.toString(),
                maxTotalMintableByWallet: publicDrop.maxTotalMintableByWallet,
                remainingForWallet: remainingForWallet < 0n ? '0' : remainingForWallet.toString(),
                requestedQuantity: quantity,
              },
            },
          );
        }
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logger.warn('SeaDrop mint preflight reads failed; continuing to RPC simulation', {
        collection: collection.contract,
        chain: collection.chain,
        stageId: stage._id,
      });
    }
  }
}
