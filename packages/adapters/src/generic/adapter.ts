import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { probeGenericDrop, readGenericMetadata } from './probe';

export class GenericAdapter implements MintAdapter {
  readonly platform = 'generic' as const;
  readonly capability = 'experimental' as const;

  supports(hint: TargetHint): boolean {
    return Boolean(hint.contract);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;

    const chain = hint.chain ?? 'ethereum';
    const reader = ctx.getReader(chain);
    const metadata = await readGenericMetadata(reader, hint.contract);

    return {
      chain,
      contract: hint.contract,
      platform: 'generic',
      name: metadata.name ?? 'Untitled collection',
      verified: false,
      ...(metadata.maxSupply !== undefined ? { maxSupply: metadata.maxSupply.toString() } : {}),
      ...(metadata.totalSupply !== undefined
        ? { totalSupply: metadata.totalSupply.toString() }
        : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'experimental',
      raw: metadata.symbol ? { symbol: metadata.symbol } : undefined,
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const probe = await probeGenericDrop(reader, collection.contract);

    const stages = probe.signature
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: 'Public',
            priceWei: probe.priceWei ?? 0n,
            currency: nativeCurrency(collection.chain),
            raw: probe,
          }),
        ]
      : [];

    return makeDrop({
      platform: 'generic',
      stages,
      capability: probe.signature && probe.priceWei !== undefined ? 'best-effort' : 'experimental',
      raw: probe,
    });
  }
}
