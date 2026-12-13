import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  fetchAllowlistPayload,
  fetchScatterEligibleLists,
  resolveAllowlistWallet,
  SEADROP_ABI,
  SEADROP_STANDARD_ADDRESS,
  ZERO_MERKLE_ROOT,
} from '@mintiny/adapters';
import { createChainClient, isChainKey, type ChainKey, type RpcConfig } from '@mintiny/chains';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import { Drop, EligibilityCheck, NftCollection, Stage, type StageDoc } from '@mintiny/db';
import type IORedis from 'ioredis';
import { parseAbiItem } from 'viem';
import { ENV } from '../config/env';
import { OpenSeaSessionService } from '../opensea/opensea-session.service';
import { REDIS } from '../redis/redis.module';

export interface EligibilityResult {
  wallet: `0x${string}`;
  stageId: string;
  stage: string;
  result: 'eligible' | 'ineligible' | 'unknown' | 'entitlement_required';
  priceWei: string;
  maxMintable?: number;
  reason: string;
  confidence: 'on-chain' | 'authenticated' | 'inferred';
  publicFallback: boolean;
  checkedAt: string;
}

const CACHE_TTL_SECONDS = 60;

@Injectable()
export class EligibilityService {
  private readonly logger = new Logger('EligibilityService');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    @Inject(OpenSeaSessionService) private readonly openSea: OpenSeaSessionService,
  ) {}

  async check(
    dropId: string,
    stageId: string | undefined,
    wallets: `0x${string}`[],
    userId?: string,
    onProgress?: (progress: {
      index: number;
      total: number;
      result: EligibilityResult;
    }) => void | Promise<void>,
  ) {
    if (wallets.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Supply at least one wallet address');
    }

    const drop = await Drop.findById(dropId);
    if (!drop) throw new AppError('NOT_FOUND', 'Drop was not found');

    const collection = await NftCollection.findById(drop.collectionId);
    if (!collection) throw new AppError('NOT_FOUND', 'Collection was not found');

    const stages = await Stage.find({ dropId: drop._id }).sort({ index: 1 });
    const selected = stageId ? stages.find((stage) => stage._id === stageId) : undefined;
    if (stageId && !selected) throw new AppError('NOT_FOUND', 'Stage was not found');

    const targets = selected ? [selected] : stages;
    const results: EligibilityResult[] = [];
    const uniqueWallets = [
      ...new Set(wallets.map((address) => address.toLowerCase() as `0x${string}`)),
    ];
    const total = uniqueWallets.length * targets.length;

    for (const wallet of uniqueWallets) {
      for (const stage of targets) {
        let result: EligibilityResult;
        try {
          result = await this.checkStage(
            collection.chain,
            collection.contract.toLowerCase() as `0x${string}`,
            stage,
            wallet as `0x${string}`,
            collection.platform,
            collection.slug,
            userId,
          );
        } catch (error) {
          this.logger.warn('Eligibility target check failed', {
            chain: collection.chain,
            contract: collection.contract,
            stageId: stage._id,
            wallet,
            error: String(error),
          });
          const appError = error instanceof AppError ? error : undefined;
          result = {
            wallet,
            stageId: stage._id,
            stage: stage.label,
            result:
              appError?.code === 'OPENSEA_ENTITLEMENT_REQUIRED'
                ? 'entitlement_required'
                : 'unknown',
            priceWei: stage.priceWei,
            ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
            reason:
              appError?.code === 'OPENSEA_ENTITLEMENT_REQUIRED'
                ? 'This OpenSea account is not entitled to read drop eligibility'
                : 'The eligibility check failed; try again or use the public stage if available',
            confidence: 'authenticated',
            publicFallback:
              (await Stage.exists({ dropId: stage.dropId, type: 'public' }).catch(() => null)) !=
              null,
            checkedAt: new Date().toISOString(),
          };
        }

        results.push(result);
        await onProgress?.({ index: results.length, total, result });
      }
    }

    await Promise.all(
      results.map((result) =>
        EligibilityCheck.findOneAndUpdate(
          { walletId: result.wallet, stageId: result.stageId },
          {
            $set: {
              result: result.result,
              priceWei: result.priceWei,
              ...(result.maxMintable !== undefined ? { maxMintable: result.maxMintable } : {}),
              reason: result.reason,
              confidence: result.confidence,
              checkedAt: new Date(result.checkedAt),
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ),
      ),
    ).catch((error) => {
      this.logger.warn('Could not persist eligibility results', { error: String(error) });
    });

    return { dropId, collection: collection._id, wallets: uniqueWallets.length, results };
  }

  private async checkStage(
    chain: string,
    contract: `0x${string}`,
    stage: StageDoc,
    wallet: `0x${string}`,
    platform?: 'opensea' | 'seadrop' | 'scatter' | 'manifold' | 'zora' | 'generic',
    slug?: string,
    userId?: string,
  ): Promise<EligibilityResult> {
    // Authenticated results depend on the caller's own OpenSea session, so the
    // account is part of the cache key as well as the wallet and stage.
    const cacheKey = `elig:v2:${userId ?? 'anonymous'}:${chain}:${contract}:${stage._id}:${wallet}`;
    const cached = await this.redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as EligibilityResult;
      } catch {
        await this.redis.del(cacheKey).catch(() => undefined);
      }
    }

    let result: EligibilityResult;

    if (stage.type === 'public') {
      result = {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'eligible',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason: 'Public mint stage',
        confidence: 'on-chain',
        publicFallback: true,
        checkedAt: new Date().toISOString(),
      };
    } else if (stage.type === 'allowlist') {
      if (platform === 'scatter') {
        result = await this.checkScatterAllowlist(stage, wallet, slug);
      } else {
        const stageUuid = openSeaStageUuid(stage);
        if (platform === 'opensea' && slug && stageUuid) {
          const openSeaResult = await this.checkOpenSeaStage(
            stage,
            wallet,
            slug,
            stageUuid,
            userId,
          );
          if (openSeaResult.result !== 'unknown') {
            result = openSeaResult;
          } else {
            result = await this.checkAllowlist(chain, contract, stage, wallet);
          }
        } else {
          result = await this.checkAllowlist(chain, contract, stage, wallet);
        }
      }
    } else if (stage.type === 'signed' || stage.type === 'gtd') {
      const stageUuid = openSeaStageUuid(stage);
      if (platform === 'opensea' && slug && stageUuid) {
        result = await this.checkOpenSeaStage(stage, wallet, slug, stageUuid, userId);
      } else {
        result = {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'unknown',
          priceWei: stage.priceWei,
          ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
          reason:
            platform === 'opensea' && !stageUuid
              ? 'OpenSea stage id is unavailable; refresh this drop and try again'
              : 'Authenticated eligibility is required for this signed or GTD stage',
          confidence: 'authenticated',
          publicFallback: false,
          checkedAt: new Date().toISOString(),
        };
      }
    } else if (stage.type === 'token-gated') {
      result = {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason:
          'Token-gated eligibility cannot be verified until a token ownership check is available',
        confidence: 'inferred',
        publicFallback: false,
        checkedAt: new Date().toISOString(),
      };
    } else {
      result = {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        reason: 'This stage type is not supported for eligibility checks',
        confidence: 'inferred',
        publicFallback: false,
        checkedAt: new Date().toISOString(),
      };
    }

    const cacheable = !(
      ((platform === 'opensea' &&
        (stage.type === 'signed' || stage.type === 'gtd' || stage.type === 'allowlist')) ||
        stage.type === 'allowlist') &&
      (result.result === 'unknown' || result.result === 'entitlement_required')
    );
    if (cacheable) {
      await this.redis
        .set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS)
        .catch(() => undefined);
    }
    return result;
  }

  private async checkAllowlist(
    chain: string,
    contract: `0x${string}`,
    stage: StageDoc,
    wallet: `0x${string}`,
  ): Promise<EligibilityResult> {
    const checkedAt = new Date().toISOString();
    const publicFallback = (await Stage.exists({ dropId: stage.dropId, type: 'public' })) != null;

    if (!isChainKey(chain)) {
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        reason: 'This chain is not configured for on-chain eligibility checks',
        confidence: 'inferred',
        publicFallback,
        checkedAt,
      };
    }

    try {
      const client = createChainClient(chain as ChainKey, this.env as unknown as RpcConfig, {
        timeoutMs: this.env.RPC_TIMEOUT_MS,
      });
      const root = await client.readContract({
        address: SEADROP_STANDARD_ADDRESS,
        abi: SEADROP_ABI,
        functionName: 'getAllowListMerkleRoot',
        args: [contract],
      });

      if (!root || root === ZERO_MERKLE_ROOT) {
        return {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'unknown',
          priceWei: stage.priceWei,
          reason: 'No Merkle allowlist is configured for this collection',
          confidence: 'on-chain',
          publicFallback,
          checkedAt,
        };
      }

      const uri = await this.readAllowlistUri(client, contract);
      if (!uri) {
        return {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'unknown',
          priceWei: stage.priceWei,
          reason: 'The allowlist URI could not be resolved from the latest chain event',
          confidence: 'on-chain',
          publicFallback,
          checkedAt,
        };
      }

      const payload = await fetchAllowlistPayload(
        (url) => globalThis.fetch(url),
        uri,
        this.env.IPFS_GATEWAYS.split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      );
      if (!payload) {
        return {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'unknown',
          priceWei: stage.priceWei,
          reason: 'The allowlist tree could not be fetched or parsed',
          confidence: 'inferred',
          publicFallback,
          checkedAt,
        };
      }

      const resolved = resolveAllowlistWallet(payload, wallet, root as `0x${string}`);
      if (resolved.found && resolved.entry) {
        return {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'eligible',
          priceWei: resolved.entry.mintPrice ?? stage.priceWei,
          ...(resolved.entry.maxMintable !== undefined
            ? { maxMintable: resolved.entry.maxMintable }
            : stage.maxPerWallet !== undefined
              ? { maxMintable: stage.maxPerWallet }
              : {}),
          reason: 'Wallet is present in the verified Merkle allowlist',
          confidence: 'on-chain',
          publicFallback,
          checkedAt,
        };
      }

      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'ineligible',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason: publicFallback
          ? 'Wallet is not in the allowlist; the public stage may still be available'
          : 'Wallet is not in the allowlist and no public fallback stage is available',
        confidence: 'on-chain',
        publicFallback,
        checkedAt,
      };
    } catch (error) {
      this.logger.warn('Eligibility check failed', {
        chain,
        contract,
        stageId: stage._id,
        error: String(error),
      });
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        reason: 'The allowlist could not be checked because the chain read failed',
        confidence: 'inferred',
        publicFallback,
        checkedAt,
      };
    }
  }

  private async checkScatterAllowlist(
    stage: StageDoc,
    wallet: `0x${string}`,
    slug?: string,
  ): Promise<EligibilityResult> {
    const checkedAt = new Date().toISOString();
    const publicFallback = (await Stage.exists({ dropId: stage.dropId, type: 'public' })) != null;

    if (!slug) {
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason: 'The Scatter collection slug is missing',
        confidence: 'inferred',
        publicFallback,
        checkedAt,
      };
    }

    const resolution = await fetchScatterEligibleLists({
      fetch: globalThis.fetch,
      apiUrl: this.env.SCATTER_API_URL,
      slug,
      wallet,
      ...(scatterListId(stage) ? { stageListId: scatterListId(stage) } : {}),
    });

    if (resolution.eligible) {
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'eligible',
        priceWei: resolution.priceWei ?? stage.priceWei,
        ...(resolution.maxMintable !== undefined
          ? { maxMintable: resolution.maxMintable }
          : stage.maxPerWallet !== undefined
            ? { maxMintable: stage.maxPerWallet }
            : {}),
        reason: resolution.reason,
        confidence: 'authenticated',
        publicFallback,
        checkedAt,
      };
    }

    return {
      wallet,
      stageId: stage._id,
      stage: stage.label,
      result: 'ineligible',
      priceWei: stage.priceWei,
      ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
      reason: publicFallback
        ? `${resolution.reason}; the public stage may still be available`
        : `${resolution.reason}; no public fallback stage is available`,
      confidence: 'inferred',
      publicFallback,
      checkedAt,
    };
  }

  private async checkOpenSeaStage(
    stage: StageDoc,
    wallet: `0x${string}`,
    slug: string,
    stageUuid: string,
    userId?: string,
  ): Promise<EligibilityResult> {
    const checkedAt = new Date().toISOString();
    const publicFallback = (await Stage.exists({ dropId: stage.dropId, type: 'public' })) != null;

    if (!userId) {
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: 'unknown',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason:
          'Sign in to check OpenSea eligibility; the authenticated session belongs to the signed-in account',
        confidence: 'authenticated',
        publicFallback,
        checkedAt,
      };
    }

    try {
      const resolution = await this.openSea.resolveStage(
        userId,
        slug,
        wallet,
        stageUuid,
        stage.priceWei,
      );
      if (!resolution.found) {
        return {
          wallet,
          stageId: stage._id,
          stage: stage.label,
          result: 'unknown',
          priceWei: stage.priceWei,
          ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
          reason: resolution.reason,
          confidence: 'authenticated',
          publicFallback,
          checkedAt,
        };
      }

      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: resolution.eligible ? 'eligible' : 'ineligible',
        priceWei: resolution.priceWei ?? stage.priceWei,
        ...(resolution.maxMintable !== undefined
          ? { maxMintable: resolution.maxMintable }
          : stage.maxPerWallet !== undefined
            ? { maxMintable: stage.maxPerWallet }
            : {}),
        reason:
          publicFallback && !resolution.eligible
            ? `${resolution.reason}; the public stage may still be available`
            : resolution.reason,
        confidence: 'authenticated',
        publicFallback,
        checkedAt,
      };
    } catch (error) {
      const appError = error instanceof AppError ? error : undefined;
      const entitlementRequired = appError?.code === 'OPENSEA_ENTITLEMENT_REQUIRED';
      const message =
        appError?.message ?? 'OpenSea eligibility could not be checked for this stage';
      return {
        wallet,
        stageId: stage._id,
        stage: stage.label,
        result: entitlementRequired ? 'entitlement_required' : 'unknown',
        priceWei: stage.priceWei,
        ...(stage.maxPerWallet !== undefined ? { maxMintable: stage.maxPerWallet } : {}),
        reason: entitlementRequired
          ? 'This OpenSea account is not entitled to read drop eligibility'
          : publicFallback
            ? `${message}; the public stage may still be available`
            : message,
        confidence: 'authenticated',
        publicFallback,
        checkedAt,
      };
    }
  }

  private async readAllowlistUri(
    client: ReturnType<typeof createChainClient>,
    contract: `0x${string}`,
  ): Promise<string | undefined> {
    const event = parseAbiItem(
      'event AllowListUpdated(address indexed nftContract, string allowListURI)',
    );
    const logs = await client.getLogs({
      address: SEADROP_STANDARD_ADDRESS,
      event,
      args: { nftContract: contract },
      fromBlock: 0n,
      toBlock: 'latest',
    });
    const latest = logs.at(-1);
    if (!latest?.args?.allowListURI) return undefined;
    return latest.args.allowListURI;
  }
}

function scatterListId(stage: StageDoc): string | undefined {
  const raw = stage.raw;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const id = (raw as Record<string, unknown>).id;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

function openSeaStageUuid(stage: StageDoc): string | undefined {
  const raw = stage.raw;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const uuid = (raw as Record<string, unknown>).uuid;
  return typeof uuid === 'string' && uuid.length > 0 ? uuid : undefined;
}
