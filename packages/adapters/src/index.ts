export type AdapterCapability = 'verified' | 'best-effort' | 'experimental';

export interface CollectionTarget {
  chain: string;
  contract: string;
  platform?: string;
  slug?: string;
}

export interface NormalizedStage {
  index: number;
  type: 'public' | 'allowlist' | 'signed' | 'gtd' | 'token-gated' | 'unknown';
  label: string;
  startTime?: string;
  endTime?: string;
  priceWei: string;
  currency: { symbol: string; address?: string; decimals: number };
  maxPerWallet?: number;
  supply?: string;
  allowlistCount?: number;
}

export interface NormalizedDrop {
  platform: string;
  platformRef?: string;
  stages: NormalizedStage[];
  capability: AdapterCapability;
  raw?: unknown;
}

export interface MintinyAdapter {
  readonly id: string;
  readonly capability: AdapterCapability;
  supports(target: CollectionTarget): boolean;
  fetchDrop(target: CollectionTarget): Promise<NormalizedDrop>;
}

export class AdapterRegistry {
  private readonly adapters: MintinyAdapter[] = [];

  register(adapter: MintinyAdapter): this {
    this.adapters.push(adapter);
    return this;
  }

  list(): readonly MintinyAdapter[] {
    return this.adapters;
  }

  find(target: CollectionTarget): MintinyAdapter | undefined {
    return this.adapters.find((adapter) => adapter.supports(target));
  }

  require(target: CollectionTarget): MintinyAdapter {
    const adapter = this.find(target);
    if (!adapter) {
      throw new Error(`No adapter supports ${target.chain}:${target.contract}`);
    }
    return adapter;
  }
}
