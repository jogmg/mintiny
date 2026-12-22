import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

const optionalString = z.preprocess(
  (value) => (value === '' || value === undefined || value === null ? undefined : value),
  z.string().optional(),
);

const optionalUrl = z.preprocess(
  (value) => (value === '' || value === undefined || value === null ? undefined : value),
  z.string().url().optional(),
);

function boolWithDefault(defaultValue: boolean) {
  return z.preprocess((value) => {
    if (value === undefined || value === '' || value === null) return defaultValue;
    if (typeof value === 'boolean') return value;
    return String(value).toLowerCase() === 'true';
  }, z.boolean());
}

function intWithDefault(defaultValue: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return z.preprocess(
    (value) => (value === undefined || value === '' || value === null ? defaultValue : value),
    z.coerce.number().int().min(min).max(max),
  );
}

const optionalBigInt = z.preprocess(
  (value) => {
    if (value === undefined || value === '' || value === null) return undefined;
    return typeof value === 'bigint' ? value.toString() : String(value);
  },
  z
    .string()
    .regex(/^\d+$/, 'must be a non-negative integer wei value')
    .transform((value) => BigInt(value))
    .optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    TRUST_PROXY: intWithDefault(0, 0, 10),

    PUBLIC_ORIGIN: z.string().url().default('http://localhost:3000'),
    APP_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),

    SIWE_DOMAIN: z.string().default('localhost:3000'),
    SIWE_URI: z.string().url().default('http://localhost:3000'),
    COOKIE_SECURE: boolWithDefault(false),

    MONGODB_URI: z
      .string()
      .min(1, 'MONGODB_URI is required (cloud MongoDB connection string)')
      .regex(/^mongodb(\+srv)?:\/\//, 'MONGODB_URI must start with mongodb:// or mongodb+srv://'),
    MONGODB_DB: z.string().min(1).default('mintiny'),
    /**
     * Optional comma-separated resolvers for SRV/TXT lookups. Needed when the
     * system DNS server does not answer `mongodb+srv://` queries.
     */
    DNS_SERVERS: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

    JWT_SECRET: z.string().default('dev-only-insecure-jwt-secret-change-before-production'),
    JWT_REFRESH_SECRET: z
      .string()
      .default('dev-only-insecure-refresh-secret-change-before-production'),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL: z.string().default('30d'),

    KMS_PROVIDER: z.enum(['local', 'aws', 'gcp']).default('local'),
    KMS_KEY_ID: optionalString,
    MASTER_KEY: optionalString,
    DECRYPT_WINDOW_MS: intWithDefault(120_000),
    /** Lifetime of a step-up export challenge and its one-time reveal token. */
    WALLET_EXPORT_TTL_SEC: intWithDefault(120, 30, 900),
    /** Lifetime of a single-use client-side-encrypted import intent. */
    WALLET_IMPORT_TTL_SEC: intWithDefault(600, 60, 3_600),

    RPC_ETHEREUM: optionalUrl,
    RPC_BASE: optionalUrl,
    RPC_POLYGON: optionalUrl,
    RPC_ARBITRUM: optionalUrl,
    RPC_OPTIMISM: optionalUrl,
    RPC_ZORA: optionalUrl,
    RPC_BSC: optionalUrl,
    RPC_AVALANCHE: optionalUrl,
    RPC_BERA: optionalUrl,
    RPC_INK: optionalUrl,
    RPC_ROBINHOOD: optionalUrl,
    RPC_ARC: optionalUrl,
    RPC_TIMEOUT_MS: intWithDefault(15_000, 1_000),
    RPC_HEALTH_TIMEOUT_MS: intWithDefault(1_500, 250),

    OPENSEA_API_KEY: optionalString,
    OPENSEA_API_URL: z.string().url().default('https://api.opensea.io/api/v2'),
    OS_HASH_MINT_MODULE: optionalString,
    OS_HASH_MINT_TIMELINE: optionalString,
    OS_HASH_DROP_ELIGIBILITY: optionalString,
    OS_HASH_MINT_QUERY: optionalString,
    SCATTER_API_URL: z.string().url().default('https://api.scatter.art/v1'),
    IPFS_GATEWAYS: z.string().default('https://ipfs.io/ipfs/,https://cloudflare-ipfs.com/ipfs/'),

    DISCORD_TOKEN: optionalString,
    DISCORD_CLIENT_ID: optionalString,
    DISCORD_PUBLIC_KEY: optionalString,
    DISCORD_GUILD_ID: optionalString,
    TELEGRAM_BOT_TOKEN: optionalString,
    TELEGRAM_WEBHOOK_SECRET: optionalString,
    TELEGRAM_WEBHOOK_URL: optionalUrl,

    BULK_CHECK_LIMIT: intWithDefault(50, 1),
    MINT_CONCURRENCY: intWithDefault(5, 1),
    /** Maximum wei per unit of gas; quotes and executions abort above this. */
    MINT_FEE_CEILING_WEI: optionalBigInt,
    WATCH_WINDOW_SEC: intWithDefault(600, 30),
    SCHEDULE_HORIZON_DAYS: intWithDefault(30, 1),
    /** Seconds before the stage start when quotes are built for an `at` job. */
    SCHEDULE_PREWARM_SEC: intWithDefault(60, 0, 600),
    /** Seconds before the stage start when a prewarmed job enters the hot path. */
    SCHEDULE_HOT_LEAD_SEC: intWithDefault(2, 0, 60),
    SCHEDULER_HOST_MODE: z.enum(['always_on', 'best_effort']).default('best_effort'),

    SENTRY_DSN: optionalString,
    OTEL_EXPORTER_OTLP_ENDPOINT: optionalUrl,
    METRICS_ENABLED: boolWithDefault(true),

    /** Base URL for the USD price source (CoinGecko-compatible simple price API). */
    PRICE_API_URL: z.string().url().default('https://api.coingecko.com/api/v3'),
    /** How long a fetched USD price set is served before a refresh is attempted. */
    PRICE_CACHE_TTL_SEC: intWithDefault(60, 5, 3_600),
    /** How long the last good USD price set is retained for fallback. */
    PRICE_STALE_TTL_SEC: intWithDefault(86_400, 60),
    PRICE_TIMEOUT_MS: intWithDefault(5_000, 500, 60_000),
    /** How long a chain gas read is served before a refresh is attempted. */
    GAS_CACHE_TTL_SEC: intWithDefault(15, 2, 600),
    /** How long the last good chain gas estimate is retained for fallback. */
    GAS_STALE_TTL_SEC: intWithDefault(300, 30),

    FEATURE_OPENSEA_ADAPTER: boolWithDefault(true),
    FEATURE_SCATTER_ADAPTER: boolWithDefault(true),
    FEATURE_MULTI_WALLET: boolWithDefault(true),
    FEATURE_POWER_MODE: boolWithDefault(false),

    NEXT_PUBLIC_ORIGIN: optionalString,
    NEXT_PUBLIC_API_URL: optionalString,
    NEXT_PUBLIC_WS_URL: optionalString,

    WEB_PORT: intWithDefault(3000, 1, 65_535),
    API_PORT: intWithDefault(4000, 1, 65_535),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') return;

    if (value.JWT_SECRET.length < 32 || value.JWT_SECRET.startsWith('dev-only')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must be at least 32 characters in production',
      });
    }

    if (value.JWT_REFRESH_SECRET.length < 32 || value.JWT_REFRESH_SECRET.startsWith('dev-only')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be at least 32 characters in production',
      });
    }

    if (value.KMS_PROVIDER === 'local') {
      if (!value.MASTER_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MASTER_KEY'],
          message: 'MASTER_KEY is required when KMS_PROVIDER=local in production',
        });
      } else if (Buffer.from(value.MASTER_KEY, 'base64').length !== 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MASTER_KEY'],
          message: 'MASTER_KEY must be 32 bytes encoded as base64',
        });
      }
    }

    if (!value.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be true in production',
      });
    }

    if (value.SIWE_DOMAIN.startsWith('localhost') || value.SIWE_DOMAIN.startsWith('127.0.0.1')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SIWE_DOMAIN'],
        message: 'SIWE_DOMAIN must be the public host in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export interface EnvParseOptions {
  /** Fail with a readable message instead of returning zod issues. */
  throwOnError?: boolean;
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env,
  options: EnvParseOptions = {},
): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const message = result.error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');

  if (options.throwOnError === false) {
    throw new Error(message);
  }
  throw new Error(`Invalid environment configuration:\n${message}`);
}

export function findEnvFile(start: string = process.cwd()): string | undefined {
  let directory = start;
  for (;;) {
    const candidate = join(directory, '.env');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (source === process.env) {
    const file = findEnvFile();
    if (file) loadDotenv({ path: file });
  }
  return parseEnv(source);
}

export function isProduction(env: Pick<Env, 'NODE_ENV'>): boolean {
  return env.NODE_ENV === 'production';
}
