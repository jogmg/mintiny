import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  countDocuments: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  deleteOne: vi.fn(),
  encryptSecret: vi.fn(),
  generatePrivateKey: vi.fn(),
  privateKeyToAccount: vi.fn(),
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
  };
});
vi.mock('@mintiny/vault', () => ({ encryptSecret: mocks.encryptSecret }));
vi.mock('viem/accounts', () => ({
  generatePrivateKey: mocks.generatePrivateKey,
  privateKeyToAccount: mocks.privateKeyToAccount,
}));

import { WalletsService } from './wallets.service';

function env() {
  return {
    KMS_PROVIDER: 'local',
    MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
    KMS_KEY_ID: 'test-key',
    MAX_WALLETS_FREE: 10,
  } as never;
}

describe('WalletsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.encryptSecret.mockReturnValue('v1.encrypted');
    mocks.generatePrivateKey.mockReturnValue(`0x${'1'.repeat(64)}`);
    mocks.privateKeyToAccount.mockReturnValue({
      address: '0x1111111111111111111111111111111111111111',
    });
    mocks.countDocuments.mockResolvedValue(0);
    mocks.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
    });
  });

  it('generates encrypted vault wallets', async () => {
    const service = new WalletsService(env());
    const result = await service.create('user_1', {
      count: 2,
      label: 'Main',
      chainScope: ['ethereum'],
      burnAfterMint: false,
    });

    expect(result.wallets).toHaveLength(2);
    expect(result.wallets[0]).toMatchObject({
      custody: 'generated',
      address: '0x1111111111111111111111111111111111111111',
    });
    expect(mocks.encryptSecret).toHaveBeenCalledTimes(2);
  });

  it('imports a key and binds encryption to wallet and user', async () => {
    mocks.findOne.mockResolvedValue(null);
    const service = new WalletsService(env());
    const result = await service.import('user_1', {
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
    const service = new WalletsService(env());

    await expect(
      service.import('user_1', {
        privateKey: `0x${'2'.repeat(64)}`,
        chainScope: [],
        burnAfterMint: false,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('enforces the wallet count quota', async () => {
    mocks.countDocuments.mockResolvedValue(10);
    const service = new WalletsService(env());

    await expect(
      service.create('user_1', {
        count: 1,
        chainScope: [],
        burnAfterMint: false,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
