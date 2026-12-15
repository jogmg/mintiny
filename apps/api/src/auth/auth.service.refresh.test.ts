import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findById: vi.fn(),
  updateMany: vi.fn(),
  updateOne: vi.fn(),
}));

vi.mock('@mintiny/db', () => ({
  Identity: {},
  Session: {
    findById: mocks.findById,
    updateMany: mocks.updateMany,
    updateOne: mocks.updateOne,
  },
  User: {},
  Wallet: {},
  newId: () => 'id_1',
}));

import { AuthService } from './auth.service';
import { TokenService } from './token.service';

const ADDRESS = '0x1111111111111111111111111111111111111111';
const USER_ID = 'user_1';
const SESSION_ID = 'sess_1';
const FAMILY = 'family_1';

const env = {
  JWT_SECRET: 'access-secret-value-for-tests-only',
  JWT_REFRESH_SECRET: 'refresh-secret-value-for-tests-only',
  ACCESS_TOKEN_TTL: '15m',
  REFRESH_TOKEN_TTL: '30d',
} as never;

function tokens(): TokenService {
  return new TokenService(env);
}

function service(tokenService: TokenService = tokens()) {
  const redis = { get: vi.fn(), set: vi.fn(), del: vi.fn() } as never;
  return new AuthService(env, redis, tokenService);
}

interface FakeSession {
  _id: string;
  userId: string;
  refreshHash: string;
  previousRefreshHash?: string;
  previousRefreshExpiresAt?: Date;
  family: string;
  expiresAt: Date;
  revokedAt?: Date;
  save: ReturnType<typeof vi.fn>;
}

function sessionWith(refreshToken: string, overrides: Partial<FakeSession> = {}): FakeSession {
  return {
    _id: SESSION_ID,
    userId: USER_ID,
    refreshHash: tokens().hash(refreshToken),
    family: FAMILY,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('AuthService refresh', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.updateMany.mockResolvedValue({ modifiedCount: 1 });
    mocks.updateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  it('rotates the refresh token and returns a fresh access token', async () => {
    const tokenService = tokens();
    const current = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    const session = sessionWith(current);
    mocks.findById.mockResolvedValue(session);

    const result = await service(tokenService).refresh(current);

    expect(result.userId).toBe(USER_ID);
    expect(result.address).toBe(ADDRESS);
    expect(result.refreshToken).not.toBe(current);
    expect(() => tokenService.verifyRefresh(result.refreshToken)).not.toThrow();
    expect(() => tokenService.verifyAccess(result.accessToken)).not.toThrow();

    // The presented token becomes the grace-window token; the new token is current.
    expect(session.previousRefreshHash).toBe(tokenService.hash(current));
    expect(session.refreshHash).toBe(tokenService.hash(result.refreshToken));
    expect(session.previousRefreshExpiresAt?.getTime()).toBeGreaterThan(Date.now());
    expect(session.save).toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('accepts the previous token inside the reuse grace window', async () => {
    const tokenService = tokens();
    const first = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });

    // Simulate a concurrent tab that still holds `first` after another tab rotated.
    const session = sessionWith('second-token', {
      previousRefreshHash: tokenService.hash(first),
      previousRefreshExpiresAt: new Date(Date.now() + 30_000),
    });
    mocks.findById.mockResolvedValue(session);

    const result = await service(tokenService).refresh(first);

    expect(result.refreshToken).not.toBe(first);
    expect(session.save).toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('revokes the family when an expired previous token is replayed', async () => {
    const tokenService = tokens();
    const stale = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    const session = sessionWith('second-token', {
      previousRefreshHash: tokenService.hash(stale),
      previousRefreshExpiresAt: new Date(Date.now() - 1_000),
    });
    mocks.findById.mockResolvedValue(session);

    await expect(service(tokenService).refresh(stale)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      { family: FAMILY },
      { $set: { revokedAt: expect.any(Date) } },
    );
    expect(session.save).not.toHaveBeenCalled();
  });

  it('revokes the family for a token that was never issued', async () => {
    const tokenService = tokens();
    const unknown = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    const session = sessionWith('a-different-token');
    mocks.findById.mockResolvedValue(session);

    await expect(service(tokenService).refresh(unknown)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      { family: FAMILY },
      { $set: { revokedAt: expect.any(Date) } },
    );
  });

  it('rejects a signed token whose session no longer exists', async () => {
    const tokenService = tokens();
    const token = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    mocks.findById.mockResolvedValue(null);

    await expect(service(tokenService).refresh(token)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a token for an expired session', async () => {
    const tokenService = tokens();
    const token = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    mocks.findById.mockResolvedValue(
      sessionWith(token, { expiresAt: new Date(Date.now() - 1_000) }),
    );

    await expect(service(tokenService).refresh(token)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a revoked session', async () => {
    const tokenService = tokens();
    const token = tokenService.signRefresh({
      sub: USER_ID,
      sid: SESSION_ID,
      address: ADDRESS,
      family: FAMILY,
    });
    mocks.findById.mockResolvedValue(sessionWith(token, { revokedAt: new Date() }));

    await expect(service(tokenService).refresh(token)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a malformed refresh token without touching the session', async () => {
    await expect(service().refresh('not-a-jwt')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    expect(mocks.findById).not.toHaveBeenCalled();
  });
});
