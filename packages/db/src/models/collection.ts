import { Schema } from 'mongoose';
import { baseSchemaOptions, defineModel, newId } from './common';

export type Platform = 'opensea' | 'seadrop' | 'scatter' | 'manifold' | 'zora' | 'generic';

export interface Socials {
  website?: string;
  twitter?: string;
  discord?: string;
  telegram?: string;
}

export interface NftCollectionDoc {
  _id: string;
  chain: string;
  contract: string;
  slug?: string;
  platform: Platform;
  name: string;
  description?: string;
  image?: string;
  banner?: string;
  verified: boolean;
  maxSupply?: string;
  totalSupply?: string;
  socials: Socials;
  deployer?: string;
  capability: 'verified' | 'best-effort' | 'experimental';
  raw?: unknown;
  fetchedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NftCollectionSchema = new Schema<NftCollectionDoc>(
  {
    _id: { type: String, default: newId },
    chain: { type: String, required: true },
    contract: { type: String, required: true, lowercase: true },
    slug: String,
    platform: {
      type: String,
      enum: ['opensea', 'seadrop', 'scatter', 'manifold', 'zora', 'generic'],
      required: true,
    },
    name: { type: String, required: true },
    description: String,
    image: String,
    banner: String,
    verified: { type: Boolean, default: false },
    maxSupply: String,
    totalSupply: String,
    socials: {
      website: String,
      twitter: String,
      discord: String,
      telegram: String,
    },
    deployer: String,
    capability: {
      type: String,
      enum: ['verified', 'best-effort', 'experimental'],
      default: 'best-effort',
    },
    raw: Schema.Types.Mixed,
    fetchedAt: { type: Date, default: Date.now },
  },
  { ...baseSchemaOptions, collection: 'nft_collections' },
);

NftCollectionSchema.index({ chain: 1, contract: 1 }, { unique: true });
NftCollectionSchema.index({ slug: 1 });
NftCollectionSchema.index({ name: 'text' });

export const NftCollection = defineModel<NftCollectionDoc>('NftCollection', NftCollectionSchema);

export interface DropDoc {
  _id: string;
  collectionId: string;
  platform: string;
  platformRef?: string;
  capability: 'verified' | 'best-effort' | 'experimental';
  fetchedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DropSchema = new Schema<DropDoc>(
  {
    _id: { type: String, default: newId },
    collectionId: { type: String, required: true },
    platform: { type: String, required: true },
    platformRef: String,
    capability: {
      type: String,
      enum: ['verified', 'best-effort', 'experimental'],
      default: 'best-effort',
    },
    fetchedAt: { type: Date, default: Date.now },
  },
  { ...baseSchemaOptions, collection: 'drops' },
);

DropSchema.index({ collectionId: 1 });

export const Drop = defineModel<DropDoc>('Drop', DropSchema);

export interface Currency {
  symbol: string;
  address?: string;
  decimals: number;
}

export interface StageDoc {
  _id: string;
  dropId: string;
  index: number;
  type: 'public' | 'allowlist' | 'signed' | 'gtd' | 'token-gated' | 'unknown';
  label: string;
  startTime?: Date;
  endTime?: Date;
  priceWei: string;
  currency: Currency;
  maxPerWallet?: number;
  supply?: string;
  allowlistCount?: number;
  raw?: unknown;
  createdAt: Date;
  updatedAt: Date;
}

const StageSchema = new Schema<StageDoc>(
  {
    _id: { type: String, default: newId },
    dropId: { type: String, required: true },
    index: { type: Number, required: true },
    type: {
      type: String,
      enum: ['public', 'allowlist', 'signed', 'gtd', 'token-gated', 'unknown'],
      default: 'unknown',
    },
    label: { type: String, required: true },
    startTime: Date,
    endTime: Date,
    priceWei: { type: String, default: '0' },
    currency: {
      symbol: { type: String, default: 'ETH' },
      address: { type: String, lowercase: true },
      decimals: { type: Number, default: 18 },
    },
    maxPerWallet: Number,
    supply: String,
    allowlistCount: Number,
    raw: Schema.Types.Mixed,
  },
  { ...baseSchemaOptions, collection: 'stages' },
);

StageSchema.index({ dropId: 1, index: 1 }, { unique: true });
StageSchema.index({ dropId: 1, startTime: 1 });

export const Stage = defineModel<StageDoc>('Stage', StageSchema);
