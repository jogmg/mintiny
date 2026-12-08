import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateNonce: vi.fn(),
  siweVerify: vi.fn(),
  redisGet: vi.fn(),
  redisSet: vi.fn(),
  redisDel: vi.fn(),
}));

vi.mock('@mintiny/db', () => ({
  Identity: {},
  Session: {},
  User: {},
  Wallet: {},
  newId: () => 'id_1',
}));

vi.mock('siwe', () => {
  class MockSiweMessage {
    domain: string;
    uri: string;
    address: string;
    nonce: string;
    expirationTime?: string;

    constructor(input: string) {
      const value = JSON.parse(input) as Record<string, unknown>;
      this.domain = String(value.domain ?? '');
      this.uri = String(value.uri ?? '');
      this.address = String(value.address ?? '');
      this.nonce = String(value.nonce ?? '');
      if (typeof value.expirationTime === 'string') {
        this.expirationTime = value.expirationTime;
      }
    }

    async verify(input?: unknown) {
      return mocks.siweVerify(input);
    }
  }

  return { generateNonce: mocks.generateNonce, SiweMessage: MockSiweMessage };
});

import { AuthService } from './auth.service';

const ADDRESS = '0x1111111111111111111111111111111111111111';
const OTHER_ADDRESS = '0x2222222222222222222222222222222222222222';
const DOMAIN = 'localhost:3000';
const URI = 'http://localhost:3000';

function service() {
  const env = {
    SIWE_DOMAIN: DOMAIN,
    SIWE_URI: URI,
  } as never;
  const redis = {
    get: mocks.redisGet,
    set: mocks.redisSet,
    del: mocks.redisDel,
  } as never;
  return new AuthService(env, redis, {} as never);
}

function message(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    domain: DOMAIN,
    uri: URI,
    address: ADDRESS,
    nonce: 'nonce-123',
    ...overrides,
  });
}

describe('AuthService step-up', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.generateNonce.mockReturnValue('nonce-123');
    mocks.redisSet.mockResolvedValue('OK');
    mocks.redisDel.mockResolvedValue(1);
    mocks.siweVerify.mockResolvedValue({ success: true });
  });

  it('stores a purpose-bound challenge with a two-minute TTL', async () => {
    const result = await service().createStepUpChallenge(
      ADDRESS,
      'wallet-export:user_1:wallet_1',
      'Export the key',
    );

    expect(result).toMatchObject({
      nonce: 'nonce-123',
      domain: DOMAIN,
      uri: URI,
      statement: 'Export the key',
    });
    expect(mocks.redisSet).toHaveBeenCalledWith(
      'stepup:wallet-export:user_1:wallet_1',
      'nonce-123',
      'EX',
      120,
    );
  });

  it('rejects a proof from a different address', async () => {
    await expect(
      service().verifyStepUp(
        { message: message({ address: OTHER_ADDRESS }), signature: '0xabc' },
        ADDRESS,
        'wallet-export:user_1:wallet_1',
      ),
    ).rejects.toMatchObject({ code: 'SIWE_SIGNATURE_INVALID' });

    expect(mocks.redisGet).not.toHaveBeenCalled();
  });

  it('rejects an unknown or already-used challenge', async () => {
    mocks.redisGet.mockResolvedValue(null);

    await expect(
      service().verifyStepUp(
        { message: message(), signature: '0xabc' },
        ADDRESS,
        'wallet-export:user_1:wallet_1',
      ),
    ).rejects.toMatchObject({ code: 'SIWE_NONCE_INVALID' });
  });

  it('consumes the challenge after a valid signature', async () => {
    mocks.redisGet.mockResolvedValue('nonce-123');

    await service().verifyStepUp(
      { message: message(), signature: '0xabc' },
      ADDRESS,
      'wallet-export:user_1:wallet_1',
    );

    expect(mocks.siweVerify).toHaveBeenCalledWith(
      expect.objectContaining({ signature: '0xabc', nonce: 'nonce-123', domain: DOMAIN }),
    );
    expect(mocks.redisDel).toHaveBeenCalledWith('stepup:wallet-export:user_1:wallet_1');
  });

  it('keeps the challenge when the signature is invalid', async () => {
    mocks.redisGet.mockResolvedValue('nonce-123');
    mocks.siweVerify.mockResolvedValue({ success: false });

    await expect(
      service().verifyStepUp(
        { message: message(), signature: '0xabc' },
        ADDRESS,
        'wallet-export:user_1:wallet_1',
      ),
    ).rejects.toMatchObject({ code: 'SIWE_SIGNATURE_INVALID' });

    expect(mocks.redisDel).not.toHaveBeenCalled();
  });
});
