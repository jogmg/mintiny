import { Schema } from 'mongoose';
import { baseSchemaOptions, defineModel, newId } from './common';

export interface WalletDoc {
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
  /** Set once a burn-after-mint run confirms; the sweeper deletes after this. */
  ephemeralExpiresAt?: Date;
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WalletSchema = new Schema<WalletDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    address: { type: String, required: true, lowercase: true },
    label: String,
    custody: {
      type: String,
      enum: ['generated', 'imported', 'external', 'watch'],
      required: true,
    },
    chainScope: { type: [String], default: [] },
    encryptedKey: { type: String, select: false },
    keyVersion: { type: Number, default: 1 },
    kmsKeyId: String,
    ephemeral: { type: Boolean, default: false },
    burnAfterMint: { type: Boolean, default: false },
    ephemeralExpiresAt: Date,
    lastUsedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'wallets' },
);

WalletSchema.index({ userId: 1, address: 1 }, { unique: true });
WalletSchema.index({ address: 1 });
WalletSchema.index({ userId: 1, createdAt: 1 });
WalletSchema.index({ ephemeral: 1, ephemeralExpiresAt: 1 });

export const Wallet = defineModel<WalletDoc>('Wallet', WalletSchema);
