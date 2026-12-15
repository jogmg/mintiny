import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import { AuditLog, Wallet, type WalletDoc } from '@mintiny/db';
import { createKmsProvider, decryptSecret, encryptSecret } from '@mintiny/vault';
import type IORedis from 'ioredis';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { isAddress, type Hex } from 'viem';
import { AuthService } from '../auth/auth.service';
import { ENV } from '../config/env';
import { REDIS } from '../redis/redis.module';
import {
  IMPORT_KEY_ALGORITHM,
  createImportKeyPair,
  importAad,
  openImportEnvelope,
  type ImportPublicKey,
} from './import-envelope';
import type {
  CreateVaultWalletsInput,
  ImportVaultWalletInput,
  UpdateWalletInput,
  WalletExportProofInput,
} from './wallets.schemas';

export interface WalletView {
  id: string;
  address: string;
  label?: string;
  custody: WalletDoc['custody'];
  chainScope: string[];
  ephemeral: boolean;
  burnAfterMint: boolean;
  keyVersion: number;
  ephemeralExpiresAt?: string;
  lastUsedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WalletAuditMeta {
  ip?: string;
  userAgent?: string;
}

export interface WalletExportGrant {
  token: string;
  expiresAt: string;
}

export interface WalletExportResult {
  walletId: string;
  address: string;
  privateKey: string;
}

export interface WalletImportIntent {
  token: string;
  algorithm: string;
  publicKey: ImportPublicKey;
  aad: string;
  expiresAt: string;
}

@Injectable()
export class WalletsService {
  private readonly logger = new Logger(WalletsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: IORedis,
    private readonly auth: AuthService,
  ) {}

  async list(userId: string): Promise<{ wallets: WalletView[] }> {
    const wallets = await Wallet.find({ userId }).sort({ createdAt: 1 }).lean<WalletDoc[]>();
    return { wallets: wallets.map((wallet) => this.view(wallet)) };
  }

  async create(userId: string, input: CreateVaultWalletsInput): Promise<{ wallets: WalletView[] }> {
    this.requireKmsKey();
    const count = input.count ?? 1;
    const chainScope = input.chainScope ?? [];
    const burnAfterMint = input.burnAfterMint ?? false;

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
        kmsKeyId: this.currentKmsKeyId(),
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

  /**
   * Issue a single-use, short-lived import intent. The browser seals the key
   * to the returned public key, so the plaintext key never reaches the API.
   */
  async createImportIntent(userId: string): Promise<WalletImportIntent> {
    this.requireKmsKey();
    const ttl = this.env.WALLET_IMPORT_TTL_SEC;
    const token = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(token);
    const aad = importAad(tokenHash, userId);
    const keyPair = createImportKeyPair();
    const expiresAt = new Date(Date.now() + ttl * 1_000);

    try {
      await this.redis.set(
        this.importTokenKey(tokenHash),
        JSON.stringify({ userId, privateScalar: keyPair.privateScalar, aad }),
        'EX',
        ttl,
      );
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Key import is temporarily unavailable', {
        cause: error,
      });
    }

    return {
      token,
      algorithm: IMPORT_KEY_ALGORITHM,
      publicKey: keyPair.publicKey,
      aad,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Open a sealed import envelope and store the key under KMS encryption. The
   * intent token is consumed atomically before decryption, so it cannot be
   * replayed.
   */
  async import(
    userId: string,
    input: ImportVaultWalletInput,
    meta: WalletAuditMeta = {},
  ): Promise<WalletView> {
    this.requireKmsKey();

    const tokenHash = this.hashToken(input.token);
    let stored: string | null;
    try {
      stored = await this.redis.getdel(this.importTokenKey(tokenHash));
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Key import is temporarily unavailable', {
        cause: error,
      });
    }

    if (!stored) {
      throw new AppError('UNAUTHORIZED', 'This import link is invalid or has expired');
    }

    const intent = this.parseImportIntent(stored);
    if (!intent || intent.userId !== userId) {
      throw new AppError('UNAUTHORIZED', 'This import link is invalid or has expired');
    }

    let plaintext: Buffer;
    try {
      plaintext = openImportEnvelope(input.envelope, intent.privateScalar, intent.aad);
    } catch (error) {
      throw error instanceof AppError
        ? error
        : new AppError('VALIDATION_ERROR', 'The encrypted key could not be opened');
    }

    if (plaintext.length !== 32) {
      plaintext.fill(0);
      throw new AppError('VALIDATION_ERROR', 'Enter a valid 32-byte private key');
    }
    const privateKey = `0x${plaintext.toString('hex')}` as Hex;
    plaintext.fill(0);

    let account: { address: string };
    try {
      account = privateKeyToAccount(privateKey);
    } catch {
      throw new AppError('VALIDATION_ERROR', 'The private key is invalid');
    }
    if (!isAddress(account.address)) {
      throw new AppError('VALIDATION_ERROR', 'The private key is invalid');
    }

    const existing = await Wallet.findOne({ userId, address: account.address.toLowerCase() });
    if (existing) {
      throw new AppError('CONFLICT', 'This address is already in your wallet vault');
    }

    const chainScope = input.chainScope ?? [];
    const burnAfterMint = input.burnAfterMint ?? false;
    // Imported burn-after-mint keys use temporary storage unless the user
    // explicitly asks for immediate deletion; generated keys always delete now.
    const ephemeral = burnAfterMint && (input.ephemeral ?? true);

    const provisional = new Wallet({
      userId,
      address: account.address,
      label: input.label,
      custody: 'imported',
      chainScope,
      keyVersion: 1,
      kmsKeyId: this.currentKmsKeyId(),
      ephemeral,
      burnAfterMint,
    });
    provisional.encryptedKey = await this.encryptWalletKey(privateKey, provisional._id, userId);

    try {
      await provisional.save();
    } catch (error) {
      throw this.walletWriteError(error);
    }

    await this.audit('wallet.imported', userId, provisional._id, meta, {
      custody: 'imported',
      keyVersion: 1,
      burnAfterMint,
      ephemeral,
      envelope: IMPORT_KEY_ALGORITHM,
    });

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

  /**
   * Start a fresh SIWE step-up for key export. The challenge is bound to both
   * the user and the wallet, so a signature for one wallet cannot authorize
   * another.
   */
  async createExportChallenge(
    userId: string,
    sessionAddress: string,
    walletId: string,
  ): Promise<{
    nonce: string;
    domain: string;
    uri: string;
    issuedAt: string;
    statement: string;
  }> {
    const wallet = await this.findVaultWallet(userId, walletId);
    return this.auth.createStepUpChallenge(
      sessionAddress,
      this.exportStepUpKey(userId, wallet._id),
      `Export the private key for vault wallet ${wallet.address}. This signature cannot move funds.`,
    );
  }

  /**
   * Consume the step-up signature and mint a single-use, short-lived reveal
   * token. The private key is not returned from this endpoint.
   */
  async authorizeExport(
    userId: string,
    sessionAddress: string,
    walletId: string,
    input: WalletExportProofInput,
    meta: WalletAuditMeta = {},
  ): Promise<WalletExportGrant> {
    const wallet = await this.findVaultWallet(userId, walletId, true);
    if (!wallet.encryptedKey) {
      throw new AppError('CONFLICT', 'Wallet has no encrypted signing key');
    }

    await this.auth.verifyStepUp(input, sessionAddress, this.exportStepUpKey(userId, wallet._id));

    const ttl = this.env.WALLET_EXPORT_TTL_SEC;
    const expiresAt = new Date(Date.now() + ttl * 1_000);
    const token = randomBytes(32).toString('base64url');

    try {
      await this.redis.set(
        this.exportTokenKey(token),
        JSON.stringify({ userId, walletId: wallet._id }),
        'EX',
        ttl,
      );
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Key export is temporarily unavailable', {
        cause: error,
      });
    }

    await this.audit('wallet.export.authorized', userId, wallet._id, meta, {
      custody: wallet.custody,
      keyVersion: wallet.keyVersion,
    });

    return { token, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Reveal the key exactly once. The Redis token is consumed atomically before
   * decryption, so a retry, refresh, or leaked URL cannot produce a second
   * copy of the key.
   */
  async revealExport(
    userId: string,
    token: string,
    meta: WalletAuditMeta = {},
  ): Promise<WalletExportResult> {
    let stored: string | null;
    try {
      stored = await this.redis.getdel(this.exportTokenKey(token));
    } catch (error) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Key export is temporarily unavailable', {
        cause: error,
      });
    }

    if (!stored) {
      throw new AppError('UNAUTHORIZED', 'This export link is invalid or has expired');
    }

    const grant = this.parseExportGrant(stored);
    if (!grant || grant.userId !== userId) {
      throw new AppError('UNAUTHORIZED', 'This export link is invalid or has expired');
    }

    const wallet = await Wallet.findOne({ _id: grant.walletId, userId })
      .select('+encryptedKey')
      .lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    this.requireVaultWallet(wallet);
    if (!wallet.encryptedKey) {
      throw new AppError('CONFLICT', 'Wallet has no encrypted signing key');
    }

    const privateKey = await this.decryptWalletKey(wallet, userId);
    this.assertKeyMatchesAddress(privateKey, wallet.address);

    await this.audit('wallet.export.revealed', userId, wallet._id, meta, {
      custody: wallet.custody,
      keyVersion: wallet.keyVersion,
    });

    return { walletId: wallet._id, address: wallet.address, privateKey };
  }

  /**
   * Re-encrypt the same key under the next AAD version (and the currently
   * configured KMS key id). The update is conditional on the old version so
   * two concurrent rotations cannot silently overwrite each other.
   */
  async rotate(userId: string, walletId: string, meta: WalletAuditMeta = {}): Promise<WalletView> {
    const wallet = await Wallet.findOne({ _id: walletId, userId })
      .select('+encryptedKey')
      .lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    this.requireVaultWallet(wallet);
    if (!wallet.encryptedKey) {
      throw new AppError('CONFLICT', 'Wallet has no encrypted signing key');
    }

    const privateKey = await this.decryptWalletKey(wallet, userId);
    this.assertKeyMatchesAddress(privateKey, wallet.address);

    const nextVersion = wallet.keyVersion + 1;
    const encryptedKey = await this.encryptWalletKey(privateKey, wallet._id, userId, nextVersion);

    const updated = await Wallet.findOneAndUpdate(
      { _id: wallet._id, userId, keyVersion: wallet.keyVersion },
      {
        $set: {
          encryptedKey,
          keyVersion: nextVersion,
          kmsKeyId: this.currentKmsKeyId(),
        },
      },
      { new: true, runValidators: true },
    ).lean<WalletDoc>();

    if (!updated) {
      throw new AppError(
        'CONFLICT',
        'The wallet key was rotated by another request; reload and try again',
      );
    }

    await this.audit('wallet.rotated', userId, wallet._id, meta, {
      previousKeyVersion: wallet.keyVersion,
      keyVersion: nextVersion,
    });

    return this.view(updated);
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

  private requireVaultWallet(wallet: WalletDoc): void {
    if (wallet.custody !== 'generated' && wallet.custody !== 'imported') {
      throw new AppError(
        'UNSUPPORTED_PLATFORM',
        'Only vault-custodied wallets can be exported or rotated',
      );
    }
  }

  private async findVaultWallet(
    userId: string,
    walletId: string,
    withKey = false,
  ): Promise<WalletDoc> {
    const query = Wallet.findOne({ _id: walletId, userId });
    const wallet = await (withKey ? query.select('+encryptedKey') : query).lean<WalletDoc>();
    if (!wallet) throw new AppError('NOT_FOUND', 'Wallet not found');
    this.requireVaultWallet(wallet);
    return wallet;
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
      keyVersion: wallet.keyVersion,
      ...(wallet.ephemeralExpiresAt
        ? { ephemeralExpiresAt: wallet.ephemeralExpiresAt.toISOString() }
        : {}),
      ...(wallet.lastUsedAt ? { lastUsedAt: wallet.lastUsedAt.toISOString() } : {}),
      createdAt: wallet.createdAt.toISOString(),
      updatedAt: wallet.updatedAt.toISOString(),
    };
  }

  private async encryptWalletKey(
    privateKey: string,
    walletId: string,
    userId: string,
    keyVersion = 1,
  ): Promise<string> {
    const aad = `wallet:${walletId}|user:${userId}|v${keyVersion}`;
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

  private async decryptWalletKey(wallet: WalletDoc, userId: string): Promise<string> {
    if (!wallet.encryptedKey) {
      throw new AppError('CONFLICT', 'Wallet has no encrypted signing key');
    }

    const aad = `wallet:${wallet._id}|user:${userId}|v${wallet.keyVersion}`;
    if (this.env.KMS_PROVIDER === 'local') {
      if (!this.env.MASTER_KEY) {
        throw new AppError('UNSUPPORTED_PLATFORM', 'Local KMS is missing MASTER_KEY');
      }
      return decryptSecret(wallet.encryptedKey, this.env.MASTER_KEY, aad);
    }

    if (!this.env.KMS_KEY_ID) {
      throw new AppError('UNSUPPORTED_PLATFORM', 'Cloud KMS is missing KMS_KEY_ID');
    }
    if (!wallet.encryptedKey.startsWith(`${this.env.KMS_PROVIDER}:v1:`)) {
      throw new AppError(
        'CONFLICT',
        'Wallet key envelope does not match the configured KMS provider',
      );
    }

    const provider = createKmsProvider({
      provider: this.env.KMS_PROVIDER,
      keyId: wallet.kmsKeyId ?? this.env.KMS_KEY_ID,
    });
    const prefix = `${this.env.KMS_PROVIDER}:v1:`;
    const ciphertext = Buffer.from(wallet.encryptedKey.slice(prefix.length), 'base64url');
    return (await provider.decrypt(ciphertext, aad)).toString('utf8');
  }

  private assertKeyMatchesAddress(privateKey: string, address: string): void {
    let derived: string;
    try {
      derived = privateKeyToAccount(privateKey as Hex).address;
    } catch {
      throw new AppError('CONFLICT', 'The stored wallet key is invalid');
    }
    if (derived.toLowerCase() !== address.toLowerCase()) {
      throw new AppError('CONFLICT', 'The wallet key does not match its stored address');
    }
  }

  private exportStepUpKey(userId: string, walletId: string): string {
    return `wallet-export:${userId}:${walletId}`;
  }

  private exportTokenKey(token: string): string {
    return `wallet-export:token:${createHash('sha256').update(token).digest('hex')}`;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private importTokenKey(tokenHash: string): string {
    return `wallet-import:intent:${tokenHash}`;
  }

  private parseImportIntent(
    raw: string,
  ): { userId: string; privateScalar: string; aad: string } | null {
    try {
      const value = JSON.parse(raw) as Record<string, unknown>;
      if (
        typeof value.userId !== 'string' ||
        typeof value.privateScalar !== 'string' ||
        typeof value.aad !== 'string'
      ) {
        return null;
      }
      return { userId: value.userId, privateScalar: value.privateScalar, aad: value.aad };
    } catch {
      return null;
    }
  }

  private parseExportGrant(raw: string): { userId: string; walletId: string } | null {
    try {
      const value = JSON.parse(raw) as Record<string, unknown>;
      if (typeof value.userId !== 'string' || typeof value.walletId !== 'string') return null;
      return { userId: value.userId, walletId: value.walletId };
    } catch {
      return null;
    }
  }

  private currentKmsKeyId(): string {
    return this.env.KMS_KEY_ID ?? 'local-master-key';
  }

  private hashIp(ip: string): string {
    return createHash('sha256').update(ip).digest('hex').slice(0, 32);
  }

  private async audit(
    action: string,
    userId: string,
    walletId: string,
    meta: WalletAuditMeta,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await AuditLog.create({
        actorType: 'user',
        actorId: userId,
        action,
        targetType: 'wallet',
        targetId: walletId,
        ...(meta.ip ? { ipHash: this.hashIp(meta.ip) } : {}),
        metadata: {
          ...metadata,
          ...(meta.userAgent ? { userAgent: meta.userAgent.slice(0, 300) } : {}),
        },
      });
    } catch (error) {
      this.logger.warn(`Could not write audit event ${action}`, {
        walletId,
        error: String(error),
      });
    }
  }
}
