import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  countDocuments: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  deleteOne: vi.fn(),
  auditCreate: vi.fn(),
  encryptSecret: vi.fn(),
  decryptSecret: vi.fn(),
  createKmsProvider: vi.fn(),
  generatePrivateKey: vi.fn(),
  privateKeyToAccount: vi.fn(),
  redisGet: vi.fn(),
  redisSet: vi.fn(),
  redisGetdel: vi.fn(),
  redisDel: vi.fn(),
  createStepUpChallenge: vi.fn(),
  verifyStepUp: vi.fn(),
}));

vi.mock('@mintiny/db', () => {
  class MockWallet {
    _id: string;
    userId: string;
    address: string;
    label?: string;
    custody: 'generated' | 'imported' | 'external' | 'watch';
    chainScope: string[];
    encryptedKey?: string;
    keyVersion: number;
    kmsKeyId?: string;
    ephemeral: boolean;
    burnAfterMint: boolean;
    createdAt = new Date('2026-12-08T00:00:00.000Z');
    updatedAt = new Date('2026-12-08T00:00:00.000Z');

    constructor(input: Record<string, unknown>) {
      this._id = `wallet_${++MockWallet.sequence}`;
      this.userId = input.userId as string;
      this.address = input.address as string;
      this.label = input.label as string | undefined;
      this.custody = input.custody as MockWallet['custody'];
      this.chainScope = input.chainScope as string[];
      this.keyVersion = input.keyVersion as number;
      this.kmsKeyId = input.kmsKeyId as string;
      this.ephemeral = input.ephemeral as boolean;
      this.burnAfterMint = input.burnAfterMint as boolean;
    }

    static sequence = 0;
    save = vi.fn(async () => this);
    toJSON = vi.fn(() => ({ ...this }));
  }

  return {
    Wallet: Object.assign(MockWallet, {
      countDocuments: mocks.countDocuments,
      find: mocks.find,
      findOne: mocks.findOne,
      findOneAndUpdate: mocks.findOneAndUpdate,
      deleteOne: mocks.deleteOne,
    }),
    AuditLog: { create: mocks.auditCreate },
  };
});
vi.mock('@mintiny/vault', () => ({
  encryptSecret: mocks.encryptSecret,
  decryptSecret: mocks.decryptSecret,
  createKmsProvider: mocks.createKmsProvider,
}));
vi.mock('viem/accounts', () => ({
  generatePrivateKey: mocks.generatePrivateKey,
  privateKeyToAccount: mocks.privateKeyToAccount,
}));

import { WalletsService } from './wallets.service';

const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
const WALLET_ADDRESS = '0x1111111111111111111111111111111111111111';
const OTHER_ADDRESS = '0x2222222222222222222222222222222222222222';
const PRIVATE_KEY = `0x${'2'.repeat(64)}`;

function env() {
  return {
    KMS_PROVIDER: 'local',
    MASTER_KEY,
    KMS_KEY_ID: 'test-key',
    MAX_WALLETS_FREE: 10,
    WALLET_EXPORT_TTL_SEC: 120,
  } as never;
}

function redis() {
  return {
    get: mocks.redisGet,
    set: mocks.redisSet,
    getdel: mocks.redisGetdel,
    del: mocks.redisDel,
  } as never;
}

function auth() {
  return {
    createStepUpChallenge: mocks.createStepUpChallenge,
    verifyStepUp: mocks.verifyStepUp,
  } as never;
}

function service() {
  return new WalletsService(env(), redis(), auth());
}

function walletDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'wallet_1',
    userId: 'user_1',
    address: WALLET_ADDRESS,
    custody: 'generated',
    chainScope: [],
    encryptedKey: 'v1.encrypted',
    keyVersion: 1,
    kmsKeyId: 'local-master-key',
    ephemeral: false,
    burnAfterMint: false,
    createdAt: new Date('2026-12-08T00:00:00.000Z'),
    updatedAt: new Date('2026-12-08T00:00:00.000Z'),
    ...overrides,
  };
}

function query(wallet: unknown) {
  return {
    select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(wallet) }),
    lean: vi.fn().mockResolvedValue(wallet),
  };
}

describe('WalletsService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.encryptSecret.mockReturnValue('v1.encrypted');
    mocks.decryptSecret.mockReturnValue(PRIVATE_KEY);
    mocks.generatePrivateKey.mockReturnValue(`0x${'1'.repeat(64)}`);
    mocks.privateKeyToAccount.mockReturnValue({ address: WALLET_ADDRESS });
    mocks.countDocuments.mockResolvedValue(0);
    mocks.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    });
    mocks.redisSet.mockResolvedValue('OK');
    mocks.redisDel.mockResolvedValue(1);
    mocks.auditCreate.mockResolvedValue({});
    mocks.verifyStepUp.mockResolvedValue(undefined);
    mocks.createStepUpChallenge.mockResolvedValue({
      nonce: 'nonce-1',
      domain: 'localhost:3000',
      uri: 'http://localhost:3000',
      issuedAt: '2026-12-08T00:00:00.000Z',
      statement: 'Export the private key',
    });
  });

  it('generates encrypted vault wallets', async () => {
    const result = await service().create('user_1', {
      count: 2,
      label: 'Main',
      chainScope: ['ethereum'],
      burnAfterMint: false,
    });

    expect(result.wallets).toHaveLength(2);
    expect(result.wallets[0]).toMatchObject({
      custody: 'generated',
      address: WALLET_ADDRESS,
      keyVersion: 1,
    });
    expect(mocks.encryptSecret).toHaveBeenCalledTimes(2);
  });

  it('imports a key and binds encryption to wallet and user', async () => {
    mocks.findOne.mockResolvedValue(null);
    const result = await service().import('user_1', {
      privateKey: `0x${'2'.repeat(64)}`,
      label: 'Imported',
      chainScope: [],
      burnAfterMint: true,
    });

    expect(result).toMatchObject({ custody: 'imported', burnAfterMint: true });
    expect(mocks.encryptSecret).toHaveBeenCalledWith(
      `0x${'2'.repeat(64)}`,
      expect.any(String),
      expect.stringMatching(/^wallet:wallet_\d+\|user:user_1\|v1$/),
    );
  });

  it('rejects duplicate imports', async () => {
    mocks.findOne.mockResolvedValue({ _id: 'wallet_old' });
    await expect(
      service().import('user_1', {
        privateKey: `0x${'2'.repeat(64)}`,
        chainScope: [],
        burnAfterMint: false,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('enforces the wallet count quota', async () => {
    mocks.countDocuments.mockResolvedValue(10);
    await expect(
      service().create('user_1', {
        count: 1,
        chainScope: [],
        burnAfterMint: false,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects export challenges for non-vault wallets', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc({ custody: 'external' })));

    await expect(
      service().createExportChallenge('user_1', WALLET_ADDRESS, 'wallet_1'),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_PLATFORM' });
  });

  it('creates a challenge bound to the user and wallet', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc()));

    const result = await service().createExportChallenge('user_1', WALLET_ADDRESS, 'wallet_1');

    expect(result.nonce).toBe('nonce-1');
    expect(mocks.createStepUpChallenge).toHaveBeenCalledWith(
      WALLET_ADDRESS,
      'wallet-export:user_1:wallet_1',
      expect.stringContaining(WALLET_ADDRESS),
    );
  });

  it('authorizes export only after a fresh SIWE proof', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc()));
    const proof = { message: 'step-up message', signature: '0xabc123' };

    const result = await service().authorizeExport('user_1', WALLET_ADDRESS, 'wallet_1', proof);

    expect(result.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(mocks.verifyStepUp).toHaveBeenCalledWith(
      proof,
      WALLET_ADDRESS,
      'wallet-export:user_1:wallet_1',
    );
    expect(mocks.redisSet).toHaveBeenCalledWith(
      expect.stringMatching(/^wallet-export:token:[a-f0-9]{64}$/),
      JSON.stringify({ userId: 'user_1', walletId: 'wallet_1' }),
      'EX',
      120,
    );
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'wallet.export.authorized' }),
    );
  });

  it('rejects an already-consumed or expired export token', async () => {
    mocks.redisGetdel.mockResolvedValue(null);

    await expect(service().revealExport('user_1', 'a'.repeat(43))).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('does not reveal a token issued to another user', async () => {
    mocks.redisGetdel.mockResolvedValue(JSON.stringify({ userId: 'user_2', walletId: 'wallet_1' }));

    await expect(service().revealExport('user_1', 'a'.repeat(43))).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('reveals the key once and verifies the derived address', async () => {
    mocks.redisGetdel.mockResolvedValue(JSON.stringify({ userId: 'user_1', walletId: 'wallet_1' }));
    mocks.findOne.mockReturnValue(query(walletDoc()));

    const result = await service().revealExport('user_1', 'a'.repeat(43));

    expect(result).toEqual({
      walletId: 'wallet_1',
      address: WALLET_ADDRESS,
      privateKey: PRIVATE_KEY,
    });
    expect(mocks.decryptSecret).toHaveBeenCalledWith(
      'v1.encrypted',
      MASTER_KEY,
      'wallet:wallet_1|user:user_1|v1',
    );
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'wallet.export.revealed' }),
    );
  });

  it('rejects a decrypted key that does not match the stored address', async () => {
    mocks.redisGetdel.mockResolvedValue(JSON.stringify({ userId: 'user_1', walletId: 'wallet_1' }));
    mocks.findOne.mockReturnValue(query(walletDoc()));
    mocks.privateKeyToAccount.mockReturnValue({ address: OTHER_ADDRESS });

    await expect(service().revealExport('user_1', 'a'.repeat(43))).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('rotates to a new key version with version-bound AAD', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc()));
    mocks.encryptSecret.mockReturnValue('v1.encrypted-v2');
    mocks.findOneAndUpdate.mockReturnValue({
      lean: vi
        .fn()
        .mockResolvedValue(walletDoc({ keyVersion: 2, encryptedKey: 'v1.encrypted-v2' })),
    });

    const result = await service().rotate('user_1', 'wallet_1');

    expect(result.keyVersion).toBe(2);
    expect(mocks.decryptSecret).toHaveBeenCalledWith(
      'v1.encrypted',
      MASTER_KEY,
      'wallet:wallet_1|user:user_1|v1',
    );
    expect(mocks.encryptSecret).toHaveBeenCalledWith(
      PRIVATE_KEY,
      MASTER_KEY,
      'wallet:wallet_1|user:user_1|v2',
    );
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'wallet_1', userId: 'user_1', keyVersion: 1 },
      {
        $set: {
          encryptedKey: 'v1.encrypted-v2',
          keyVersion: 2,
          kmsKeyId: 'test-key',
        },
      },
      { new: true, runValidators: true },
    );
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'wallet.rotated' }),
    );
  });

  it('refuses to overwrite a concurrent rotation', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc()));
    mocks.findOneAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    await expect(service().rotate('user_1', 'wallet_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('rejects rotation for non-vault wallets', async () => {
    mocks.findOne.mockReturnValue(query(walletDoc({ custody: 'watch' })));

    await expect(service().rotate('user_1', 'wallet_1')).rejects.toMatchObject({
      code: 'UNSUPPORTED_PLATFORM',
    });
  });
});
