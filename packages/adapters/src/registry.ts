import type { AdapterContext, MintAdapter, Platform, ResolveOutcome, TargetHint } from './types';
import { GenericAdapter } from './generic/adapter';
import { OpenSeaAdapter } from './opensea/adapter';
import { SeadropAdapter } from './seadrop/adapter';
import { ScatterAdapter } from './scatter/adapter';
import { ManifoldAdapter } from './manifold/adapter';
import { ZoraAdapter } from './zora/adapter';

export class AdapterRegistry {
  private readonly adapters: MintAdapter[] = [];

  register(adapter: MintAdapter): this {
    this.adapters.push(adapter);
    return this;
  }

  list(): readonly MintAdapter[] {
    return [...this.adapters];
  }

  find(platform: Platform): MintAdapter | undefined {
    return this.adapters.find((adapter) => adapter.platform === platform);
  }

  /**
   * Try adapters in priority order. The first adapter that resolves the hint
   * and produces a drop wins. A failing adapter does not block the next one;
   * the caller decides whether an empty result is an error.
   */
  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolveOutcome | null> {
    for (const adapter of this.adapters) {
      if (!adapter.supports(hint)) continue;

      try {
        const collection = await adapter.resolve(hint, ctx);
        if (!collection) continue;

        const drop = await adapter.fetchDrop(collection, ctx);
        return { collection, drop, adapter };
      } catch (error) {
        ctx.logger?.warn(`Adapter ${adapter.platform} failed to resolve target`, {
          input: hint.input,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return null;
  }
}

export function createDefaultRegistry(options: { opensea?: OpenSeaAdapter } = {}): AdapterRegistry {
  return new AdapterRegistry()
    .register(options.opensea ?? new OpenSeaAdapter())
    .register(new SeadropAdapter())
    .register(new ScatterAdapter())
    .register(new ManifoldAdapter())
    .register(new ZoraAdapter())
    .register(new GenericAdapter());
}
