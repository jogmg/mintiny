import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  NormalizedStage,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency, unixToDate } from '../normalize';
import { readGenericMetadata } from '../generic/probe';
import { SEADROP_STANDARD_ADDRESS } from './abi';
import {
  readSeadropAllowlistRoot,
  readSeadropMechanisms,
  readSeadropMintStats,
  readSeadropPublicDrop,
  resolveSeadropAddress,
} from './reads';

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
}
