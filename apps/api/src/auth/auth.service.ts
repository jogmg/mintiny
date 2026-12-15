import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import { Identity, Session, User, Wallet, newId, type SessionDoc } from '@mintiny/db';
import type IORedis from 'ioredis';
import { generateNonce, SiweMessage } from 'siwe';
import { isAddress } from 'viem';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';
import { durationToMs, TokenService } from './token.service';
import type { AccessPayload, AuthUser, NonceResponse, VerifyInput } from './auth.types';

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

export interface VerifyResult {
  user: unknown;
  address: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export interface RefreshResult {
  userId: string;
  address: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

const STEP_UP_TTL_SECONDS = 120;
/** A racing tab may present the token that was current just before rotation. */
const REFRESH_REUSE_GRACE_MS = 60_000;

@Injectable()
export class AuthService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    private readonly tokens: TokenService,
  ) {}

  async createNonce(address: string): Promise<NonceResponse> {
    if (!isAddress(address)) {
      throw new AppError('VALIDATION_ERROR', 'A valid EVM address is required');
    }

    const nonce = generateNonce();
    try {
      await this.redis.set(`nonce:${address.toLowerCase()}`, nonce, 'EX', 300);
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Sign-in is temporarily unavailable', {
        cause: error,
      });
    }

    return {
      nonce,
      domain: this.env.SIWE_DOMAIN,
      uri: this.env.SIWE_URI,
      issuedAt: new Date().toISOString(),
      statement: 'Sign in to Mintiny. This signature does not move funds.',
    };
  }

  /**
   * Issue a short-lived SIWE challenge for a sensitive action. The challenge is
   * stored under a purpose/resource key so it cannot be replayed against a
   * different wallet or a normal sign-in nonce.
   */
  async createStepUpChallenge(
    address: string,
    key: string,
    statement: string,
  ): Promise<NonceResponse> {
    if (!isAddress(address)) {
      throw new AppError('VALIDATION_ERROR', 'A valid EVM address is required');
    }

    const nonce = generateNonce();
    try {
      await this.redis.set(`stepup:${key}`, nonce, 'EX', STEP_UP_TTL_SECONDS);
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Re-authentication is temporarily unavailable', {
        cause: error,
      });
    }

    return {
      nonce,
      domain: this.env.SIWE_DOMAIN,
      uri: this.env.SIWE_URI,
      issuedAt: new Date().toISOString(),
      statement,
    };
  }

  /**
   * Verify a step-up SIWE signature and consume its challenge. The signature
   * must come from the address that owns the current authenticated session.
   */
  async verifyStepUp(input: VerifyInput, address: string, key: string): Promise<void> {
    let message: SiweMessage;
    try {
      message = new SiweMessage(input.message);
    } catch {
      throw new AppError('SIWE_SIGNATURE_INVALID', 'The re-authentication message is invalid');
    }

    if (message.domain !== this.env.SIWE_DOMAIN) {
      throw new AppError(
        'SIWE_DOMAIN_MISMATCH',
        'The re-authentication domain does not match this app',
      );
    }
    if (message.uri !== this.env.SIWE_URI) {
      throw new AppError('SIWE_URI_MISMATCH', 'The re-authentication URI does not match this app');
    }
    if (message.expirationTime && Date.parse(message.expirationTime) <= Date.now()) {
      throw new AppError('SIWE_EXPIRED', 'The re-authentication message has expired');
    }
    if (message.address.toLowerCase() !== address.toLowerCase()) {
      throw new AppError(
        'SIWE_SIGNATURE_INVALID',
        'The re-authentication signature must come from your signed-in wallet',
      );
    }

    const nonceKey = `stepup:${key}`;
    let storedNonce: string | null;
    try {
      storedNonce = await this.redis.get(nonceKey);
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Re-authentication is temporarily unavailable', {
        cause: error,
      });
    }

    if (!storedNonce || storedNonce !== message.nonce) {
      throw new AppError(
        'SIWE_NONCE_INVALID',
        'The re-authentication nonce is unknown or already used',
      );
    }

    let valid = false;
    try {
      const verification = await message.verify({
        signature: input.signature,
        domain: this.env.SIWE_DOMAIN,
        nonce: storedNonce,
        time: new Date().toISOString(),
      });
      valid = verification.success;
    } catch {
      valid = false;
    }

    if (!valid) {
      throw new AppError(
        'SIWE_SIGNATURE_INVALID',
        'The re-authentication signature could not be verified',
      );
    }

    try {
      await this.redis.del(nonceKey);
    } catch {
      // A challenge that cannot be deleted expires in two minutes anyway.
    }
  }

  /**
   * Verify a bearer/cookie access token and confirm the backing session is
   * still live. Shared by the HTTP guard and the WebSocket gateway so both
   * transports reject revoked sessions the same way.
   */
  async authenticateAccess(token: string): Promise<AuthUser> {
    let payload: AccessPayload;
    try {
      payload = this.tokens.verifyAccess(token);
    } catch {
      throw new AppError('UNAUTHORIZED', 'Your session is invalid or has expired');
    }

    const session = await Session.findById(payload.sid).lean();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      throw new AppError('UNAUTHORIZED', 'Your session is invalid or has expired');
    }

    return {
      userId: payload.sub,
      sessionId: payload.sid,
      address: payload.address,
    };
  }

  async verify(input: VerifyInput, meta: SessionMeta): Promise<VerifyResult> {
    let message: SiweMessage;
    try {
      message = new SiweMessage(input.message);
    } catch {
      throw new AppError('SIWE_SIGNATURE_INVALID', 'The sign-in message is invalid');
    }

    if (message.domain !== this.env.SIWE_DOMAIN) {
      throw new AppError('SIWE_DOMAIN_MISMATCH', 'The sign-in domain does not match this app');
    }
    if (message.uri !== this.env.SIWE_URI) {
      throw new AppError('SIWE_URI_MISMATCH', 'The sign-in URI does not match this app');
    }
    if (message.expirationTime && Date.parse(message.expirationTime) <= Date.now()) {
      throw new AppError('SIWE_EXPIRED', 'The sign-in message has expired');
    }

    const address = message.address.toLowerCase();
    const nonceKey = `nonce:${address}`;
    let storedNonce: string | null;
    try {
      storedNonce = await this.redis.get(nonceKey);
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Sign-in is temporarily unavailable', {
        cause: error,
      });
    }

    if (!storedNonce || storedNonce !== message.nonce) {
      throw new AppError('SIWE_NONCE_INVALID', 'The sign-in nonce is unknown or already used');
    }

    let valid = false;
    try {
      const verification = await message.verify({
        signature: input.signature,
        domain: this.env.SIWE_DOMAIN,
        nonce: storedNonce,
        time: new Date().toISOString(),
      });
      valid = verification.success;
    } catch {
      valid = false;
    }

    if (!valid) {
      throw new AppError('SIWE_SIGNATURE_INVALID', 'The signature could not be verified');
    }

    try {
      await this.redis.del(nonceKey);
    } catch {
      // A nonce that cannot be deleted expires in five minutes anyway.
    }

    const wallet = await this.findOrCreateAccount(address);
    const user = await User.findById(wallet.userId);
    if (!user || user.deletedAt) {
      throw new AppError('FORBIDDEN', 'This account is not available');
    }

    return this.issueSession(user, address, meta);
  }

  async refresh(refreshToken: string): Promise<RefreshResult> {
    let payload;
    try {
      payload = this.tokens.verifyRefresh(refreshToken);
    } catch {
      throw new AppError('UNAUTHORIZED', 'The refresh token is invalid or expired');
    }

    const session = await Session.findById(payload.sid);
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      throw new AppError('UNAUTHORIZED', 'The session has expired');
    }

    const now = new Date();
    const presented = this.tokens.hash(refreshToken);
    if (!this.matchesRefreshToken(session, presented, now)) {
      await Session.updateMany({ family: session.family }, { $set: { revokedAt: now } });
      throw new AppError('UNAUTHORIZED', 'Refresh token reuse detected; sign in again');
    }

    const nextRefresh = this.tokens.signRefresh({
      sub: session.userId,
      sid: session._id,
      address: payload.address,
      family: session.family,
    });
    session.previousRefreshHash = session.refreshHash;
    session.previousRefreshExpiresAt = new Date(now.getTime() + REFRESH_REUSE_GRACE_MS);
    session.refreshHash = this.tokens.hash(nextRefresh);
    session.expiresAt = new Date(now.getTime() + durationToMs(this.env.REFRESH_TOKEN_TTL));
    await session.save();

    const accessToken = this.tokens.signAccess({
      sub: session.userId,
      sid: session._id,
      address: payload.address,
    });

    return {
      userId: session.userId,
      address: payload.address,
      accessToken,
      refreshToken: nextRefresh,
      expiresAt: new Date(Date.now() + durationToMs(this.env.ACCESS_TOKEN_TTL)).toISOString(),
    };
  }

  async logout(sessionId: string): Promise<void> {
    await Session.updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
  }

  /**
   * Refresh tokens are single-use, but two tabs can race the same rotation.
   * Accept the token that was current until shortly before this rotation so a
   * concurrent tab is not mistaken for token theft and does not revoke the
   * whole session family.
   */
  private matchesRefreshToken(
    session: Pick<SessionDoc, 'refreshHash' | 'previousRefreshHash' | 'previousRefreshExpiresAt'>,
    presented: string,
    now: Date,
  ): boolean {
    if (this.tokens.safeEqual(session.refreshHash, presented)) return true;

    const previousUntil = session.previousRefreshExpiresAt?.getTime();
    return Boolean(
      session.previousRefreshHash &&
        previousUntil !== undefined &&
        previousUntil > now.getTime() &&
        this.tokens.safeEqual(session.previousRefreshHash, presented),
    );
  }

  async me(userId: string, address: string): Promise<unknown> {
    const [user, wallets, identities] = await Promise.all([
      User.findById(userId),
      Wallet.find({ userId }).sort({ createdAt: 1 }),
      Identity.find({ userId }).sort({ linkedAt: 1 }),
    ]);

    if (!user || user.deletedAt) {
      throw new AppError('UNAUTHORIZED', 'This account is no longer available');
    }

    return {
      user: user.toJSON(),
      wallets: wallets.map((wallet) => wallet.toJSON()),
      identities: identities.map((identity) => identity.toJSON()),
      session: { address },
    };
  }

  private async findOrCreateAccount(address: string) {
    const existingWallet = await Wallet.findOne({ address });
    if (existingWallet) {
      const existingUser = await User.findById(existingWallet.userId);
      if (existingUser) return existingWallet;
    }

    const user = await User.create({
      displayName: `${address.slice(0, 6)}…${address.slice(-4)}`,
    });

    if (existingWallet) {
      existingWallet.userId = user._id;
      await existingWallet.save();
      return existingWallet;
    }

    return Wallet.create({
      userId: user._id,
      address,
      custody: 'external',
      label: 'Sign-in wallet',
    });
  }

  private async issueSession(
    user: { _id: string; toJSON: () => unknown },
    address: string,
    meta: SessionMeta,
  ): Promise<VerifyResult> {
    const sessionId = newId();
    const family = newId();
    const refreshToken = this.tokens.signRefresh({
      sub: user._id,
      sid: sessionId,
      address,
      family,
    });

    await Session.create({
      _id: sessionId,
      userId: user._id,
      refreshHash: this.tokens.hash(refreshToken),
      family,
      userAgent: meta.userAgent?.slice(0, 300),
      ipHash: meta.ip ? this.tokens.hashIp(meta.ip) : undefined,
      expiresAt: new Date(Date.now() + durationToMs(this.env.REFRESH_TOKEN_TTL)),
    });

    const accessToken = this.tokens.signAccess({ sub: user._id, sid: sessionId, address });

    return {
      user: user.toJSON(),
      address,
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + durationToMs(this.env.ACCESS_TOKEN_TTL)).toISOString(),
    };
  }
}
