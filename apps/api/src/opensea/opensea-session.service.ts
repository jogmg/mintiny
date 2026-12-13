import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  OpenSeaAuthError,
  OpenSeaSessionClient,
  OPENSEA_SIWE_DOMAIN,
  OPENSEA_SIWE_STATEMENT,
  OPENSEA_SIWE_URI,
  buildOpenSeaSiweChallenge,
  mergeSetCookies,
  resolveOpenSeaStageEligibility,
  type OpenSeaCookieJar,
  type OpenSeaEligibilityResolution,
  type OpenSeaSiweChallenge,
  type OpenSeaSiweMessage,
} from '@mintiny/adapters';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import { createSecretCipher } from '@mintiny/vault';
import type IORedis from 'ioredis';
import { isAddress } from 'viem';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';

export const OPENSEA_SESSION_CLIENT = Symbol('OPENSEA_SESSION_CLIENT');

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const CHALLENGE_TTL_SECONDS = 5 * 60;
const ERROR_TTL_SECONDS = 60 * 60;
const JWT_REFRESH_MARGIN_MS = 60 * 1000;

interface PendingChallenge {
  nonce: string;
  issuedAt: string;
  cookies: OpenSeaCookieJar;
}

interface StoredSession {
  address: string;
  cookies: OpenSeaCookieJar;
  scopedToken: string;
  scopedTokenExpiresAt?: string;
  accessToken?: string;
  accessTokenExpiresAt?: string;
  scopes: string[];
  verifiedAt: string;
}

export interface OpenSeaSessionStatus {
  verified: boolean;
  address: string;
  scopes?: string[];
  verifiedAt?: string;
  expiresAt?: string;
  error?: { code: string; message: string };
}

function sessionKey(address: string): string {
  return `siwe:${address.toLowerCase()}`;
}

function errorKey(address: string): string {
  return `${sessionKey(address)}:lastError`;
}

function challengeKey(address: string): string {
  return `opensea:siwe:challenge:${address.toLowerCase()}`;
}

function isOpenSeaMessage(value: unknown): value is OpenSeaSiweMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return (
    message.domain === OPENSEA_SIWE_DOMAIN &&
    message.uri === OPENSEA_SIWE_URI &&
    message.statement === OPENSEA_SIWE_STATEMENT &&
    message.version === '1' &&
    message.chainId === '1' &&
    message.accountType === 'Ethereum' &&
    typeof message.address === 'string' &&
    typeof message.nonce === 'string' &&
    typeof message.issuedAt === 'string'
  );
}

@Injectable()
export class OpenSeaSessionService {
  private readonly logger = new Logger('OpenSeaSessionService');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    @Inject(OPENSEA_SESSION_CLIENT) private readonly client: OpenSeaSessionClient,
  ) {}

  async challenge(address: string): Promise<OpenSeaSiweChallenge> {
    const normalized = this.assertAddress(address);

    let nonce: { nonce: string; cookies: OpenSeaCookieJar };
    try {
      nonce = await this.client.requestNonce();
    } catch (error) {
      throw this.toAppError(error, 'OpenSea could not start a sign-in session');
    }

    const challenge = buildOpenSeaSiweChallenge(normalized, nonce.nonce);
    const pending: PendingChallenge = {
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      cookies: nonce.cookies,
    };

    await this.redis
      .set(challengeKey(normalized), JSON.stringify(pending), 'EX', CHALLENGE_TTL_SECONDS)
      .catch(() => undefined);

    return challenge;
  }

  async verify(
    address: string,
    input: { message: unknown; signature: string },
  ): Promise<OpenSeaSessionStatus> {
    const normalized = this.assertAddress(address);

    if (!input.signature || !/^0x[0-9a-fA-F]{10,}$/.test(input.signature)) {
      throw new AppError('VALIDATION_ERROR', 'A wallet signature is required');
    }
    if (!isOpenSeaMessage(input.message)) {
      throw new AppError('OPENSEA_AUTH_FAILED', 'The OpenSea sign-in message is invalid');
    }
    if (input.message.address.toLowerCase() !== normalized) {
      throw new AppError('OPENSEA_AUTH_FAILED', 'The signed wallet does not match this account');
    }

    const pending = await this.readJson<PendingChallenge>(challengeKey(normalized));
    if (
      !pending ||
      pending.nonce !== input.message.nonce ||
      pending.issuedAt !== input.message.issuedAt
    ) {
      throw new AppError(
        'OPENSEA_AUTH_FAILED',
        'The OpenSea sign-in challenge is unknown or has expired; start again',
      );
    }

    try {
      const verified = await this.client.verify({
        message: input.message,
        signature: input.signature,
        cookies: pending.cookies,
      });

      const scoped = await this.client.createScopedToken({
        cookies: verified.cookies,
        scopes: ['read:eligibility'],
        label: 'mintiny-eligibility',
        expiresInDays: 30,
      });

      const access = await this.client.exchangeScopedToken(scoped.token);
      const now = Date.now();
      const scopedTokenExpiresAt =
        scoped.expiresAt ?? new Date(now + SESSION_TTL_SECONDS * 1000).toISOString();
      const accessTokenExpiresAt = new Date(
        now + (access.expiresIn ?? 12 * 60 * 60) * 1000,
      ).toISOString();

      const session: StoredSession = {
        address: normalized,
        cookies: mergeSetCookies(verified.cookies, []),
        scopedToken: scoped.token,
        scopedTokenExpiresAt,
        accessToken: access.accessToken,
        accessTokenExpiresAt,
        scopes: scoped.scopes ?? ['read:eligibility'],
        verifiedAt: new Date(now).toISOString(),
      };
      await this.writeSession(session);
      await this.redis.del(challengeKey(normalized), errorKey(normalized)).catch(() => undefined);

      return this.summarize(session);
    } catch (error) {
      const appError = this.toAppError(error, 'OpenSea sign-in failed');
      if (appError.code === 'OPENSEA_ENTITLEMENT_REQUIRED') {
        await this.recordError(normalized, appError.code, appError.message);
      }
      throw appError;
    }
  }

  async status(address: string, connectedAddress?: string): Promise<OpenSeaSessionStatus> {
    const normalized = this.assertAddress(address);
    if (connectedAddress) {
      const normalizedConnected = this.assertAddress(connectedAddress);
      if (normalizedConnected !== normalized) {
        return { verified: false, address: normalizedConnected };
      }
    }

    const session = await this.readSession(normalized);
    if (session) {
      if (session.scopedTokenExpiresAt && Date.parse(session.scopedTokenExpiresAt) <= Date.now()) {
        await this.redis.del(sessionKey(normalized)).catch(() => undefined);
        return this.revokedStatus(normalized);
      }

      try {
        const access = await this.client.exchangeScopedToken(session.scopedToken);
        const refreshed: StoredSession = {
          ...session,
          accessToken: access.accessToken,
          accessTokenExpiresAt: new Date(
            Date.now() + (access.expiresIn ?? 12 * 60 * 60) * 1000,
          ).toISOString(),
        };
        await this.writeSession(refreshed);
        return this.summarize(refreshed);
      } catch (error) {
        if (error instanceof OpenSeaAuthError && error.status > 0 && error.status < 500) {
          await this.redis.del(sessionKey(normalized)).catch(() => undefined);
          return this.revokedStatus(normalized);
        }
        // Preserve the stored session when OpenSea is temporarily unavailable.
        return this.summarize(session);
      }
    }

    const error = await this.readJson<{ code: string; message: string }>(errorKey(normalized));
    return {
      verified: false,
      address: normalized,
      ...(error ? { error } : {}),
    };
  }

  async disconnect(address: string): Promise<void> {
    const normalized = this.assertAddress(address);
    await this.redis.del(sessionKey(normalized), challengeKey(normalized), errorKey(normalized));
  }

  /**
   * Resolve one persisted stage through OpenSea's authenticated endpoint.
   * Sessions are keyed by wallet, so the caller must have verified this exact
   * address with OpenSea first.
   */
  async resolveStage(
    slug: string,
    address: string,
    stageUuid: string,
    fallbackPriceWei: string,
  ): Promise<OpenSeaEligibilityResolution> {
    const normalized = this.assertAddress(address);
    const accessToken = await this.accessToken(normalized);

    try {
      const payload = await this.client.getDropEligibility(slug, accessToken);
      return resolveOpenSeaStageEligibility(payload, stageUuid, fallbackPriceWei);
    } catch (error) {
      if (error instanceof OpenSeaAuthError && error.code === 'OPENSEA_SESSION_EXPIRED') {
        await this.redis.del(sessionKey(normalized)).catch(() => undefined);
        throw new AppError(
          'OPENSEA_SESSION_EXPIRED',
          'The OpenSea session has expired; verify with OpenSea again',
        );
      }
      throw this.toAppError(error, 'OpenSea eligibility could not be checked');
    }
  }

  private async accessToken(address: string): Promise<string> {
    const session = await this.readSession(address);
    if (!session) {
      throw new AppError(
        'OPENSEA_SESSION_REQUIRED',
        'Verify this wallet with OpenSea before checking signed or GTD eligibility',
      );
    }

    if (
      session.accessToken &&
      session.accessTokenExpiresAt &&
      Date.parse(session.accessTokenExpiresAt) - JWT_REFRESH_MARGIN_MS > Date.now()
    ) {
      return session.accessToken;
    }

    if (session.scopedTokenExpiresAt && Date.parse(session.scopedTokenExpiresAt) <= Date.now()) {
      await this.redis.del(sessionKey(address)).catch(() => undefined);
      throw new AppError(
        'OPENSEA_SESSION_EXPIRED',
        'The OpenSea session has expired; verify with OpenSea again',
      );
    }

    try {
      const access = await this.client.exchangeScopedToken(session.scopedToken);
      const updated: StoredSession = {
        ...session,
        accessToken: access.accessToken,
        accessTokenExpiresAt: new Date(
          Date.now() + (access.expiresIn ?? 12 * 60 * 60) * 1000,
        ).toISOString(),
      };
      await this.writeSession(updated);
      return access.accessToken;
    } catch (error) {
      await this.redis.del(sessionKey(address)).catch(() => undefined);
      const appError = this.toAppError(error, 'The OpenSea session could not be refreshed');
      if (appError.code === 'OPENSEA_AUTH_FAILED') {
        throw new AppError(
          'OPENSEA_SESSION_EXPIRED',
          'The OpenSea session could not be refreshed; verify with OpenSea again',
        );
      }
      throw appError;
    }
  }

  private summarize(session: StoredSession): OpenSeaSessionStatus {
    return {
      verified: true,
      address: session.address,
      scopes: session.scopes,
      verifiedAt: session.verifiedAt,
      ...(session.scopedTokenExpiresAt ? { expiresAt: session.scopedTokenExpiresAt } : {}),
    };
  }

  private async readSession(address: string): Promise<StoredSession | null> {
    const sealed = await this.redis.get(sessionKey(address)).catch(() => null);
    if (!sealed) return null;
    try {
      const plaintext = await this.secretCipher().decrypt(sealed, `opensea-siwe:${address}`);
      return JSON.parse(plaintext) as StoredSession;
    } catch (error) {
      this.logger.warn('Could not decrypt an OpenSea session', { address, error: String(error) });
      await this.redis.del(sessionKey(address)).catch(() => undefined);
      return null;
    }
  }

  private async writeSession(session: StoredSession): Promise<void> {
    let sealed: string;
    try {
      sealed = await this.secretCipher().encrypt(
        JSON.stringify(session),
        `opensea-siwe:${session.address}`,
      );
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'OpenSea session storage is not configured', {
        cause: error,
      });
    }
    const ttl = session.scopedTokenExpiresAt
      ? Math.max(60, Math.floor((Date.parse(session.scopedTokenExpiresAt) - Date.now()) / 1000))
      : SESSION_TTL_SECONDS;
    await this.redis.set(sessionKey(session.address), sealed, 'EX', ttl);
  }

  private async recordError(address: string, code: string, message: string): Promise<void> {
    await this.redis
      .set(errorKey(address), JSON.stringify({ code, message }), 'EX', ERROR_TTL_SECONDS)
      .catch(() => undefined);
  }

  private async readJson<T>(key: string): Promise<T | null> {
    const raw = await this.redis.get(key).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private secretCipher() {
    return createSecretCipher({
      provider: this.env.KMS_PROVIDER ?? 'local',
      masterKey: this.env.MASTER_KEY,
      keyId: this.env.KMS_KEY_ID,
    });
  }

  private assertAddress(address: string): string {
    if (!isAddress(address)) {
      throw new AppError('VALIDATION_ERROR', 'A valid EVM address is required');
    }
    return address.toLowerCase();
  }

  private toAppError(error: unknown, fallback: string): AppError {
    if (error instanceof AppError) return error;
    if (error instanceof OpenSeaAuthError) {
      if (error.code === 'OPENSEA_ENTITLEMENT_REQUIRED') {
        return new AppError('OPENSEA_ENTITLEMENT_REQUIRED', error.message, {
          details: {
            action: 'Use an OpenSea account entitled to drop eligibility, then verify again',
          },
          cause: error,
        });
      }
      if (error.code === 'OPENSEA_SESSION_EXPIRED') {
        return new AppError('OPENSEA_SESSION_EXPIRED', error.message, { cause: error });
      }
      if (error.code === 'DEPENDENCY_UNAVAILABLE') {
        return new AppError('DEPENDENCY_UNAVAILABLE', error.message, { cause: error });
      }
      return new AppError('OPENSEA_AUTH_FAILED', error.message, { cause: error });
    }
    this.logger.warn(fallback, { error: String(error) });
    return new AppError('DEPENDENCY_UNAVAILABLE', fallback, { cause: error });
  }

  private revokedStatus(address: string): OpenSeaSessionStatus {
    return {
      verified: false,
      address,
      error: {
        code: 'OPENSEA_SESSION_EXPIRED',
        message: 'The OpenSea session was revoked or has expired; verify with OpenSea again',
      },
    };
  }
}
