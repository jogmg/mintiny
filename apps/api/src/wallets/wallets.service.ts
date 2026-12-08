import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import { Wallet, type WalletDoc } from '@mintiny/db';
import { createKmsProvider, encryptSecret } from '@mintiny/vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { isAddress, type Hex } from 'viem';
import { ENV } from '../config/env';
import type {
  CreateVaultWalletsInput,
  ImportVaultWalletInput,
  UpdateWalletInput,
} from './wallets.schemas';

export interface WalletView {
  id: string;
  address: string;
  label?: string;
  custody: WalletDoc['custody'];
  chainScope: string[];
  ephemeral: boolean;
  burnAfterMint: boolean;
  lastUsedAt?: string;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class WalletsService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async list(userId: string): Promise<{ wallets: WalletView[] }> {
    const wallets = await Wallet.find({ userId }).sort({ createdAt: 1 }).lean<WalletDoc[]>();
    return { wallets: wallets.map((wallet) => this.view(wallet)) };
  }

  async create(userId: string, input: CreateVaultWalletsInput): Promise<{ wallets: WalletView[] }> {
    this.requireKmsKey();
    const count = input.count ?? 1;
    const chainScope = input.chainScope ?? [];
    const burnAfterMint = input.burnAfterMint ?? false;
    await this.enforceWalletLimit(userId, count);

    const wallets: WalletView[] = [];
    for (let index = 0; index < count; index += 1) {
      const privateKey = generatePrivateKey() as Hex;
      const account = privateKeyToAccount(privateKey);
      const provisional = new Wallet({
        userId,
        address: account.address,
        label: input.label
          ? count === 1
            ? input.label
            : `${input.label} ${index + 1}`
          : undefined,
        custody: 'generated',
        chainScope,
        keyVersion: 1,
        kmsKeyId: this.env.KMS_KEY_ID ?? 'local-master-key',
        ephemeral: false,
        burnAfterMint,
      });

      provisional.encryptedKey = await this.encryptWalletKey(privateKey, provisional._id, userId);

      try {
        await provisional.save();
      } catch (error) {
        throw this.walletWriteError(error);
      }
      wallets.push(this.view(provisional.toJSON() as WalletDoc));
    }

    return { wallets };
  }

  async import(userId: string, input: ImportVaultWalletInput): Promise<WalletView> {
    this.requireKmsKey();
    if (!isAddress(privateKeyToAccount(input.privateKey as Hex).address)) {
      throw new AppError('VALIDATION_ERROR', 'The private key is invalid');
    }

    await this.enforceWalletLimit(userId, 1);
    const account = privateKeyToAccount(input.privateKey as Hex);

    const existing = await Wallet.findOne({ userId, address: account.address.toLowerCase() });
    if (existing) {
      throw new AppError('CONFLICT', 'This address is already in your wallet vault');
    }

    const chainScope = input.chainScope ?? [];
    const burnAfterMint = input.burnAfterMint ?? false;

    const provisional = new Wallet({
      userId,
      address: account.address,
      label: input.label,
      custody: 'imported',
      chainScope,
      keyVersion: 1,
      kmsKeyId: this.env.KMS_KEY_ID ?? 'local-master-key',
      ephemeral: false,
      burnAfterMint,
    });
    provisional.encryptedKey = encryptSecret(
      input.privateKey,
      this.env.MASTER_KEY!,
      `wallet:${provisional._id}|user:${userId}|v1`,
    );

    try {
      await provisional.save();
    } catch (error) {
      throw this.walletWriteError(error);
    }
    return this.view(provisional.toJSON() as WalletDoc);
  }

  async update(userId: string, walletId: string, input: UpdateWalletInput): Promise<WalletView> {
    const wallet = await Wallet.findOneAndUpdate(
      { _id: walletId, userId },
      { $set: input },
      { new: true, runValidators: true },
    ).lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    return this.view(wallet);
  }

  async remove(userId: string, walletId: string): Promise<{ ok: true }> {
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');

    await Wallet.deleteOne({ _id: walletId, userId });
    return { ok: true };
  }

  async get(userId: string, walletId: string): Promise<WalletView> {
    const wallet = await Wallet.findOne({ _id: walletId, userId }).lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    return this.view(wallet);
  }

  private async enforceWalletLimit(userId: string, additional: number): Promise<void> {
    const count = await Wallet.countDocuments({ userId });
    const limit = this.env.MAX_WALLETS_FREE;
    if (count + additional > limit) {
      throw new AppError('FORBIDDEN', `Your wallet vault is limited to ${limit} wallets`, {
        details: { current: count, requested: additional, limit },
      });
    }
  }

  private requireKmsKey(): void {
    if (this.env.KMS_PROVIDER === 'local') {
      if (!this.env.MASTER_KEY)
        throw new AppError('UNSUPPORTED_PLATFORM', 'Vault wallet onboarding requires MASTER_KEY');
      return;
    }
    if (!this.env.KMS_KEY_ID) {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Vault wallet onboarding requires KMS_KEY_ID');
    }
  }

  private walletWriteError(error: unknown): AppError {
    if (error instanceof AppError) return error;
    const duplicate =
      typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
    if (duplicate) {
      return new AppError('CONFLICT', 'This address is already in your wallet vault');
    }
    return new AppError('INTERNAL_ERROR', 'The wallet could not be saved');
  }

  private view(wallet: WalletDoc): WalletView {
    return {
      id: wallet._id,
      address: wallet.address,
      ...(wallet.label ? { label: wallet.label } : {}),
      custody: wallet.custody,
      chainScope: wallet.chainScope ?? [],
      ephemeral: wallet.ephemeral,
      burnAfterMint: wallet.burnAfterMint,
      ...(wallet.lastUsedAt ? { lastUsedAt: wallet.lastUsedAt.toISOString() } : {}),
      createdAt: wallet.createdAt.toISOString(),
      updatedAt: wallet.updatedAt.toISOString(),
    };
  }

  private async encryptWalletKey(
    privateKey: string,
    walletId: string,
    userId: string,
  ): Promise<string> {
    const aad = `wallet:${walletId}|user:${userId}|v1`;
    if (this.env.KMS_PROVIDER === 'local') {
      return encryptSecret(privateKey, this.env.MASTER_KEY!, aad);
    }

    const provider = createKmsProvider({
      provider: this.env.KMS_PROVIDER,
      keyId: this.env.KMS_KEY_ID,
    });
    const result = await provider.encrypt(Buffer.from(privateKey, 'utf8'), aad);
    return `${this.env.KMS_PROVIDER}:v1:${result.ciphertext.toString('base64url')}`;
  }
}
