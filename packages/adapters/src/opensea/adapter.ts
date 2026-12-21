import type {
  AdapterContext,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  NormalizedStage,
  PreparedMint,
  ResolvedCollection,
  Socials,
  TargetHint,
} from '../types';
import { MintPreflightError } from '../types';
import { GenericAdapter } from '../generic/adapter';
import { readGenericSupply, type GenericSupply } from '../generic/probe';
import { SeadropAdapter } from '../seadrop/adapter';
import { readSeadropMintStats } from '../seadrop/reads';
import {
  OpenSeaClient,
  normalizeOpenSeaChain,
  type OpenSeaCollectionPayload,
  type OpenSeaDropPayload,
  type OpenSeaLookup,
} from './client';
import { mapOpenSeaDrop } from './drop';

const CONTRACT_RE = /^0x[0-9a-fA-F]{40}$/;
const SUPPLY_LOOKUP_TIMEOUT_MS = 4_000;

export class OpenSeaAdapter implements MintAdapter {
  readonly platform = 'opensea' as const;
  readonly capability = 'best-effort' as const;

  constructor(
    private readonly client?: OpenSeaClient,
    private readonly seadrop: MintAdapter = new SeadropAdapter(),
    private readonly generic: MintAdapter = new GenericAdapter(),
  ) {}

  supports(hint: TargetHint): boolean {
    return hint.platform === 'opensea' || Boolean(hint.slug && hint.platform === undefined);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    const lookup = await this.lookup(hint, ctx);
    if (!lookup) return null;

    const payload = lookup.payload;
    const contract =
      hint.contract ?? payload.contracts?.find((item) => CONTRACT_RE.test(item.address))?.address;
    if (!contract || !CONTRACT_RE.test(contract)) return null;

    const chain =
      hint.chain ??
      normalizeOpenSeaChain(payload.contracts?.find((item) => item.address === contract)?.chain) ??
      normalizeOpenSeaChain(payload.contracts?.[0]?.chain) ??
      'ethereum';

    const collection: ResolvedCollection = {
      chain,
      contract: contract.toLowerCase() as `0x${string}`,
      platform: 'opensea',
      ...((payload.collection ?? hint.slug) ? { slug: payload.collection ?? hint.slug } : {}),
      name: payload.name ?? 'Untitled collection',
      ...(payload.description ? { description: payload.description } : {}),
      ...(payload.image_url ? { image: payload.image_url } : {}),
      ...(payload.banner_image_url ? { banner: payload.banner_image_url } : {}),
      verified: payload.safelist_status === 'verified',
      ...(payload.total_supply !== undefined ? { totalSupply: String(payload.total_supply) } : {}),
      socials: socialsFor(payload),
      ...(payload.owner ? { deployer: payload.owner } : {}),
      capability: lookup.source === 'api' ? 'best-effort' : 'experimental',
      raw: { source: lookup.source, payload },
    };

    return enrichSupply(collection, ctx);
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const client = this.clientFor(ctx);

    // Prefer the OS2/Drops timeline when the collection has a slug. A missing
    // drop (404) or rejected key (401) returns null and falls through to the
    // on-chain SeaDrop/generic probes.
    if (collection.slug) {
      const payload = await client.getDropBySlug(collection.slug).catch(() => null);
      if (payload && dropMatchesCollection(payload, collection) && payload.stages?.length) {
        return mapOpenSeaDrop(payload, collection.chain);
      }

      ctx.logger?.debug?.('OpenSea drop timeline unavailable; using on-chain fallback', {
        slug: collection.slug,
        found: Boolean(payload),
        stages: payload?.stages?.length ?? 0,
      });
    }

    const hint: TargetHint = {
      input: collection.contract,
      chain: collection.chain,
      contract: collection.contract,
      platform: 'seadrop',
    };

    const seadropCollection = await this.seadrop.resolve(hint, ctx).catch(() => null);
    if (seadropCollection) {
      const drop = await this.seadrop.fetchDrop(seadropCollection, ctx);
      return {
        ...drop,
        raw: { source: 'seadrop', seaDrop: seadropCollection.raw },
      };
    }

    const genericCollection = (await this.generic.resolve(hint, ctx).catch(() => null)) ?? {
      ...collection,
      platform: 'generic' as const,
    };
    const drop = await this.generic.fetchDrop(genericCollection, ctx);

    return {
      ...drop,
      capability: drop.capability === 'verified' ? 'best-effort' : drop.capability,
      raw: { source: 'generic', probe: drop.raw },
    };
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new MintPreflightError(
        'VALIDATION_ERROR',
        'Mint quantity must be a positive integer.',
        { quantity: args.quantity },
      );
    }

    const now = Math.floor(args.ctx.now().getTime() / 1000);
    if (args.stage.startTime) {
      const startTime = Math.floor(args.stage.startTime.getTime() / 1000);
      if (now < startTime) {
        throw new MintPreflightError(
          'STAGE_NOT_OPEN',
          `The ${args.stage.label} mint stage has not started yet.`,
          { stageId: args.stage.index, startTime, currentTime: now },
        );
      }
    }
    if (args.stage.endTime) {
      const endTime = Math.floor(args.stage.endTime.getTime() / 1000);
      if (now > endTime) {
        throw new MintPreflightError(
          'STAGE_CLOSED',
          `The ${args.stage.label} mint stage has ended.`,
          { stageId: args.stage.index, endTime, currentTime: now },
        );
      }
    }

    // The OS2 timeline is display metadata. The actual mint is always the
    // underlying SeaDrop or generic contract, so re-resolve it on-chain and
    // delegate to the adapter that can build verified calldata.
    const seadrop = await this.delegate(args, this.seadrop);
    if (seadrop) return seadrop;

    const generic = await this.delegate(args, this.generic);
    if (generic) return generic;

    // Both delegates need on-chain reads. If the chain itself is unreachable,
    // report the dependency instead of claiming the contract is unsupported.
    try {
      await args.ctx.getReader(args.collection.chain).getBlockTimestamp();
    } catch (cause) {
      throw new MintPreflightError(
        'DEPENDENCY_UNAVAILABLE',
        `Could not read ${args.collection.chain} while building this mint. Check the chain RPC configuration and try again.`,
        {
          contract: args.collection.contract,
          chain: args.collection.chain,
          reason: cause instanceof Error ? cause.message : String(cause),
        },
      );
    }

    throw new MintPreflightError(
      'SIMULATION_REVERTED',
      `No supported mint implementation was found for contract ${args.collection.contract} on ${args.collection.chain} in the ${args.stage.label} stage.`,
      {
        contract: args.collection.contract,
        chain: args.collection.chain,
        stageType: args.stage.type,
        stageLabel: args.stage.label,
      },
    );
  }

  private async delegate(args: MintBuildArgs, adapter: MintAdapter): Promise<PreparedMint | null> {
    if (!adapter.buildMint) return null;

    const hint: TargetHint = {
      input: args.collection.contract,
      chain: args.collection.chain,
      contract: args.collection.contract,
      platform: adapter.platform,
    };
    const resolved = await adapter.resolve(hint, args.ctx).catch(() => null);
    if (!resolved) return null;

    const drop = await adapter.fetchDrop(resolved, args.ctx).catch(() => null);
    if (!drop) return null;

    const stage = matchStage(drop.stages, args.stage);
    if (!stage) return null;

    return adapter.buildMint({ ...args, collection: resolved, drop, stage });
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
      message: text || 'The OpenSea mint transaction would revert.',
      retryable: false,
    };
  }

  private clientFor(ctx: AdapterContext): OpenSeaClient {
    return (
      this.client ??
      new OpenSeaClient({
        apiUrl: ctx.opensea?.apiUrl ?? 'https://api.opensea.io/api/v2',
        ...(ctx.opensea?.apiKey ? { apiKey: ctx.opensea.apiKey } : {}),
        fetch: ctx.fetch,
        ...(ctx.cache ? { cache: ctx.cache } : {}),
      })
    );
  }

  private async lookup(hint: TargetHint, ctx: AdapterContext): Promise<OpenSeaLookup | null> {
    const client = this.clientFor(ctx);

    if (hint.slug) return client.getCollectionBySlug(hint.slug);
    if (hint.contract) {
      return client.getCollectionByContract(hint.chain ?? 'ethereum', hint.contract);
    }
    return client.resolveUrl(hint.input);
  }
}

function dropMatchesCollection(
  payload: OpenSeaDropPayload,
  collection: ResolvedCollection,
): boolean {
  const address = payload.contract_address;
  if (!address) return true;
  return address.toLowerCase() === collection.contract.toLowerCase();
}

/**
 * Match the OS2 display stage to the on-chain stage built by the delegated
 * adapter. Type is the strongest signal; index is a fallback because the OS2
 * timeline can omit stages that exist on-chain.
 */
function matchStage(
  stages: NormalizedStage[],
  requested: NormalizedStage,
): NormalizedStage | undefined {
  if (requested.type === 'allowlist') {
    return (
      stages.find((stage) => stage.type === 'allowlist') ??
      stages.find((stage) => stage.type === 'signed') ??
      stages.find((stage) => stage.type === 'gtd')
    );
  }
  if (requested.type === 'signed' || requested.type === 'gtd') {
    return (
      stages.find((stage) => stage.type === 'signed') ??
      stages.find((stage) => stage.type === 'gtd') ??
      stages.find((stage) => stage.type === 'allowlist')
    );
  }
  return (
    stages.find((stage) => stage.type === requested.type) ??
    stages.find((stage) => stage.index === requested.index)
  );
}

/**
 * OpenSea's collection payload does not include max supply. Probe the contract
 * on-chain (SeaDrop `getMintStats` first, then common ERC-721 supply getters)
 * so the collection card can show a real cap instead of an em dash. RPC reads
 * are best effort and bounded so an unavailable node never delays resolution.
 */
async function enrichSupply(
  collection: ResolvedCollection,
  ctx: AdapterContext,
): Promise<ResolvedCollection> {
  if (collection.maxSupply !== undefined) return collection;

  let reader: ReturnType<AdapterContext['getReader']>;
  try {
    reader = ctx.getReader(collection.chain);
  } catch {
    return collection;
  }

  const supply = await withTimeout(
    loadSupply(reader, collection.contract),
    SUPPLY_LOOKUP_TIMEOUT_MS,
  );
  if (!supply) return collection;

  return {
    ...collection,
    ...(supply.maxSupply ? { maxSupply: supply.maxSupply } : {}),
    ...(collection.totalSupply === undefined && supply.totalSupply !== undefined
      ? { totalSupply: supply.totalSupply }
      : {}),
  };
}

async function loadSupply(
  reader: ReturnType<AdapterContext['getReader']>,
  contract: `0x${string}`,
): Promise<{ maxSupply?: string; totalSupply?: string }> {
  const [generic, stats] = await Promise.all([
    readGenericSupply(reader, contract).catch((): GenericSupply => ({})),
    readSeadropMintStats(reader, contract).catch(() => null),
  ]);

  const maxSupply =
    stats && stats.maxSupply > 0n
      ? stats.maxSupply.toString()
      : generic.maxSupply !== undefined
        ? generic.maxSupply.toString()
        : undefined;
  const totalSupply = stats ? stats.currentTotalSupply.toString() : generic.totalSupply?.toString();

  return {
    ...(maxSupply ? { maxSupply } : {}),
    ...(totalSupply !== undefined ? { totalSupply } : {}),
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function socialsFor(payload: OpenSeaCollectionPayload): Socials {
  return {
    ...((payload.project_url ?? payload.external_url)
      ? { website: payload.project_url ?? payload.external_url }
      : {}),
    ...(payload.twitter_username
      ? { twitter: `https://x.com/${payload.twitter_username.replace(/^@/, '')}` }
      : {}),
    ...(payload.discord_url ? { discord: payload.discord_url } : {}),
    ...(payload.telegram_url ? { telegram: payload.telegram_url } : {}),
  };
}
