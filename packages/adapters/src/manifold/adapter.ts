import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
  MintBuildArgs,
  PreparedMint,
  MintExplanation,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { readGenericMetadata, probeGenericDrop } from '../generic/probe';
import { GenericAdapter } from '../generic/adapter';

export class ManifoldAdapter implements MintAdapter {
  readonly platform = 'manifold' as const;
  readonly capability = 'best-effort' as const;

  supports(hint: TargetHint): boolean {
    return hint.platform === 'manifold' && Boolean(hint.claimId);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;
    const chain = hint.chain ?? 'ethereum';
    const reader = ctx.getReader(chain);
    const metadata = await readGenericMetadata(reader, hint.contract);

    return {
      chain,
      contract: hint.contract,
      platform: 'manifold',
      name: metadata.name ?? `Manifold claim ${hint.claimId ?? ''}`.trim(),
      verified: false,
      ...(metadata.maxSupply !== undefined ? { maxSupply: metadata.maxSupply.toString() } : {}),
      ...(metadata.totalSupply !== undefined
        ? { totalSupply: metadata.totalSupply.toString() }
        : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'best-effort',
      raw: { claimId: hint.claimId },
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const probe = await probeGenericDrop(reader, collection.contract);
    const stages = probe.signature
      ? [
          makeStage({
            index: 0,
            type: 'unknown',
            label: 'Claim',
            priceWei: probe.priceWei ?? 0n,
            currency: nativeCurrency(collection.chain),
            raw: probe,
          }),
        ]
      : [];

    return makeDrop({
      platform: 'manifold',
      platformRef: (collection.raw as { claimId?: string } | undefined)?.claimId,
      stages,
      capability: probe.signature ? 'best-effort' : 'experimental',
      raw: probe,
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    // Quote time receives the persisted stage raw payload; use it when it still
    // contains a detected signature instead of re-probing the contract.
    const probe =
      persistedProbe(args.stage.raw) ??
      persistedProbe(args.drop.raw) ??
      (await probeGenericDrop(
        args.ctx.getReader(args.collection.chain),
        args.collection.contract,
      ));
    if (!probe.signature) throw new Error('No verified Manifold claim mint function is available');

    const prepared = await new GenericAdapter().buildMint({
      ...args,
      drop: { ...args.drop, raw: probe },
    });
    const claimId = resolveClaimId(args);
    return {
      ...prepared,
      description: `manifold claim${claimId ? ` ${claimId}` : ''} × ${args.quantity}`,
    };
  }

  explainError(error: unknown): MintExplanation {
    const text = error instanceof Error ? error.message : String(error);
    if (/insufficient funds/i.test(text)) {
      return {
        code: 'INSUFFICIENT_FUNDS',
        message: 'The wallet does not have enough native currency for this claim.',
        retryable: false,
      };
    }
    return {
      code: 'SIMULATION_REVERTED',
      message: text || 'The Manifold claim transaction would revert.',
      retryable: false,
    };
  }
}

interface PersistedProbe {
  signature?: string;
  priceWei?: bigint;
}

function persistedProbe(value: unknown): PersistedProbe | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.signature !== 'string' || record.signature.length === 0) return undefined;
  return {
    signature: record.signature,
    ...(typeof record.priceWei === 'bigint'
      ? { priceWei: record.priceWei }
      : typeof record.priceWei === 'string' && /^\d+$/.test(record.priceWei)
        ? { priceWei: BigInt(record.priceWei) }
        : {}),
  };
}

function resolveClaimId(args: MintBuildArgs): string | undefined {
  if (typeof args.drop.platformRef === 'string' && args.drop.platformRef.length > 0) {
    return args.drop.platformRef;
  }
  const raw = args.collection.raw as { claimId?: unknown } | undefined;
  return typeof raw?.claimId === 'string' && raw.claimId.length > 0 ? raw.claimId : undefined;
}
