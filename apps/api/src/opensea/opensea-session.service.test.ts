import { describe, expect, it, vi } from 'vitest';
import { OpenSeaAuthError } from '@mintiny/adapters';
import type { Env } from '@mintiny/config';
import { decryptSecret, encryptSecret } from '@mintiny/vault';
import type IORedis from 'ioredis';
import { OpenSeaSessionService } from './opensea-session.service';

const USER = 'user_1';
const OTHER_USER = 'user_2';
const WALLET = '0x1111111111111111111111111111111111111111';
const OTHER_WALLET = '0x2222222222222222222222222222222222222222';
const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

function sessionKey(userId: string, address: string): string {
  return `opensea:siwe:session:${userId}:${address}`;
}

function challengeKey(userId: string, address: string): string {
  return `opensea:siwe:challenge:${userId}:${address}`;
}

function envelopeAad(userId: string, address: string): string {
  return `opensea-siwe:${userId}:${address}`;
}

function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ..._rest: unknown[]) => {
      store.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      let removed = 0;
      for (const key of keys) if (store.delete(key)) removed += 1;
      return removed;
    }),
  };
}

function fakeClient() {
  return {
    requestNonce: vi.fn(async () => ({ nonce: 'n-1', cookies: { __cf_bm: 'cf' } })),
    verify: vi.fn(async (input: { message: { address: string } }) => ({
      user: { address: input.message.address },
      cookies: { access_token: 'session', refresh_token: 'refresh', __cf_bm: 'cf' },
    })),
    createScopedToken: vi.fn(async () => ({
      id: 'pat-1',
      scopes: ['read:eligibility'],
      token: 'opaque-pat',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    })),
    exchangeScopedToken: vi.fn(async () => ({ accessToken: 'jwt-1', expiresIn: 3600 })),
    getDropEligibility: vi.fn(async () => ({
      stages: [
        {
          stage_uuid: 'stage-1',
          is_eligible: true,
          mints_remaining: '2',
          price: '5000000000000000',
        },
      ],
    })),
  };
}

function service(redis = fakeRedis(), client = fakeClient()) {
  const env = { MASTER_KEY } as Env;
  const instance = new OpenSeaSessionService(
    env,
    redis as unknown as IORedis,
    client as unknown as never,
  );
  return { instance, redis, client };
}

async function verifyWallet(
  instance: OpenSeaSessionService,
  userId: string,
  wallet: string,
): Promise<void> {
  const challenge = await instance.challenge(userId, wallet);
  await instance.verify(userId, wallet, {
    message: challenge.message,
    signature: '0x1234567890abcdef',
  });
}

describe('OpenSeaSessionService', () => {
  it('returns the exact sign-in text and stores the pending challenge per user and wallet', async () => {
    const { instance, redis } = service();
    const challenge = await instance.challenge(USER, WALLET);

    expect(challenge.message.domain).toBe('opensea.io');
    expect(challenge.message.accountType).toBe('Ethereum');
    expect(challenge.text).toContain('Nonce: n-1');
    expect(redis.store.has(challengeKey(USER, WALLET))).toBe(true);
    expect(redis.store.has(challengeKey(OTHER_USER, WALLET))).toBe(false);
  });

  it('verifies, creates a scoped token, exchanges it, and encrypts the session per user and wallet', async () => {
    const { instance, redis, client } = service();
    const challenge = await instance.challenge(USER, WALLET);

    const status = await instance.verify(USER, WALLET, {
      message: challenge.message,
      signature: '0x1234567890abcdef',
    });

    expect(status).toMatchObject({ verified: true, address: WALLET, scopes: ['read:eligibility'] });
    expect(client.verify).toHaveBeenCalledWith(
      expect.objectContaining({ message: challenge.message, signature: '0x1234567890abcdef' }),
    );
    expect(client.createScopedToken).toHaveBeenCalledWith(
      expect.objectContaining({ scopes: ['read:eligibility'] }),
    );
    expect(client.exchangeScopedToken).toHaveBeenCalledWith('opaque-pat');

    const sealed = redis.store.get(sessionKey(USER, WALLET));
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('opaque-pat');
    expect(sealed).not.toContain('jwt-1');
    expect(redis.store.has(challengeKey(USER, WALLET))).toBe(false);
  });

  it('rejects a message for a different wallet', async () => {
    const { instance } = service();
    const challenge = await instance.challenge(USER, WALLET);

    await expect(
      instance.verify(USER, OTHER_WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({ code: 'OPENSEA_AUTH_FAILED' });
  });

  it('rejects a message verified by OpenSea for a different wallet', async () => {
    const client = fakeClient();
    client.verify.mockResolvedValueOnce({
      user: { address: OTHER_WALLET },
      cookies: { access_token: 'session', refresh_token: 'refresh', __cf_bm: 'cf' },
    });
    const { instance, redis } = service(fakeRedis(), client);
    const challenge = await instance.challenge(USER, WALLET);

    await expect(
      instance.verify(USER, WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({ code: 'OPENSEA_AUTH_FAILED' });

    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(false);
    expect(client.createScopedToken).not.toHaveBeenCalled();
  });

  it('rejects an unknown or replayed challenge', async () => {
    const { instance } = service();
    const challenge = await instance.challenge(USER, WALLET);
    await instance.verify(USER, WALLET, {
      message: challenge.message,
      signature: '0x1234567890abcdef',
    });

    await expect(
      instance.verify(USER, WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({ code: 'OPENSEA_AUTH_FAILED' });
  });

  it('surfaces the OpenSea entitlement limitation and remembers it per wallet', async () => {
    const client = fakeClient();
    client.createScopedToken.mockRejectedValueOnce(
      new OpenSeaAuthError(
        'This OpenSea account is not entitled to read drop eligibility.',
        400,
        'OPENSEA_ENTITLEMENT_REQUIRED',
        true,
      ),
    );
    const { instance } = service(fakeRedis(), client);
    const challenge = await instance.challenge(USER, WALLET);

    await expect(
      instance.verify(USER, WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({
      code: 'OPENSEA_ENTITLEMENT_REQUIRED',
      details: { action: expect.stringContaining('OpenSea account') },
    });

    const status = await instance.status(USER, WALLET);
    expect(status).toMatchObject({
      verified: false,
      error: { code: 'OPENSEA_ENTITLEMENT_REQUIRED' },
    });

    // The remembered error belongs to this wallet only.
    await expect(instance.status(USER, OTHER_WALLET)).resolves.toEqual({
      verified: false,
      address: OTHER_WALLET,
    });
  });

  it('fails loudly when the sign-in challenge cannot be stored', async () => {
    const redis = fakeRedis();
    redis.set.mockRejectedValueOnce(
      new Error("Stream isn't writeable and enableOfflineQueue options is false"),
    );
    const { instance } = service(redis);

    await expect(instance.challenge(USER, WALLET)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'OpenSea sign-in is temporarily unavailable; try again',
    });
  });

  it('reports sign-in storage failures instead of an unknown challenge on verify', async () => {
    const { instance, redis } = service();
    const challenge = await instance.challenge(USER, WALLET);
    redis.get.mockRejectedValueOnce(new Error('redis unavailable'));

    await expect(
      instance.verify(USER, WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'OpenSea sign-in is temporarily unavailable; try again',
    });
  });

  it('reports session storage failures instead of treating the wallet as unverified', async () => {
    const { instance, redis } = service();
    redis.get.mockRejectedValueOnce(new Error('redis unavailable'));

    await expect(instance.status(USER, WALLET)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'OpenSea session storage is temporarily unavailable; try again',
    });
  });

  it('requires the signed-in account before using any session', async () => {
    const { instance } = service();
    await expect(instance.status('', WALLET)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('requires a session before checking a stage', async () => {
    const { instance } = service();
    await expect(
      instance.resolveStage(USER, 'a-drop', WALLET, 'stage-1', '1'),
    ).rejects.toMatchObject({
      code: 'OPENSEA_SESSION_REQUIRED',
    });
  });

  it('maps an eligible stage through the stored session', async () => {
    const { instance, client } = service();
    await verifyWallet(instance, USER, WALLET);

    const result = await instance.resolveStage(USER, 'a-drop', WALLET, 'stage-1', '1');

    expect(result).toMatchObject({
      found: true,
      eligible: true,
      maxMintable: 2,
      priceWei: '5000000000000000',
    });
    expect(client.getDropEligibility).toHaveBeenCalledWith('a-drop', 'jwt-1');
  });

  it('refreshes an expired wallet JWT with the stored scoped token', async () => {
    const { instance, redis, client } = service();
    await verifyWallet(instance, USER, WALLET);

    const key = sessionKey(USER, WALLET);
    const session = JSON.parse(
      decryptSecret(redis.store.get(key)!, MASTER_KEY, envelopeAad(USER, WALLET)),
    ) as Record<string, unknown>;
    session.accessTokenExpiresAt = new Date(Date.now() - 1000).toISOString();
    redis.store.set(
      key,
      encryptSecret(JSON.stringify(session), MASTER_KEY, envelopeAad(USER, WALLET)),
    );

    await instance.resolveStage(USER, 'a-drop', WALLET, 'stage-1', '1');

    expect(client.exchangeScopedToken).toHaveBeenCalledTimes(2);
    expect(client.getDropEligibility).toHaveBeenCalledTimes(1);
  });

  it('clears a session when OpenSea rejects the wallet token', async () => {
    const { instance, redis, client } = service();
    await verifyWallet(instance, USER, WALLET);
    client.getDropEligibility.mockRejectedValueOnce(
      new OpenSeaAuthError('Invalid or expired token', 401, 'OPENSEA_SESSION_EXPIRED'),
    );

    await expect(
      instance.resolveStage(USER, 'a-drop', WALLET, 'stage-1', '1'),
    ).rejects.toMatchObject({
      code: 'OPENSEA_SESSION_EXPIRED',
    });
    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(false);
  });

  it('disconnects only the requested wallet', async () => {
    const { instance, redis } = service();
    await verifyWallet(instance, USER, WALLET);
    await verifyWallet(instance, USER, OTHER_WALLET);

    await instance.disconnect(USER, WALLET);

    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(false);
    expect(redis.store.has(sessionKey(USER, OTHER_WALLET))).toBe(true);
    expect(await instance.status(USER, WALLET)).toMatchObject({ verified: false });
    expect(await instance.status(USER, OTHER_WALLET)).toMatchObject({ verified: true });
  });

  it('does not report a wallet session as verified for a different connected wallet', async () => {
    const { instance } = service();
    await verifyWallet(instance, USER, WALLET);

    await expect(instance.status(USER, OTHER_WALLET)).resolves.toEqual({
      verified: false,
      address: OTHER_WALLET,
    });
  });

  it('isolates the same wallet between different Mintiny accounts', async () => {
    const { instance, redis } = service();
    await verifyWallet(instance, USER, WALLET);

    expect(await instance.status(USER, WALLET)).toMatchObject({ verified: true });
    expect(await instance.status(OTHER_USER, WALLET)).toMatchObject({ verified: false });

    await expect(
      instance.resolveStage(OTHER_USER, 'a-drop', WALLET, 'stage-1', '1'),
    ).rejects.toMatchObject({ code: 'OPENSEA_SESSION_REQUIRED' });

    // A second account verifying the same address must not overwrite the first.
    await verifyWallet(instance, OTHER_USER, WALLET);
    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(true);
    expect(redis.store.has(sessionKey(OTHER_USER, WALLET))).toBe(true);
    expect(await instance.status(USER, WALLET)).toMatchObject({ verified: true });
    expect(await instance.status(OTHER_USER, WALLET)).toMatchObject({ verified: true });
  });

  it('restores a verified session when the wallet reconnects', async () => {
    const { instance, client } = service();
    await verifyWallet(instance, USER, WALLET);

    const status = await instance.status(USER, WALLET);

    expect(status).toMatchObject({
      verified: true,
      address: WALLET,
      scopes: ['read:eligibility'],
    });
    // Status refreshes the wallet JWT instead of requiring a new signature.
    expect(client.exchangeScopedToken).toHaveBeenCalledWith('opaque-pat');
  });

  it('treats an expired scoped token as unverified and allows re-verification', async () => {
    const { instance, redis } = service();
    await verifyWallet(instance, USER, WALLET);

    const key = sessionKey(USER, WALLET);
    const session = JSON.parse(
      decryptSecret(redis.store.get(key)!, MASTER_KEY, envelopeAad(USER, WALLET)),
    ) as Record<string, unknown>;
    session.scopedTokenExpiresAt = new Date(Date.now() - 1000).toISOString();
    redis.store.set(
      key,
      encryptSecret(JSON.stringify(session), MASTER_KEY, envelopeAad(USER, WALLET)),
    );

    await expect(instance.status(USER, WALLET)).resolves.toMatchObject({
      verified: false,
      error: { code: 'OPENSEA_SESSION_EXPIRED' },
    });
    expect(redis.store.has(key)).toBe(false);

    await verifyWallet(instance, USER, WALLET);
    await expect(instance.status(USER, WALLET)).resolves.toMatchObject({ verified: true });
  });

  it('discards a session that does not match its wallet key', async () => {
    const { instance, redis } = service();
    await verifyWallet(instance, USER, WALLET);

    // Copy one wallet's ciphertext under another wallet's key.
    redis.store.set(sessionKey(USER, OTHER_WALLET), redis.store.get(sessionKey(USER, WALLET))!);

    await expect(instance.status(USER, OTHER_WALLET)).resolves.toEqual({
      verified: false,
      address: OTHER_WALLET,
    });
    expect(redis.store.has(sessionKey(USER, OTHER_WALLET))).toBe(false);
    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(true);
  });

  it('invalidates a session when the scoped token is revoked', async () => {
    const { instance, redis, client } = service();
    await verifyWallet(instance, USER, WALLET);
    client.exchangeScopedToken.mockRejectedValueOnce(
      new OpenSeaAuthError('The scoped token was revoked', 401, 'OPENSEA_AUTH_FAILED'),
    );

    const status = await instance.status(USER, WALLET);

    expect(status).toMatchObject({
      verified: false,
      address: WALLET,
      error: { code: 'OPENSEA_SESSION_EXPIRED' },
    });
    expect(redis.store.has(sessionKey(USER, WALLET))).toBe(false);
  });
});
