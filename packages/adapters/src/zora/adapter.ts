import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { readGenericMetadata, probeGenericDrop } from '../generic/probe';

export class ZoraAdapter implements MintAdapter {
  readonly platform = 'zora' as const;
  readonly capability = 'best-effort' as const;

  supports(hint: TargetHint): boolean {
    return hint.platform === 'zora' && Boolean(hint.contract);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;
    const chain = hint.chain ?? 'zora';
    const reader = ctx.getReader(chain);
    const metadata = await readGenericMetadata(reader, hint.contract);

    return {
      chain,
      contract: hint.contract,
      platform: 'zora',
      name: metadata.name ?? 'Zora collection',
      verified: false,
      ...(metadata.maxSupply !== undefined ? { maxSupply: metadata.maxSupply.toString() } : {}),
      ...(metadata.totalSupply !== undefined
        ? { totalSupply: metadata.totalSupply.toString() }
        : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'best-effort',
      raw: { tokenId: hint.tokenId },
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const probe = await probeGenericDrop(reader, collection.contract);
    const tokenId = (collection.raw as { tokenId?: string } | undefined)?.tokenId;
    const stages = probe.signature
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: tokenId ? `Collect #${tokenId}` : 'Collect',
            priceWei: probe.priceWei ?? 0n,
            currency: nativeCurrency(collection.chain),
            raw: { ...probe, tokenId },
          }),
        ]
      : [];

    return makeDrop({
      platform: 'zora',
      platformRef: tokenId,
      stages,
      capability: probe.signature ? 'best-effort' : 'experimental',
      raw: { ...probe, tokenId },
    });
  }
}
