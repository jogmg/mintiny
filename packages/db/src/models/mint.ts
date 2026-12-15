import { Schema } from 'mongoose';
import { baseSchemaOptions, defineModel, newId } from './common';
import type { Currency } from './collection';

export interface EligibilityCheckDoc {
  _id: string;
  walletId: string;
  stageId: string;
  result: 'eligible' | 'ineligible' | 'unknown' | 'entitlement_required';
  priceWei?: string;
  maxMintable?: number;
  reason?: string;
  confidence?: 'on-chain' | 'authenticated' | 'inferred';
  checkedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EligibilityCheckSchema = new Schema<EligibilityCheckDoc>(
  {
    _id: { type: String, default: newId },
    walletId: { type: String, required: true },
    stageId: { type: String, required: true },
    result: {
      type: String,
      enum: ['eligible', 'ineligible', 'unknown', 'entitlement_required'],
      required: true,
    },
    priceWei: String,
    maxMintable: Number,
    reason: String,
    confidence: { type: String, enum: ['on-chain', 'authenticated', 'inferred'] },
    checkedAt: { type: Date, default: Date.now },
  },
  { ...baseSchemaOptions, collection: 'eligibility_checks' },
);

EligibilityCheckSchema.index({ walletId: 1, stageId: 1 }, { unique: true });
EligibilityCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

export const EligibilityCheck = defineModel<EligibilityCheckDoc>(
  'EligibilityCheck',
  EligibilityCheckSchema,
);

export interface QuoteDoc {
  _id: string;
  userId: string;
  walletId: string;
  stageId: string;
  quantity: number;
  unitPriceWei: string;
  totalPriceWei: string;
  gasUnits?: string;
  gasWei?: string;
  totalWei?: string;
  currency?: Currency;
  protection?: unknown;
  prepared?: unknown;
  simulationOk: boolean;
  simulationErr?: string;
  expiresAt: Date;
  consumedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const QuoteSchema = new Schema<QuoteDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    walletId: { type: String, required: true },
    stageId: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitPriceWei: { type: String, required: true },
    totalPriceWei: { type: String, required: true },
    gasUnits: String,
    gasWei: String,
    totalWei: String,
    currency: {
      symbol: { type: String, default: 'ETH' },
      address: { type: String, lowercase: true },
      decimals: { type: Number, default: 18 },
    },
    protection: Schema.Types.Mixed,
    prepared: Schema.Types.Mixed,
    simulationOk: { type: Boolean, default: false },
    simulationErr: String,
    expiresAt: { type: Date, required: true },
    consumedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'quotes' },
);

QuoteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
QuoteSchema.index({ userId: 1, createdAt: -1 });

export const Quote = defineModel<QuoteDoc>('Quote', QuoteSchema);

export type JobStatus =
  | 'queued'
  | 'scheduled'
  | 'warming'
  | 'waiting'
  | 'hot'
  | 'firing'
  | 'confirming'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface TargetSnapshot {
  name?: string;
  image?: string;
  chain?: string;
  contract?: string;
  slug?: string;
  stageLabel?: string;
}

export interface PrewarmedQuote {
  walletId: string;
  quoteId: string;
  expiresAt: Date;
}

export type WalletFundingStatus = 'ok' | 'short' | 'unknown';

export interface JobFundingWallet {
  walletId: string;
  address: string;
  status: WalletFundingStatus;
  priceWei: string;
  balanceWei?: string;
  gasWei?: string;
  requiredWei?: string;
  message: string;
}

export interface JobFundingSnapshot {
  checkedAt: Date;
  chain: string;
  symbol: string;
  decimals: number;
  gasKnown: boolean;
  summary: string;
  shortWalletIds: string[];
  wallets: JobFundingWallet[];
}

export interface JobDoc {
  _id: string;
  userId: string;
  walletIds: string[];
  dropId: string;
  stageId?: string;
  targetSnapshot?: TargetSnapshot;
  mode: 'now' | 'at' | 'open';
  status: JobStatus;
  runAt?: Date;
  watchWindowSec: number;
  quantity: number;
  maxPriceWei?: string;
  maxTotalWei?: string;
  protectionMode: 'auto' | 'max-unit' | 'max-total' | 'free' | 'off';
  gasPreset: 'calm' | 'standard' | 'fast' | 'aggressive';
  maxFeePerGas?: string;
  priority: number;
  attempts: number;
  eventSeq: number;
  claimedBy?: string;
  claimExpiresAt?: Date;
  prewarmedQuotes?: PrewarmedQuote[];
  prewarmedAt?: Date;
  funding?: JobFundingSnapshot;
  origin: 'web' | 'discord' | 'telegram' | 'api';
  originRef?: string;
  retryOf?: string;
  idempotencyKey?: string;
  errorCode?: string;
  errorMessage?: string;
  startedAt?: Date;
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const JobSchema = new Schema<JobDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    walletIds: { type: [String], required: true },
    dropId: { type: String, required: true },
    stageId: String,
    targetSnapshot: {
      name: String,
      image: String,
      chain: String,
      contract: String,
      slug: String,
      stageLabel: String,
    },
    mode: { type: String, enum: ['now', 'at', 'open'], required: true },
    status: {
      type: String,
      enum: [
        'queued',
        'scheduled',
        'warming',
        'waiting',
        'hot',
        'firing',
        'confirming',
        'succeeded',
        'partial',
        'failed',
        'cancelled',
        'expired',
      ],
      default: 'queued',
    },
    runAt: Date,
    watchWindowSec: { type: Number, default: 600 },
    quantity: { type: Number, default: 1 },
    maxPriceWei: String,
    maxTotalWei: String,
    protectionMode: {
      type: String,
      enum: ['auto', 'max-unit', 'max-total', 'free', 'off'],
      default: 'auto',
    },
    gasPreset: {
      type: String,
      enum: ['calm', 'standard', 'fast', 'aggressive'],
      default: 'standard',
    },
    maxFeePerGas: String,
    priority: { type: Number, default: 0 },
    attempts: { type: Number, default: 0 },
    eventSeq: { type: Number, default: 0 },
    claimedBy: String,
    claimExpiresAt: Date,
    prewarmedQuotes: {
      type: [{ _id: false, walletId: String, quoteId: String, expiresAt: Date }],
      default: undefined,
    },
    prewarmedAt: Date,
    funding: {
      type: {
        checkedAt: Date,
        chain: String,
        symbol: String,
        decimals: Number,
        gasKnown: Boolean,
        summary: String,
        shortWalletIds: [String],
        wallets: [
          {
            _id: false,
            walletId: String,
            address: String,
            status: String,
            priceWei: String,
            balanceWei: String,
            gasWei: String,
            requiredWei: String,
            message: String,
          },
        ],
      },
      default: undefined,
    },
    origin: { type: String, enum: ['web', 'discord', 'telegram', 'api'], required: true },
    originRef: String,
    retryOf: String,
    idempotencyKey: String,
    errorCode: String,
    errorMessage: String,
    startedAt: Date,
    finishedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'jobs' },
);

JobSchema.index({ status: 1, runAt: 1 });
JobSchema.index({ status: 1, claimExpiresAt: 1 });
JobSchema.index({ userId: 1, createdAt: -1 });
JobSchema.index({ dropId: 1 });
JobSchema.index({ retryOf: 1 }, { sparse: true });
JobSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

export const Job = defineModel<JobDoc>('Job', JobSchema);

export interface JobEventDoc {
  _id: string;
  jobId: string;
  seq: number;
  type: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message?: string;
  data?: unknown;
  createdAt: Date;
  updatedAt: Date;
}

const JobEventSchema = new Schema<JobEventDoc>(
  {
    _id: { type: String, default: newId },
    jobId: { type: String, required: true },
    seq: { type: Number, required: true },
    type: { type: String, required: true },
    level: { type: String, enum: ['debug', 'info', 'warn', 'error'], default: 'info' },
    message: String,
    data: Schema.Types.Mixed,
  },
  { ...baseSchemaOptions, collection: 'job_events' },
);

JobEventSchema.index({ jobId: 1, seq: 1 }, { unique: true });
JobEventSchema.index({ jobId: 1, createdAt: 1 });
JobEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export const JobEvent = defineModel<JobEventDoc>('JobEvent', JobEventSchema);

export interface MintAttemptDoc {
  _id: string;
  jobId: string;
  walletId: string;
  stageId: string;
  attemptNo: number;
  status: 'pending' | 'simulating' | 'sent' | 'confirmed' | 'reverted' | 'failed' | 'skipped';
  prepared?: unknown;
  errorCode?: string;
  errorMessage?: string;
  txHash?: string;
  blockNumber?: number;
  gasUsed?: string;
  startedAt: Date;
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MintAttemptSchema = new Schema<MintAttemptDoc>(
  {
    _id: { type: String, default: newId },
    jobId: { type: String, required: true },
    walletId: { type: String, required: true },
    stageId: { type: String, required: true },
    attemptNo: { type: Number, default: 1 },
    status: {
      type: String,
      enum: ['pending', 'simulating', 'sent', 'confirmed', 'reverted', 'failed', 'skipped'],
      default: 'pending',
    },
    prepared: Schema.Types.Mixed,
    errorCode: String,
    errorMessage: String,
    txHash: String,
    blockNumber: Number,
    gasUsed: String,
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'mint_attempts' },
);

MintAttemptSchema.index({ jobId: 1, walletId: 1, stageId: 1, attemptNo: 1 }, { unique: true });
MintAttemptSchema.index({ txHash: 1 }, { sparse: true });
MintAttemptSchema.index({ status: 1 });

export const MintAttempt = defineModel<MintAttemptDoc>('MintAttempt', MintAttemptSchema);

export interface MintDoc {
  _id: string;
  userId: string;
  attemptId: string;
  chain: string;
  contract: string;
  walletAddress: string;
  quantity: number;
  priceWei: string;
  valueWei: string;
  gasUsed?: string;
  txHash: string;
  blockNumber?: number;
  status: 'success' | 'reverted';
  explorer?: string;
  createdAt: Date;
  updatedAt: Date;
}

const MintSchema = new Schema<MintDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    attemptId: { type: String, required: true },
    chain: { type: String, required: true },
    contract: { type: String, required: true, lowercase: true },
    walletAddress: { type: String, required: true, lowercase: true },
    quantity: { type: Number, required: true },
    priceWei: { type: String, required: true },
    valueWei: { type: String, required: true },
    gasUsed: String,
    txHash: { type: String, required: true },
    blockNumber: Number,
    status: { type: String, enum: ['success', 'reverted'], required: true },
    explorer: String,
  },
  { ...baseSchemaOptions, collection: 'mints' },
);

MintSchema.index({ userId: 1, createdAt: -1 });
MintSchema.index({ contract: 1, chain: 1 });

export const Mint = defineModel<MintDoc>('Mint', MintSchema);

export interface MintExecutionDoc {
  _id: string;
  userId: string;
  quoteId: string;
  walletId: string;
  chain: string;
  contract: string;
  walletAddress: string;
  quantity: number;
  unitPriceWei: string;
  valueWei: string;
  gasUsed?: string;
  txHash?: string;
  blockNumber?: number;
  status: 'preparing' | 'sent' | 'confirmed' | 'reverted' | 'failed';
  explorer?: string;
  errorCode?: string;
  errorMessage?: string;
  startedAt: Date;
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MintExecutionSchema = new Schema<MintExecutionDoc>(
  {
    _id: { type: String, default: newId },
    userId: { type: String, required: true },
    quoteId: { type: String, required: true },
    walletId: { type: String, required: true },
    chain: { type: String, required: true },
    contract: { type: String, required: true, lowercase: true },
    walletAddress: { type: String, required: true, lowercase: true },
    quantity: { type: Number, required: true },
    unitPriceWei: { type: String, required: true },
    valueWei: { type: String, required: true },
    gasUsed: String,
    txHash: String,
    blockNumber: Number,
    status: {
      type: String,
      enum: ['preparing', 'sent', 'confirmed', 'reverted', 'failed'],
      required: true,
    },
    explorer: String,
    errorCode: String,
    errorMessage: String,
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
  },
  { ...baseSchemaOptions, collection: 'mint_executions' },
);

MintExecutionSchema.index({ quoteId: 1 }, { unique: true });
MintExecutionSchema.index({ userId: 1, createdAt: -1 });
MintExecutionSchema.index({ txHash: 1 }, { sparse: true });

export const MintExecution = defineModel<MintExecutionDoc>('MintExecution', MintExecutionSchema);
