import type {
  AdapterContext,
  ChainReader,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  NormalizedStage,
  PreparedMint,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { MintPreflightError } from '../types';
import { makeDrop, makeStage, nativeCurrency, unixToDate } from '../normalize';
import { chainIdFor } from '../chain-id';
import { readGenericMetadata } from '../generic/probe';
import { SEADROP_MINT_ABI, SEADROP_STANDARD_ADDRESS } from './abi';
import { resolveAllowlistWallet } from './allowlist';
import {
  readSeadropAllowedFeeRecipients,
  readSeadropAllowlistRoot,
  readSeadropMechanisms,
  readSeadropMintStats,
  readSeadropPublicDrop,
  resolveSeadropAddress,
} from './reads';
import { encodeFunctionData, type Abi } from 'viem';

export class SeadropAdapter implements MintAdapter {
  readonly platform = 'seadrop' as const;
  readonly capability = 'verified' as const;

  constructor(private readonly seaDropAddress: `0x${string}` = SEADROP_STANDARD_ADDRESS) {}

  supports(hint: TargetHint): boolean {
    return Boolean(hint.contract);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;

    const chain = hint.chain ?? 'ethereum';
    const reader = ctx.getReader(chain);
    const seaDrop = await resolveSeadropAddress(reader, hint.contract, this.seaDropAddress);
    if (!seaDrop) return null;

    const [metadata, stats] = await Promise.all([
      readGenericMetadata(reader, hint.contract),
      readSeadropMintStats(reader, hint.contract).catch(() => null),
    ]);

    return {
      chain,
      contract: hint.contract,
      platform: 'seadrop',
      name: metadata.name ?? 'Untitled collection',
      verified: false,
      ...(stats && stats.maxSupply > 0n ? { maxSupply: stats.maxSupply.toString() } : {}),
      ...(stats ? { totalSupply: stats.currentTotalSupply.toString() } : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'best-effort',
      raw: { seaDrop },
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const rawSeaDrop = (collection.raw as { seaDrop?: `0x${string}` } | undefined)?.seaDrop;
    const seaDrop = rawSeaDrop ?? this.seaDropAddress;

    const [publicDrop, root, mechanisms, stats] = await Promise.all([
      readSeadropPublicDrop(reader, collection.contract, seaDrop).catch(() => null),
      readSeadropAllowlistRoot(reader, collection.contract, seaDrop).catch(() => null),
      readSeadropMechanisms(reader, collection.contract, seaDrop).catch(() => ({
        signers: [],
        tokenGated: [],
      })),
      readSeadropMintStats(reader, collection.contract).catch(() => null),
    ]);

    const currency = nativeCurrency(collection.chain);
    const supply = stats && stats.maxSupply > 0n ? stats.maxSupply.toString() : undefined;
    const priceWei = publicDrop?.mintPrice ?? 0n;
    const stages: NormalizedStage[] = [];

    if (
      publicDrop &&
      (publicDrop.startTime > 0 || publicDrop.endTime > 0 || publicDrop.mintPrice > 0n)
    ) {
      stages.push(
        makeStage({
          index: 0,
          type: 'public',
          label: 'Public',
          startTime: unixToDate(publicDrop.startTime),
          endTime: unixToDate(publicDrop.endTime),
          priceWei,
          currency,
          ...(publicDrop.maxTotalMintableByWallet > 0
            ? { maxPerWallet: publicDrop.maxTotalMintableByWallet }
            : {}),
          ...(supply ? { supply } : {}),
          raw: publicDrop,
        }),
      );
    }

    if (root) {
      stages.push(
        makeStage({
          index: stages.length,
          type: 'allowlist',
          label: 'Allowlist',
          priceWei,
          currency,
          ...(supply ? { supply } : {}),
          raw: { merkleRoot: root },
        }),
      );
    }

    if (mechanisms.signers.length > 0) {
      stages.push(
        makeStage({
          index: stages.length,
          type: 'signed',
          label: 'Signed',
          priceWei,
          currency,
          ...(supply ? { supply } : {}),
          raw: { signers: mechanisms.signers },
        }),
      );
    }

    if (mechanisms.tokenGated.length > 0) {
      stages.push(
        makeStage({
          index: stages.length,
          type: 'token-gated',
          label: 'Token-gated',
          priceWei,
          currency,
          ...(supply ? { supply } : {}),
          raw: { tokens: mechanisms.tokenGated },
        }),
      );
    }

    return makeDrop({
      platform: 'seadrop',
      platformRef: seaDrop,
      stages,
      capability:
        mechanisms.signers.length > 0 || mechanisms.tokenGated.length > 0
          ? 'best-effort'
          : 'verified',
      raw: { publicDrop, merkleRoot: root, mechanisms, stats },
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const reader = args.ctx.getReader(args.collection.chain);
    const seaDrop = (args.drop.platformRef as `0x${string}` | undefined) ?? this.seaDropAddress;
    const publicDrop = await readSeadropPublicDrop(reader, args.collection.contract, seaDrop);
    const blockTime = await reader.getBlockTimestamp();
    const stageStartTime = args.stage.startTime
      ? Math.floor(args.stage.startTime.getTime() / 1000)
      : undefined;
    const stageEndTime = args.stage.endTime
      ? Math.floor(args.stage.endTime.getTime() / 1000)
      : undefined;

    // The public window does not constrain allowlist mints; allowlist stages
    // carry their own window (or rely on the signed mint params).
    if (args.stage.type === 'public') {
      if (blockTime < publicDrop.startTime) {
        throw new MintPreflightError(
          'STAGE_NOT_OPEN',
          'The SeaDrop public mint has not started yet.',
          { startTime: publicDrop.startTime, currentTime: blockTime },
        );
      }
      if (publicDrop.endTime === 0 || blockTime > publicDrop.endTime) {
        throw new MintPreflightError(
          'STAGE_CLOSED',
          publicDrop.endTime === 0
            ? 'The SeaDrop public stage is not currently open.'
            : 'The SeaDrop public mint has ended.',
          { endTime: publicDrop.endTime, currentTime: blockTime },
        );
      }

      const stats = await readSeadropMintStats(reader, args.collection.contract, args.wallet).catch(
        () => null,
      );
      if (stats && stats.maxSupply > 0n) {
        const remainingSupply = stats.maxSupply - stats.currentTotalSupply;
        if (remainingSupply < BigInt(args.quantity)) {
          throw new MintPreflightError(
            'MINT_SOLD_OUT',
            remainingSupply === 0n
              ? 'The mint is sold out.'
              : `Only ${remainingSupply.toString()} mint(s) remain, but ${args.quantity} were requested.`,
            {
              currentTotalSupply: stats.currentTotalSupply.toString(),
              maxSupply: stats.maxSupply.toString(),
              remainingSupply: remainingSupply < 0n ? '0' : remainingSupply.toString(),
              requestedQuantity: args.quantity,
            },
          );
        }
      }
      if (publicDrop.maxTotalMintableByWallet > 0) {
        const minted = stats?.minterNumMinted ?? 0n;
        const remainingForWallet = BigInt(publicDrop.maxTotalMintableByWallet) - minted;
        if (remainingForWallet < BigInt(args.quantity)) {
          throw new MintPreflightError(
            'WALLET_MINT_LIMIT_REACHED',
            remainingForWallet <= 0n
              ? 'This wallet has reached the maximum number of NFTs allowed for this mint.'
              : `This wallet can mint ${remainingForWallet.toString()} more NFT(s), but ${args.quantity} were requested.`,
            {
              walletMinted: minted.toString(),
              maxTotalMintableByWallet: publicDrop.maxTotalMintableByWallet,
              remainingForWallet: remainingForWallet < 0n ? '0' : remainingForWallet.toString(),
              requestedQuantity: args.quantity,
            },
          );
        }
      }
    } else if (args.stage.type === 'allowlist') {
      if (stageStartTime !== undefined && blockTime < stageStartTime) {
        throw new MintPreflightError(
          'STAGE_NOT_OPEN',
          'The SeaDrop allowlist mint has not started yet.',
          {
            startTime: stageStartTime,
            currentTime: blockTime,
          },
        );
      }
      if (stageEndTime !== undefined && blockTime > stageEndTime) {
        throw new MintPreflightError('STAGE_CLOSED', 'The SeaDrop allowlist mint has ended.', {
          endTime: stageEndTime,
          currentTime: blockTime,
        });
      }
    }

    let data: `0x${string}`;
    let description: string;
    let mintValue = publicDrop.mintPrice * BigInt(args.quantity);

    if (args.stage.type === 'public') {
      const feeRecipient = publicDrop.restrictFeeRecipients
        ? await resolveAllowedFeeRecipient(reader, args.collection.contract, seaDrop, args.wallet)
        : args.wallet;
      data = encodeFunctionData({
        abi: SEADROP_MINT_ABI as Abi,
        functionName: 'mintPublic',
        args: [args.collection.contract, feeRecipient, args.wallet, BigInt(args.quantity)],
      });
      description = `seadrop mintPublic × ${args.quantity}`;
    } else if (args.stage.type === 'allowlist') {
      const root = await readSeadropAllowlistRoot(reader, args.collection.contract, seaDrop);
      if (!root) throw new Error('The allowlist stage is not configured');

      const payload =
        args.session?.raw ??
        (args.stage.raw as { allowlistPayload?: unknown } | undefined)?.allowlistPayload;
      if (!payload) throw new Error('Allowlist proof payload is required');

      const resolution = resolveAllowlistWallet(payload, args.wallet, root);
      if (!resolution.found || !resolution.entry) {
        throw new MintPreflightError(
          'ALLOWLIST_NOT_ELIGIBLE',
          'Wallet is not in the allowlist. This wallet is not eligible for the SeaDrop allowlist mint.',
          { wallet: args.wallet },
        );
      }

      const entry = resolution.entry;
      const params = mintParamsObject(entry.mintParams);
      const dropStats = (args.drop.raw as { stats?: { maxSupply?: bigint | string } } | undefined)
        ?.stats;
      const stageSupply = toBigInt(args.stage.supply) ?? toBigInt(dropStats?.maxSupply) ?? 0n;

      const mintPrice =
        toBigInt(params?.mintPrice) ?? toBigInt(entry.mintPrice) ?? publicDrop.mintPrice;
      const maxMintable =
        toBigInt(params?.maxTotalMintableByWallet) ??
        toBigInt(entry.maxMintable) ??
        BigInt(publicDrop.maxTotalMintableByWallet);

      const stats = await readSeadropMintStats(reader, args.collection.contract, args.wallet).catch(
        () => null,
      );
      if (stats && stats.maxSupply > 0n) {
        const remainingSupply = stats.maxSupply - stats.currentTotalSupply;
        if (remainingSupply < BigInt(args.quantity)) {
          throw new MintPreflightError(
            'MINT_SOLD_OUT',
            remainingSupply === 0n
              ? 'The mint is sold out.'
              : `Only ${remainingSupply.toString()} mint(s) remain, but ${args.quantity} were requested.`,
            {
              currentTotalSupply: stats.currentTotalSupply.toString(),
              maxSupply: stats.maxSupply.toString(),
              remainingSupply: remainingSupply < 0n ? '0' : remainingSupply.toString(),
              requestedQuantity: args.quantity,
            },
          );
        }
      }
      if (maxMintable > 0n) {
        const minted = stats?.minterNumMinted ?? 0n;
        const remainingForWallet = maxMintable - minted;
        if (remainingForWallet < BigInt(args.quantity)) {
          throw new MintPreflightError(
            'WALLET_MINT_LIMIT_REACHED',
            remainingForWallet <= 0n
              ? 'This wallet has reached the maximum number of NFTs allowed for this mint.'
              : `This wallet can mint ${remainingForWallet.toString()} more NFT(s), but ${args.quantity} were requested.`,
            {
              walletMinted: minted.toString(),
              maxTotalMintableByWallet: maxMintable.toString(),
              remainingForWallet: remainingForWallet < 0n ? '0' : remainingForWallet.toString(),
              requestedQuantity: args.quantity,
            },
          );
        }
      }

      const startTime =
        toBigInt(params?.startTime) ?? BigInt(stageStartTime ?? publicDrop.startTime);
      const endTime = toBigInt(params?.endTime) ?? BigInt(stageEndTime ?? publicDrop.endTime);
      const dropStageIndex = toBigInt(params?.dropStageIndex) ?? BigInt(args.stage.index);
      const maxTokenSupplyForStage = toBigInt(params?.maxTokenSupplyForStage) ?? stageSupply;
      const feeBps = toBigInt(params?.feeBps) ?? BigInt(publicDrop.feeBps);
      const restrictFeeRecipients =
        toBoolean(params?.restrictFeeRecipients) ?? publicDrop.restrictFeeRecipients;
      const feeRecipient = restrictFeeRecipients
        ? await resolveAllowedFeeRecipient(reader, args.collection.contract, seaDrop, args.wallet)
        : args.wallet;

      data = encodeFunctionData({
        abi: SEADROP_MINT_ABI as Abi,
        functionName: 'mintAllowList',
        args: [
          args.collection.contract,
          feeRecipient,
          args.wallet,
          BigInt(args.quantity),
          {
            mintPrice,
            maxTotalMintableByWallet: maxMintable,
            startTime,
            endTime,
            dropStageIndex,
            maxTokenSupplyForStage,
            feeBps,
            restrictFeeRecipients,
          },
          entry.proof,
        ],
      });
      mintValue = mintPrice * BigInt(args.quantity);
      description = `seadrop mintAllowList × ${args.quantity}`;
    } else {
      throw new Error(`SeaDrop stage "${args.stage.type}" is not verified for minting`);
    }

    return {
      chainId: chainIdFor(args.collection.chain),
      to: seaDrop,
      data,
      value: mintValue,
      description,
    };
  }

  explainError(error: unknown): MintExplanation {
    if (error instanceof MintPreflightError) {
      return {
        code: error.code,
        message: error.message,
        retryable: false,
        details: error.details,
      };
    }
    const text = error instanceof Error ? error.message : String(error);
    if (/insufficient funds/i.test(text)) {
      return {
        code: 'INSUFFICIENT_FUNDS',
        message: 'The wallet does not have enough native currency for this mint.',
        retryable: false,
      };
    }
    return {
      code: 'SIMULATION_REVERTED',
      message: text || 'The mint transaction would revert.',
      retryable: false,
    };
  }
}

async function resolveAllowedFeeRecipient(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}`,
  wallet: `0x${string}`,
): Promise<`0x${string}`> {
  const allowedRecipients = await readSeadropAllowedFeeRecipients(reader, nftContract, seaDrop);
  const walletRecipient = allowedRecipients.find(
    (recipient) => recipient.toLowerCase() === wallet.toLowerCase(),
  );
  const recipient = walletRecipient ?? allowedRecipients[0];
  if (!recipient) {
    throw new Error('SeaDrop restricts fee recipients, but none are configured');
  }
  return recipient;
}

type MintParamsRecord = Record<string, unknown>;

function isRecord(value: unknown): value is MintParamsRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mintParamsObject(value: unknown): MintParamsRecord | undefined {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return isRecord(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return isRecord(value) ? value : undefined;
}

function toBigInt(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
}

function toBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}
