import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createDefaultRegistry,
  createViemReader,
  OpenSeaClient,
  readOpenSeaFloor,
  type AdapterCapability,
  type AdapterContext,
  type ChainReader,
  type NormalizedDrop,
  type ResolvedCollection,
  type Socials,
  type StageCurrency,
  type StageStatus,
  type StageType,
  type TargetHint,
} from '@mintiny/adapters';
import { createChainClient, isChainKey, type ChainKey, type RpcConfig } from '@mintiny/chains';
import type { Env } from '@mintiny/config';
import { AppError, parseTarget, type ParsedTarget } from '@mintiny/core';
import {
  Drop,
  NftCollection,
  Stage,
  type DropDoc,
  type NftCollectionDoc,
  type StageDoc,
} from '@mintiny/db';
import type IORedis from 'ioredis';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';
import type { ResolveInput } from './collections.schemas';

const RESOLVE_TTL_SECONDS = 300;
const COLLECTION_TTL_SECONDS = 120;
const FLOOR_CACHE_TTL_SECONDS = 45;

export interface FloorView {
  /** Human-readable amount, e.g. "0.42". */
  amount: string;
  /** Currency symbol, e.g. "ETH". */
  symbol: string;
  /** `verified` when a validated active listing agrees with OpenSea stats. */
  confidence: 'verified' | 'reported';
}

export interface CollectionView {
  id: string;
  chain: string;
  contract: string;
  slug?: string;
  platform: string;
  name: string;
  description?: string;
  image?: string;
  banner?: string;
  verified: boolean;
  maxSupply?: string;
  totalSupply?: string;
  floorPrice?: FloorView;
  socials: Socials;
  deployer?: string;
  capability: AdapterCapability;
}

export interface StageView {
  id: string;
  index: number;
  type: StageType;
  label: string;
  startTime?: number;
  endTime?: number;
  priceWei: string;
  currency: StageCurrency;
  maxPerWallet?: number;
  supply?: string;
  allowlistCount?: number;
  status: StageStatus;
}

export interface DropView {
  id: string;
  platform: string;
  platformRef?: string;
  capability: AdapterCapability;
  stages: StageView[];
}

export interface CollectionResponse {
  input: string;
  quantity: number;
  collection: CollectionView;
  drop: DropView;
  capability: AdapterCapability;
  degraded: boolean;
  cached: boolean;
}

interface PersistArgs {
  input: string;
  quantity: number;
  collectionDoc: NftCollectionDoc;
  dropDoc: DropDoc;
  stageDocs: StageDoc[];
  now: Date;
}

@Injectable()
export class CollectionsService {
  private readonly logger = new Logger('CollectionsService');
  private readonly registry = createDefaultRegistry();
  private readonly readers = new Map<string, ChainReader>();
  private readonly memoryCache = new Map<
    string,
    { expiresAt: number; response: CollectionResponse }
  >();
  private floorClientInstance?: OpenSeaClient;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async resolve(input: ResolveInput): Promise<CollectionResponse> {
    const parsed = parseTarget(input.input);
    const cacheKey = `resolve:v2:${hash(parsed.input)}`;

    if (!input.refresh) {
      const memoryCached = this.memoryCache.get(cacheKey);
      if (memoryCached && memoryCached.expiresAt > Date.now()) {
        return refreshStatuses(await this.attachFloor({ ...memoryCached.response, cached: true }));
      }
      this.memoryCache.delete(cacheKey);

      const cached = await this.readCache<CollectionResponse>(cacheKey);
      if (cached) {
        this.writeMemoryCache(cacheKey, cached);
        return refreshStatuses(await this.attachFloor({ ...cached, cached: true }));
      }

      if (parsed.chain && parsed.contract) {
        const byContract = await this.readCache<CollectionResponse>(
          contractCacheKey(parsed.chain, parsed.contract),
        );
        if (byContract) {
          this.writeMemoryCache(cacheKey, byContract);
          return refreshStatuses(await this.attachFloor({ ...byContract, cached: true }));
        }
      }
    }

    const outcome = await this.registry.resolve(hintFrom(parsed), this.context());
    if (!outcome) throw unresolvedError(parsed);

    const response = await this.persist({
      input: parsed.input,
      quantity: input.quantity ?? parsed.quantity,
      collection: outcome.collection,
      drop: outcome.drop,
    });

    await this.writeCache(cacheKey, response, RESOLVE_TTL_SECONDS);
    await this.writeCache(
      contractCacheKey(response.collection.chain, response.collection.contract),
      response,
      RESOLVE_TTL_SECONDS,
    );
    this.writeMemoryCache(cacheKey, response);

    return refreshStatuses(await this.attachFloor(response));
  }

  async getCollection(chain: string, address: string): Promise<CollectionResponse> {
    this.assertChain(chain);
    const contract = address.toLowerCase();
    const cacheKey = contractCacheKey(chain, contract);

    const cached = await this.readCache<CollectionResponse>(cacheKey);
    if (cached) return refreshStatuses(await this.attachFloor({ ...cached, cached: true }));

    const collectionDoc = await NftCollection.findOne({ chain, contract });
    if (!collectionDoc) {
      throw new AppError('NOT_FOUND', `No cached collection for ${chain}:${contract}`, {
        details: { chain, contract },
      });
    }

    const dropDoc = await Drop.findOne({ collectionId: collectionDoc._id });
    if (!dropDoc) {
      throw new AppError('NOT_FOUND', `No cached drop for ${chain}:${contract}`, {
        details: { chain, contract },
      });
    }

    const stageDocs = await Stage.find({ dropId: dropDoc._id }).sort({ index: 1 });
    const response = this.toResponse({
      input: `${contract} on ${chain}`,
      quantity: 1,
      collectionDoc,
      dropDoc,
      stageDocs,
      now: new Date(),
    });

    await this.writeCache(cacheKey, response, COLLECTION_TTL_SECONDS);
    return refreshStatuses(await this.attachFloor({ ...response, cached: true }));
  }

  async refresh(chain: string, address: string): Promise<CollectionResponse> {
    this.assertChain(chain);
    return this.resolve({ input: `${address} on ${chain}`, refresh: true });
  }

  private async persist(args: {
    input: string;
    quantity: number;
    collection: ResolvedCollection;
    drop: NormalizedDrop;
  }): Promise<CollectionResponse> {
    const { collection, drop } = args;
    const now = new Date();

    const collectionDoc = await NftCollection.findOneAndUpdate(
      { chain: collection.chain, contract: collection.contract },
      {
        $set: {
          chain: collection.chain,
          contract: collection.contract,
          slug: collection.slug,
          platform: collection.platform,
          name: collection.name,
          description: collection.description,
          image: collection.image,
          banner: collection.banner,
          verified: collection.verified,
          maxSupply: collection.maxSupply,
          totalSupply: collection.totalSupply,
          socials: collection.socials,
          deployer: collection.deployer,
          capability: collection.capability,
          fetchedAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (!collectionDoc) {
      throw new AppError('INTERNAL_ERROR', 'Failed to persist collection');
    }

    const dropDoc = await Drop.findOneAndUpdate(
      { collectionId: collectionDoc._id },
      {
        $set: {
          platform: drop.platform,
          platformRef: drop.platformRef,
          capability: drop.capability,
          fetchedAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (!dropDoc) {
      throw new AppError('INTERNAL_ERROR', 'Failed to persist drop');
    }

    let existingStages: StageDoc[] = [];
    try {
      existingStages = (await Stage.find({ dropId: dropDoc._id })) ?? [];
    } catch {
      existingStages = [];
    }

    await Stage.deleteMany({ dropId: dropDoc._id });
    await this.invalidateEligibilityCache(existingStages.map((stage) => stage._id));

    const stageDocs = drop.stages.length
      ? await Stage.insertMany(
          drop.stages.map((stage) => ({
            dropId: dropDoc._id,
            index: stage.index,
            type: stage.type,
            label: stage.label,
            startTime: stage.startTime,
            endTime: stage.endTime,
            priceWei: stage.priceWei,
            currency: stage.currency,
            maxPerWallet: stage.maxPerWallet,
            supply: stage.supply,
            allowlistCount: stage.allowlistCount,
            ...(stage.raw !== undefined ? { raw: stage.raw } : {}),
          })),
        )
      : [];

    return this.toResponse({
      input: args.input,
      quantity: args.quantity,
      collectionDoc,
      dropDoc,
      stageDocs,
      now,
    });
  }

  private toResponse(args: PersistArgs): CollectionResponse {
    const { collectionDoc, dropDoc, stageDocs, now } = args;
    const stages = stageDocs.map((stage) => toStageView(stage, now));
    const collection = toCollectionView(collectionDoc);
    const drop: DropView = {
      id: dropDoc._id,
      platform: dropDoc.platform,
      ...(dropDoc.platformRef ? { platformRef: dropDoc.platformRef } : {}),
      capability: dropDoc.capability,
      stages,
    };

    return {
      input: args.input,
      quantity: args.quantity,
      collection,
      drop,
      capability: drop.capability,
      degraded: hasLimitedDetails(collection, stages),
      cached: false,
    };
  }

  /**
   * Overlay the floor quote on a response without handing the 30-60s quote to
   * the longer-lived collection response cache. OpenSea floor lookups use
   * their own short-lived cache inside the client, and any failure degrades to
   * an omitted floor so the UI shows an em dash.
   */
  private async attachFloor(response: CollectionResponse): Promise<CollectionResponse> {
    const collection = { ...response.collection };
    delete collection.floorPrice;

    if (!collection.slug || !this.env.OPENSEA_API_KEY) {
      return { ...response, collection };
    }

    try {
      const floor = await readOpenSeaFloor(this.floorClient(), {
        slug: collection.slug,
        chain: collection.chain,
        contract: collection.contract,
      });
      return floor
        ? { ...response, collection: { ...collection, floorPrice: { ...floor } } }
        : { ...response, collection };
    } catch (error) {
      this.logger.debug(`Floor lookup failed for ${collection.slug}: ${errorMessage(error)}`);
      return { ...response, collection };
    }
  }

  private floorClient(): OpenSeaClient {
    if (!this.floorClientInstance) {
      this.floorClientInstance = new OpenSeaClient({
        apiUrl: this.env.OPENSEA_API_URL,
        ...(this.env.OPENSEA_API_KEY ? { apiKey: this.env.OPENSEA_API_KEY } : {}),
        cache: {
          get: (key) => this.readCache(key),
          set: (key, value, ttl) => this.writeCache(key, value, ttl),
          del: (key) => this.deleteCache(key),
        },
        cacheTtlSeconds: FLOOR_CACHE_TTL_SECONDS,
      });
    }
    return this.floorClientInstance;
  }

  private context(): AdapterContext {
    return {
      getReader: (chain) => this.readerFor(chain),
      fetch: (input, init) => fetch(input, init),
      now: () => new Date(),
      opensea: {
        ...(this.env.OPENSEA_API_KEY ? { apiKey: this.env.OPENSEA_API_KEY } : {}),
        apiUrl: this.env.OPENSEA_API_URL,
      },
      scatter: { apiUrl: this.env.SCATTER_API_URL },
      cache: {
        get: (key) => this.readCache(key),
        set: (key, value, ttl) => this.writeCache(key, value, ttl),
        del: (key) => this.deleteCache(key),
      },
      logger: {
        warn: (message, meta) => this.logger.warn({ ...meta }, message),
        debug: (message, meta) => this.logger.debug({ ...meta }, message),
      },
      features: {
        opensea: this.env.FEATURE_OPENSEA_ADAPTER,
        scatter: this.env.FEATURE_SCATTER_ADAPTER,
      },
    };
  }

  private readerFor(chain: string): ChainReader {
    this.assertChain(chain);
    const key = chain as ChainKey;
    const existing = this.readers.get(key);
    if (existing) return existing;

    const client = createChainClient(key, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 1,
    });
    const reader = createViemReader(client);
    this.readers.set(key, reader);
    return reader;
  }

  private assertChain(chain: string): void {
    if (!isChainKey(chain)) {
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${chain}"`, {
        details: { chain },
      });
    }
  }

  private async readCache<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch (error) {
      this.logger.debug(`Cache read failed for ${key}: ${errorMessage(error)}`);
      return undefined;
    }
  }

  private async writeCache(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      this.logger.debug(`Cache write failed for ${key}: ${errorMessage(error)}`);
    }
  }

  private async deleteCache(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch {
      // Cache is best effort.
    }
  }

  private writeMemoryCache(cacheKey: string, response: CollectionResponse): void {
    this.memoryCache.set(cacheKey, {
      expiresAt: Date.now() + 60_000,
      response,
    });
  }

  private async invalidateEligibilityCache(stageIds: string[]): Promise<void> {
    for (const stageId of stageIds) {
      let cursor = '0';
      do {
        try {
          const [next, keys] = await this.redis.scan(
            cursor,
            'MATCH',
            `elig:v2:*:*:*:${stageId}:*`,
            'COUNT',
            100,
          );
          cursor = next;
          if (keys.length) await this.redis.del(...keys);
        } catch {
          cursor = '0';
        }
      } while (cursor !== '0');
    }
  }
}

function hintFrom(parsed: ParsedTarget): TargetHint {
  return {
    input: parsed.input,
    platform: parsed.platform,
    ...(parsed.chain ? { chain: parsed.chain } : {}),
    ...(parsed.contract ? { contract: parsed.contract } : {}),
    ...(parsed.slug ? { slug: parsed.slug } : {}),
    ...(parsed.tokenId ? { tokenId: parsed.tokenId } : {}),
    ...(parsed.claimId ? { claimId: parsed.claimId } : {}),
  };
}

function unresolvedError(parsed: ParsedTarget): AppError {
  if (parsed.platform === 'scatter' || parsed.platform === 'manifold') {
    return new AppError(
      'UNSUPPORTED_PLATFORM',
      `Resolving ${parsed.platform} links needs the contract address for now. Paste the contract, or use an OpenSea link.`,
      { details: { input: parsed.input, platform: parsed.platform } },
    );
  }

  if (parsed.contract) {
    return new AppError(
      'NOT_FOUND',
      `No collection was found at ${parsed.contract}${parsed.chain ? ` on ${parsed.chain}` : ''}. Check that the address and chain are correct, or paste the collection link instead.`,
      {
        details: {
          input: parsed.input,
          contract: parsed.contract,
          ...(parsed.chain ? { chain: parsed.chain } : {}),
        },
      },
    );
  }

  return new AppError(
    'NOT_FOUND',
    `No collection was found for "${parsed.input}". Check the link, or paste the contract address with its chain.`,
    { details: { input: parsed.input } },
  );
}

/**
 * Flag a result as limited when it has neither a real collection profile nor
 * any concrete stage timing, pricing, supply, or wallet limits to show. Rich
 * best-effort results (for example OpenSea timelines or generic mints with a
 * detected price) should not carry the "best effort" warning.
 */
function hasLimitedDetails(collection: CollectionView, stages: StageView[]): boolean {
  const name = collection.name.trim();
  const hasCollectionProfile = name.length > 0 && name !== 'Untitled collection';
  const hasStageDetails = stages.some(
    (stage) =>
      stage.startTime !== undefined ||
      stage.endTime !== undefined ||
      stage.priceWei !== '0' ||
      stage.supply !== undefined ||
      stage.maxPerWallet !== undefined,
  );

  return !hasCollectionProfile || !hasStageDetails;
}

function contractCacheKey(chain: string, contract: string): string {
  return `collection:v2:${chain.toLowerCase()}:${contract.toLowerCase()}`;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

function toCollectionView(doc: NftCollectionDoc): CollectionView {
  return {
    id: doc._id,
    chain: doc.chain,
    contract: doc.contract,
    ...(doc.slug ? { slug: doc.slug } : {}),
    platform: doc.platform,
    name: doc.name,
    ...(doc.description ? { description: doc.description } : {}),
    ...(doc.image ? { image: doc.image } : {}),
    ...(doc.banner ? { banner: doc.banner } : {}),
    verified: doc.verified,
    ...(doc.maxSupply ? { maxSupply: doc.maxSupply } : {}),
    ...(doc.totalSupply ? { totalSupply: doc.totalSupply } : {}),
    socials: doc.socials ?? {},
    ...(doc.deployer ? { deployer: doc.deployer } : {}),
    capability: doc.capability,
  };
}

function toStageView(doc: StageDoc, now: Date): StageView {
  const startTime = doc.startTime ? unixSeconds(doc.startTime) : undefined;
  const endTime = doc.endTime ? unixSeconds(doc.endTime) : undefined;

  return {
    id: doc._id,
    index: doc.index,
    type: doc.type,
    label: doc.label,
    ...(startTime !== undefined ? { startTime } : {}),
    ...(endTime !== undefined ? { endTime } : {}),
    priceWei: doc.priceWei,
    currency: doc.currency,
    ...(doc.maxPerWallet !== undefined ? { maxPerWallet: doc.maxPerWallet } : {}),
    ...(doc.supply ? { supply: doc.supply } : {}),
    ...(doc.allowlistCount !== undefined ? { allowlistCount: doc.allowlistCount } : {}),
    status: statusFor(startTime, endTime, now),
  };
}

function refreshStatuses(response: CollectionResponse): CollectionResponse {
  const now = new Date();
  return {
    ...response,
    drop: {
      ...response.drop,
      stages: response.drop.stages.map((stage) => ({
        ...stage,
        status: statusFor(stage.startTime, stage.endTime, now),
      })),
    },
  };
}

function statusFor(
  startTime: number | undefined,
  endTime: number | undefined,
  now: Date,
): StageStatus {
  const current = unixSeconds(now);
  if (endTime !== undefined && endTime <= current) return 'ended';
  if (startTime !== undefined && startTime > current) return 'upcoming';
  if (startTime === undefined && endTime === undefined) return 'unknown';
  return 'live';
}

function unixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1_000);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
