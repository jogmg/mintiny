import type {
  AdapterContext,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  NormalizedStage,
  PreparedMint,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency, unixToDate } from '../normalize';
import { readGenericMetadata } from '../generic/probe';
import { SEADROP_MINT_ABI, SEADROP_STANDARD_ADDRESS } from './abi';
import { resolveAllowlistWallet } from './allowlist';
import {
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

    if (
      publicDrop.startTime > 0 &&
      (blockTime < publicDrop.startTime ||
        (publicDrop.endTime > 0 && blockTime > publicDrop.endTime))
    ) {
      throw new Error('The SeaDrop stage is not currently open');
    }

    let data: `0x${string}`;
    let description: string;
    let mintValue = publicDrop.mintPrice * BigInt(args.quantity);

    if (args.stage.type === 'public') {
      data = encodeFunctionData({
        abi: SEADROP_MINT_ABI as Abi,
        functionName: 'mintPublic',
        args: [args.collection.contract, args.wallet, args.wallet, BigInt(args.quantity)],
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
        throw new Error('Wallet is not in the allowlist');
      }

      const entry = resolution.entry;
      const mintPrice =
        entry.mintPrice !== undefined ? BigInt(entry.mintPrice) : publicDrop.mintPrice;
      const maxMintable = entry.maxMintable ?? publicDrop.maxTotalMintableByWallet;
      const startTime = args.stage.startTime
        ? Math.floor(args.stage.startTime.getTime() / 1000)
        : publicDrop.startTime;
      const endTime = args.stage.endTime
        ? Math.floor(args.stage.endTime.getTime() / 1000)
        : publicDrop.endTime;
      const stats = args.drop.raw as { stats?: { maxSupply?: bigint } } | undefined;
      const supply = stats?.stats?.maxSupply ?? 0n;

      data = encodeFunctionData({
        abi: SEADROP_MINT_ABI as Abi,
        functionName: 'mintAllowList',
        args: [
          args.collection.contract,
          args.wallet,
          args.wallet,
          BigInt(args.quantity),
          {
            mintPrice,
            maxTotalMintableByWallet: BigInt(maxMintable),
            startTime: BigInt(startTime),
            endTime: BigInt(endTime),
            dropStageIndex: BigInt(args.stage.index || 1),
            maxTokenSupplyForStage: supply,
            feeBps: BigInt(publicDrop.feeBps),
            restrictFeeRecipients: publicDrop.restrictFeeRecipients,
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
      chainId: this.chainId(args.collection.chain),
      to: seaDrop,
      data,
      value: mintValue,
      description,
    };
  }

  explainError(error: unknown): MintExplanation {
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

  private chainId(chain: string): number {
    const ids: Record<string, number> = {
      ethereum: 1,
      base: 8453,
      polygon: 137,
      arbitrum: 42161,
      optimism: 10,
      zora: 7777777,
      bsc: 56,
      avalanche: 43114,
      bera: 80094,
      ink: 57073,
    };
    return ids[chain] ?? 1;
  }
}
