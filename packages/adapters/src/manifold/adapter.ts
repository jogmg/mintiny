import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { readGenericMetadata, probeGenericDrop } from '../generic/probe';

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
}
