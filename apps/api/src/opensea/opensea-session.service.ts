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
  type OpenSeaUserPayload,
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
  address: string;
  nonce: string;
  issuedAt: string;
  cookies: OpenSeaCookieJar;
}

interface StoredSession {
  /** Mintiny account that created the session. */
  userId: string;
  /** Normalized wallet that completed the OpenSea SIWE flow. */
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

/**
 * OpenSea sessions are isolated per Mintiny user and wallet. The user id is
 * part of every key so one account can never read or overwrite another
 * account's session, even for the same wallet address. The address segment
 * keeps wallets isolated from each other.
 */
function sessionKey(userId: string, address: string): string {
  return `opensea:siwe:session:${userId}:${address}`;
}

function errorKey(userId: string, address: string): string {
  return `${sessionKey(userId, address)}:lastError`;
}

function challengeKey(userId: string, address: string): string {
  return `opensea:siwe:challenge:${userId}:${address}`;
}

/** Envelope AAD binds the ciphertext to both the account and the wallet. */
function envelopeAad(userId: string, address: string): string {
  return `opensea-siwe:${userId}:${address}`;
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

/** The wallet OpenSea reports for the verified sign-in, when it returns one. */
function openSeaUserAddress(user: OpenSeaUserPayload | null | undefined): string | undefined {
  const value = user?.wallet?.address ?? user?.address;
  return typeof value === 'string' && isAddress(value) ? value.toLowerCase() : undefined;
}

@Injectable()
export class OpenSeaSessionService {
  private readonly logger = new Logger('OpenSeaSessionService');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    @Inject(OPENSEA_SESSION_CLIENT) private readonly client: OpenSeaSessionClient,
  ) {}

  async challenge(userId: string, address: string): Promise<OpenSeaSiweChallenge> {
    const scope = this.scope(userId);
    const normalized = this.assertAddress(address);

    let nonce: { nonce: string; cookies: OpenSeaCookieJar };
    try {
      nonce = await this.client.requestNonce();
    } catch (error) {
      throw this.toAppError(error, 'OpenSea could not start a sign-in session');
    }

    const challenge = buildOpenSeaSiweChallenge(normalized, nonce.nonce);
    const pending: PendingChallenge = {
      address: normalized,
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      cookies: nonce.cookies,
    };

    try {
      await this.redis.set(
        challengeKey(scope, normalized),
        JSON.stringify(pending),
        'EX',
        CHALLENGE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn('Could not store the OpenSea sign-in challenge', {
        error: String(error),
      });
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'OpenSea sign-in is temporarily unavailable; try again',
        { cause: error },
      );
    }

    return challenge;
  }

  async verify(
    userId: string,
    address: string,
    input: { message: unknown; signature: string },
  ): Promise<OpenSeaSessionStatus> {
    const scope = this.scope(userId);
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

    const pending = await this.readJson<PendingChallenge>(challengeKey(scope, normalized));
    if (
      !pending ||
      pending.address !== normalized ||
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

      // OpenSea normally echoes the wallet it verified. When it does, make
      // sure the session is not being stored for a different address.
      const reported = openSeaUserAddress(verified.user);
      if (reported && reported !== normalized) {
        throw new AppError(
          'OPENSEA_AUTH_FAILED',
          'OpenSea verified a different wallet than the one requested',
        );
      }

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
        userId: scope,
        address: normalized,
        cookies: mergeSetCookies(verified.cookies, []),
        scopedToken: scoped.token,
        scopedTokenExpiresAt,
        accessToken: access.accessToken,
        accessTokenExpiresAt,
        scopes: scoped.scopes ?? ['read:eligibility'],
        verifiedAt: new Date(now).toISOString(),
      };
      await this.writeSession(scope, session);
      await this.redis
        .del(challengeKey(scope, normalized), errorKey(scope, normalized))
        .catch(() => undefined);

      return this.summarize(session);
    } catch (error) {
      const appError = this.toAppError(error, 'OpenSea sign-in failed');
      if (appError.code === 'OPENSEA_ENTITLEMENT_REQUIRED') {
        await this.recordError(scope, normalized, appError.code, appError.message);
      }
      throw appError;
    }
  }

  /**
   * Return the status of one wallet's session for the signed-in account. The
   * address is the connected wallet, never a stand-in for the sign-in wallet,
   * so switching wallets can only ever read the new wallet's own session.
   */
  async status(userId: string, address: string): Promise<OpenSeaSessionStatus> {
    const scope = this.scope(userId);
    const normalized = this.assertAddress(address);

    const session = await this.readSession(scope, normalized);
    if (session) {
      if (this.isExpired(session)) {
        await this.redis.del(sessionKey(scope, normalized)).catch(() => undefined);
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
        await this.writeSession(scope, refreshed);
        return this.summarize(refreshed);
      } catch (error) {
        if (error instanceof OpenSeaAuthError && error.status > 0 && error.status < 500) {
          await this.redis.del(sessionKey(scope, normalized)).catch(() => undefined);
          return this.revokedStatus(normalized);
        }
        // Preserve the stored session when OpenSea is temporarily unavailable.
        return this.summarize(session);
      }
    }

    const error = await this.readJson<{ code: string; message: string }>(
      errorKey(scope, normalized),
    );
    return {
      verified: false,
      address: normalized,
      ...(error ? { error } : {}),
    };
  }

  async disconnect(userId: string, address: string): Promise<void> {
    const scope = this.scope(userId);
    const normalized = this.assertAddress(address);
    await this.redis.del(
      sessionKey(scope, normalized),
      challengeKey(scope, normalized),
      errorKey(scope, normalized),
    );
  }

  /**
   * Resolve one persisted stage through OpenSea's authenticated endpoint for a
   * specific wallet. Sessions are keyed by (user, wallet), so a caller can only
   * ever use a session the same account created for that exact wallet.
   */
  async resolveStage(
    userId: string,
    slug: string,
    address: string,
    stageUuid: string,
    fallbackPriceWei: string,
  ): Promise<OpenSeaEligibilityResolution> {
    const scope = this.scope(userId);
    const normalized = this.assertAddress(address);
    const accessToken = await this.accessToken(scope, normalized);

    try {
      const payload = await this.client.getDropEligibility(slug, accessToken);
      return resolveOpenSeaStageEligibility(payload, stageUuid, fallbackPriceWei);
    } catch (error) {
      if (error instanceof OpenSeaAuthError && error.code === 'OPENSEA_SESSION_EXPIRED') {
        await this.redis.del(sessionKey(scope, normalized)).catch(() => undefined);
        throw new AppError(
          'OPENSEA_SESSION_EXPIRED',
          'The OpenSea session has expired; verify with OpenSea again',
        );
      }
      throw this.toAppError(error, 'OpenSea eligibility could not be checked');
    }
  }

  private async accessToken(userId: string, address: string): Promise<string> {
    const session = await this.readSession(userId, address);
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

    if (this.isExpired(session)) {
      await this.redis.del(sessionKey(userId, address)).catch(() => undefined);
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
      await this.writeSession(userId, updated);
      return access.accessToken;
    } catch (error) {
      await this.redis.del(sessionKey(userId, address)).catch(() => undefined);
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

  private async readSession(userId: string, address: string): Promise<StoredSession | null> {
    let sealed: string | null;
    try {
      sealed = await this.redis.get(sessionKey(userId, address));
    } catch (error) {
      this.logger.warn('Could not read an OpenSea session', { address, error: String(error) });
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'OpenSea session storage is temporarily unavailable; try again',
        { cause: error },
      );
    }
    if (!sealed) return null;
    try {
      const plaintext = await this.secretCipher().decrypt(sealed, envelopeAad(userId, address));
      const session = JSON.parse(plaintext) as StoredSession;
      // Defence in depth: a session must match both its key and its envelope.
      if (
        session.userId !== userId ||
        session.address !== address ||
        typeof session.scopedToken !== 'string' ||
        session.scopedToken.length === 0
      ) {
        this.logger.warn('Discarding an OpenSea session that does not match its key', { address });
        await this.redis.del(sessionKey(userId, address)).catch(() => undefined);
        return null;
      }
      return session;
    } catch (error) {
      this.logger.warn('Could not decrypt an OpenSea session', { address, error: String(error) });
      await this.redis.del(sessionKey(userId, address)).catch(() => undefined);
      return null;
    }
  }

  private async writeSession(userId: string, session: StoredSession): Promise<void> {
    let sealed: string;
    try {
      sealed = await this.secretCipher().encrypt(
        JSON.stringify(session),
        envelopeAad(userId, session.address),
      );
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'OpenSea session storage is not configured', {
        cause: error,
      });
    }
    await this.redis.set(
      sessionKey(userId, session.address),
      sealed,
      'EX',
      this.sessionTtlSeconds(session),
    );
  }

  private sessionTtlSeconds(session: StoredSession): number {
    const expires = session.scopedTokenExpiresAt
      ? Date.parse(session.scopedTokenExpiresAt)
      : Number.NaN;
    if (!Number.isFinite(expires)) return 60;
    return Math.max(60, Math.floor((expires - Date.now()) / 1000));
  }

  /** Fail closed when the scoped token is missing, malformed, or expired. */
  private isExpired(session: StoredSession): boolean {
    const expires = session.scopedTokenExpiresAt
      ? Date.parse(session.scopedTokenExpiresAt)
      : Number.NaN;
    return !Number.isFinite(expires) || expires <= Date.now();
  }

  private async recordError(
    userId: string,
    address: string,
    code: string,
    message: string,
  ): Promise<void> {
    await this.redis
      .set(errorKey(userId, address), JSON.stringify({ code, message }), 'EX', ERROR_TTL_SECONDS)
      .catch(() => undefined);
  }

  private async readJson<T>(key: string): Promise<T | null> {
    let raw: string | null;
    try {
      raw = await this.redis.get(key);
    } catch (error) {
      this.logger.warn('Could not read OpenSea sign-in state', { error: String(error) });
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'OpenSea sign-in is temporarily unavailable; try again',
        { cause: error },
      );
    }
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

  private scope(userId: string): string {
    const value = typeof userId === 'string' ? userId.trim() : '';
    if (!value) {
      throw new AppError('UNAUTHORIZED', 'A signed-in account is required');
    }
    return value;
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
