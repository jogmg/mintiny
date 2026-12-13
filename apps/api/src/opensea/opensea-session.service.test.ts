import { describe, expect, it, vi } from 'vitest';
import { OpenSeaAuthError } from '@mintiny/adapters';
import type { Env } from '@mintiny/config';
import { decryptSecret, encryptSecret } from '@mintiny/vault';
import type IORedis from 'ioredis';
import { OpenSeaSessionService } from './opensea-session.service';

const WALLET = '0x1111111111111111111111111111111111111111';
const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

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
    verify: vi.fn(async () => ({
      user: { address: WALLET },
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

describe('OpenSeaSessionService', () => {
  it('returns the exact sign-in text and stores the pending challenge', async () => {
    const { instance, redis } = service();
    const challenge = await instance.challenge(WALLET);

    expect(challenge.message.domain).toBe('opensea.io');
    expect(challenge.message.accountType).toBe('Ethereum');
    expect(challenge.text).toContain('Nonce: n-1');
    expect(redis.store.has(`opensea:siwe:challenge:${WALLET}`)).toBe(true);
  });

  it('verifies, creates a scoped token, exchanges it, and encrypts the session', async () => {
    const { instance, redis, client } = service();
    const challenge = await instance.challenge(WALLET);

    const status = await instance.verify(WALLET, {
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

    const sealed = redis.store.get(`siwe:${WALLET}`);
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('opaque-pat');
    expect(sealed).not.toContain('jwt-1');
    expect(redis.store.has(`opensea:siwe:challenge:${WALLET}`)).toBe(false);
  });

  it('rejects a message for a different wallet', async () => {
    const { instance } = service();
    const challenge = await instance.challenge(WALLET);

    await expect(
      instance.verify('0x2222222222222222222222222222222222222222', {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({ code: 'OPENSEA_AUTH_FAILED' });
  });

  it('rejects an unknown or replayed challenge', async () => {
    const { instance } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, {
      message: challenge.message,
      signature: '0x1234567890abcdef',
    });

    await expect(
      instance.verify(WALLET, {
        message: challenge.message,
        signature: '0x1234567890abcdef',
      }),
    ).rejects.toMatchObject({ code: 'OPENSEA_AUTH_FAILED' });
  });

  it('surfaces the OpenSea entitlement limitation and remembers it', async () => {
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
    const challenge = await instance.challenge(WALLET);

    await expect(
      instance.verify(WALLET, { message: challenge.message, signature: '0x1234567890abcdef' }),
    ).rejects.toMatchObject({
      code: 'OPENSEA_ENTITLEMENT_REQUIRED',
      details: { action: expect.stringContaining('OpenSea account') },
    });

    const status = await instance.status(WALLET);
    expect(status).toMatchObject({
      verified: false,
      error: { code: 'OPENSEA_ENTITLEMENT_REQUIRED' },
    });
  });

  it('requires a session before checking a stage', async () => {
    const { instance } = service();
    await expect(instance.resolveStage('a-drop', WALLET, 'stage-1', '1')).rejects.toMatchObject({
      code: 'OPENSEA_SESSION_REQUIRED',
    });
  });

  it('maps an eligible stage through the stored session', async () => {
    const { instance, client } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, { message: challenge.message, signature: '0x1234567890abcdef' });

    const result = await instance.resolveStage('a-drop', WALLET, 'stage-1', '1');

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
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, { message: challenge.message, signature: '0x1234567890abcdef' });

    const key = `siwe:${WALLET}`;
    const session = JSON.parse(
      decryptSecret(redis.store.get(key)!, MASTER_KEY, `opensea-siwe:${WALLET}`),
    ) as Record<string, unknown>;
    session.accessTokenExpiresAt = new Date(Date.now() - 1000).toISOString();
    redis.store.set(
      key,
      encryptSecret(JSON.stringify(session), MASTER_KEY, `opensea-siwe:${WALLET}`),
    );

    await instance.resolveStage('a-drop', WALLET, 'stage-1', '1');

    expect(client.exchangeScopedToken).toHaveBeenCalledTimes(2);
    expect(client.getDropEligibility).toHaveBeenCalledTimes(1);
  });

  it('clears a session when OpenSea rejects the wallet token', async () => {
    const { instance, redis, client } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, { message: challenge.message, signature: '0x1234567890abcdef' });
    client.getDropEligibility.mockRejectedValueOnce(
      new OpenSeaAuthError('Invalid or expired token', 401, 'OPENSEA_SESSION_EXPIRED'),
    );

    await expect(instance.resolveStage('a-drop', WALLET, 'stage-1', '1')).rejects.toMatchObject({
      code: 'OPENSEA_SESSION_EXPIRED',
    });
    expect(redis.store.has(`siwe:${WALLET}`)).toBe(false);
  });

  it('disconnects and removes local session state', async () => {
    const { instance, redis } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, { message: challenge.message, signature: '0x1234567890abcdef' });

    await instance.disconnect(WALLET);
    expect(redis.store.has(`siwe:${WALLET}`)).toBe(false);
    expect(await instance.status(WALLET)).toMatchObject({ verified: false });
  });

  it('does not report a wallet session as verified for a different connected wallet', async () => {
    const { instance } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, {
      message: challenge.message,
      signature: '0x1234567890abcdef',
    });

    const otherWallet = '0x2222222222222222222222222222222222222222';
    await expect(instance.status(WALLET, otherWallet)).resolves.toEqual({
      verified: false,
      address: otherWallet,
    });
  });

  it('invalidates a session when the scoped token is revoked', async () => {
    const { instance, redis, client } = service();
    const challenge = await instance.challenge(WALLET);
    await instance.verify(WALLET, {
      message: challenge.message,
      signature: '0x1234567890abcdef',
    });
    client.exchangeScopedToken.mockRejectedValueOnce(
      new OpenSeaAuthError('The scoped token was revoked', 401, 'OPENSEA_AUTH_FAILED'),
    );

    const status = await instance.status(WALLET, WALLET);

    expect(status).toMatchObject({
      verified: false,
      address: WALLET,
      error: { code: 'OPENSEA_SESSION_EXPIRED' },
    });
    expect(redis.store.has(`siwe:${WALLET}`)).toBe(false);
  });
});
