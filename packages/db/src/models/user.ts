import { Schema } from 'mongoose';
import { baseSchemaOptions, defineModel, newId } from './common';

export interface UserDoc {
  _id: string;
  displayName?: string;
  timezone: string;
  defaultChain: string;
  settings: Record<string, unknown>;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<UserDoc>(
  {
    _id: { type: String, default: newId },
    displayName: String,
    timezone: { type: String, default: 'UTC' },
    defaultChain: { type: String, default: 'ethereum' },
    settings: { type: Schema.Types.Mixed, default: {} },
    deletedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'users' },
);

UserSchema.index({ deletedAt: 1 });

export const User = defineModel<UserDoc>('User', UserSchema);

export interface IdentityDoc {
  _id: string;
  userId: string;
  provider: 'discord' | 'telegram';
  providerUserId: string;
  username?: string;
  linkedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const IdentitySchema = new Schema<IdentityDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true, index: true },
    provider: { type: String, enum: ['discord', 'telegram'], required: true },
    providerUserId: { type: String, required: true },
    username: String,
    linkedAt: { type: Date, default: Date.now },
  },
  { ...baseSchemaOptions, collection: 'identities' },
);

IdentitySchema.index({ provider: 1, providerUserId: 1 }, { unique: true });

export const Identity = defineModel<IdentityDoc>('Identity', IdentitySchema);

export interface SessionDoc {
  _id: string;
  userId: string;
  refreshHash: string;
  previousRefreshHash?: string;
  previousRefreshExpiresAt?: Date;
  family: string;
  userAgent?: string;
  ipHash?: string;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<SessionDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    refreshHash: { type: String, required: true },
    previousRefreshHash: String,
    previousRefreshExpiresAt: Date,
    family: { type: String, required: true },
    userAgent: String,
    ipHash: String,
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'sessions' },
);

SessionSchema.index({ userId: 1 });
SessionSchema.index({ family: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = defineModel<SessionDoc>('Session', SessionSchema);

export interface ApiKeyDoc {
  _id: string;
  userId: string;
  name: string;
  keyHash: string;
  scopes: string[];
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ApiKeySchema = new Schema<ApiKeyDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true },
    scopes: { type: [String], default: [] },
    lastUsedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'api_keys' },
);

ApiKeySchema.index({ userId: 1 });

export const ApiKey = defineModel<ApiKeyDoc>('ApiKey', ApiKeySchema);
