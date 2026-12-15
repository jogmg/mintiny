# 06 — Data Model and API

> The contract between the engine, the surfaces, and the database.

**Database:** MongoDB 7, connected with `MONGODB_URI` and scoped to `MONGODB_DB`. ODM: Mongoose. Migrations: `migrate-mongo`. Redis remains the queue/cache/lock layer.

---

## 1. Logical data model

MongoDB does not enforce foreign keys. The diagram shows **references by ID**; application code and indexes enforce the important invariants.

```mermaid
erDiagram
    users ||--o{ identities : "links"
    users ||--o{ wallets : "owns"
    users ||--o{ jobs : "creates"
    users ||--o{ mints : "owns"
    users ||--o{ sessions : "has"

    nft_collections ||--o{ drops : "has"
    drops ||--o{ stages : "has"

    wallets ||--o{ eligibility_checks : "checked"
    stages ||--o{ eligibility_checks : "checked_in"

    jobs ||--o{ job_events : "emits"
    jobs ||--o{ mint_attempts : "contains"
    mint_attempts ||--o| mints : "produces"

    drops ||--o{ jobs : "targets"
    stages ||--o{ mint_attempts : "targets"
```

**Why documents fit this product**

- Adapter payloads and stage shapes vary by launchpad; `Mixed`/nested subdocuments absorb that without schema churn.
- A job is naturally one document with an array of wallet IDs and display snapshots.
- Events and attempts are append-only child collections with unique indexes for idempotency.
- Redis holds the only hot, disposable state (queues, locks, 60-second caches).

---

## 2. Mongoose models

Conventions:

- `_id` is a **UUIDv7 string** (sortable, non-enumerable). The API exposes it as `id`.
- All `*Wei` and supply values are **decimal strings**; never store them as JS numbers.
- Timestamps are BSON `Date` in UTC. Stage `startTime`/`endTime` are stored as `Date` and serialized to Unix seconds by the API.
- Every query that returns user data is scoped by `userId` at the repository level.
- `encryptedKey` is `select: false`; only the vault repository can load it with an explicit projection.
- `toJSON` maps `_id` → `id` and removes `__v`.

```ts
// packages/db/src/schemas/common.ts
export const baseSchemaOptions = {
  timestamps: true,
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc, ret) => {
      ret.id = String(ret._id);
      delete ret._id;
      delete ret.__v;
      return ret;
    },
  },
} as const;
```

### 2.1 `users`

```ts
const UserSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  displayName: String,
  timezone: { type: String, default: "UTC" },
  defaultChain: { type: String, default: "ethereum" },
  settings: { type: Schema.Types.Mixed, default: {} },
  deletedAt: Date,
}, baseSchemaOptions);

UserSchema.index({ deletedAt: 1 });
```

### 2.2 `identities`

```ts
const IdentitySchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true, index: true },
  provider: { type: String, enum: ["discord", "telegram"], required: true },
  providerUserId: { type: String, required: true },
  username: String,
  linkedAt: { type: Date, default: Date.now },
}, baseSchemaOptions);

IdentitySchema.index({ provider: 1, providerUserId: 1 }, { unique: true });
```

### 2.3 `wallets`

```ts
const WalletSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  address: { type: String, required: true, lowercase: true },
  label: String,
  custody: {
    type: String,
    enum: ["generated", "imported", "external", "watch"],
    required: true,
  },
  chainScope: { type: [String], default: [] },
  encryptedKey: { type: String, select: false }, // envelope ciphertext, never plaintext
  keyVersion: { type: Number, default: 1 },
  kmsKeyId: String,
  ephemeral: { type: Boolean, default: false },
  burnAfterMint: { type: Boolean, default: false },
  ephemeralExpiresAt: Date, // set after the first confirmed mint for ephemeral wallets
  lastUsedAt: Date, // set when a vault mint is broadcast
}, baseSchemaOptions);

WalletSchema.index({ userId: 1, address: 1 }, { unique: true });
WalletSchema.index({ address: 1 });
WalletSchema.index({ userId: 1, createdAt: 1 });
WalletSchema.index({ ephemeral: 1, ephemeralExpiresAt: 1 });
```

### 2.4 `nft_collections`

```ts
const NftCollectionSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  chain: { type: String, required: true },
  contract: { type: String, required: true, lowercase: true },
  slug: String,
  platform: {
    type: String,
    enum: ["opensea", "seadrop", "scatter", "manifold", "zora", "generic"],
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
    enum: ["verified", "best-effort", "experimental"],
    default: "best-effort",
  },
  raw: Schema.Types.Mixed,
  fetchedAt: { type: Date, default: Date.now },
}, baseSchemaOptions);

NftCollectionSchema.index({ chain: 1, contract: 1 }, { unique: true });
NftCollectionSchema.index({ slug: 1 });
NftCollectionSchema.index({ name: "text" });
```

### 2.5 `drops` and `stages`

```ts
const DropSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  collectionId: { type: String, required: true, index: true },
  platform: { type: String, required: true },
  platformRef: String,
  fetchedAt: { type: Date, default: Date.now },
}, baseSchemaOptions);

const StageSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  dropId: { type: String, required: true },
  index: { type: Number, required: true },
  type: {
    type: String,
    enum: ["public", "allowlist", "signed", "gtd", "token-gated", "unknown"],
    default: "unknown",
  },
  label: { type: String, required: true },
  startTime: Date,
  endTime: Date,
  priceWei: { type: String, default: "0" },
  currency: {
    symbol: { type: String, default: "ETH" },
    address: { type: String, lowercase: true },
    decimals: { type: Number, default: 18 },
  },
  maxPerWallet: Number,
  supply: String,
  allowlistCount: Number,
  raw: Schema.Types.Mixed,
}, baseSchemaOptions);

StageSchema.index({ dropId: 1, index: 1 }, { unique: true });
StageSchema.index({ dropId: 1, startTime: 1 });
```

Cache documents are upserted by natural key (`chain+contract`, `dropId+index`), so re-resolution does not create duplicates.

### 2.6 `eligibility_checks`

```ts
const EligibilityCheckSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  walletId: { type: String, required: true },
  stageId: { type: String, required: true },
  result: { type: String, enum: ["eligible", "ineligible", "unknown"], required: true },
  priceWei: String,
  maxMintable: Number,
  reason: String,
  confidence: { type: String, enum: ["on-chain", "authenticated", "inferred"] },
  checkedAt: { type: Date, default: Date.now },
}, baseSchemaOptions);

EligibilityCheckSchema.index({ walletId: 1, stageId: 1 }, { unique: true });
EligibilityCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
```

Upsert per `(walletId, stageId)`; Redis still serves the 60-second hot cache.

### 2.7 `quotes`

```ts
const QuoteSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  walletId: { type: String, required: true },
  stageId: { type: String, required: true },
  quantity: { type: Number, required: true },
  unitPriceWei: { type: String, required: true },
  totalPriceWei: { type: String, required: true },
  gasUnits: String,
  gasWei: String,
  totalWei: String,
  protection: Schema.Types.Mixed,
  prepared: Schema.Types.Mixed,
  simulationOk: { type: Boolean, default: false },
  simulationErr: String,
  expiresAt: { type: Date, required: true },
  consumedAt: Date,
}, baseSchemaOptions);

QuoteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
QuoteSchema.index({ userId: 1, createdAt: -1 });
```

`consumedAt` is set atomically before quote execution. MongoDB is authoritative for
single-use semantics; Redis only holds disposable quote hot state.

### 2.7.1 `mint_executions`

```ts
const MintExecutionSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  quoteId: { type: String, required: true },
  walletId: { type: String, required: true },
  chain: { type: String, required: true },
  contract: { type: String, required: true },
  walletAddress: { type: String, required: true },
  quantity: { type: Number, required: true },
  unitPriceWei: { type: String, required: true },
  valueWei: { type: String, required: true },
  txHash: String,
  blockNumber: Number,
  gasUsed: String,
  status: { type: String, enum: ['preparing', 'sent', 'confirmed', 'reverted', 'failed'] },
  explorer: String,
  errorCode: String,
  errorMessage: String,
  startedAt: Date,
  finishedAt: Date,
}, baseSchemaOptions);

MintExecutionSchema.index({ quoteId: 1 }, { unique: true });
MintExecutionSchema.index({ userId: 1, createdAt: -1 });
MintExecutionSchema.index({ txHash: 1 }, { sparse: true });
```

There is one execution record per quote. It contains transaction/receipt metadata only;
private keys and signed transaction payloads are never persisted.

### 2.8 `jobs`

```ts
const JobSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  walletIds: { type: [String], required: true },

  dropId: { type: String, required: true },
  stageId: String,

  // Denormalized for fast rendering and durable history if the collection changes.
  targetSnapshot: {
    name: String,
    image: String,
    chain: String,
    contract: String,
    slug: String,
    stageLabel: String,
  },

  mode: { type: String, enum: ["now", "at", "open"], required: true },
  status: {
    type: String,
    enum: [
      "queued", "scheduled", "warming", "waiting", "hot", "firing",
      "confirming", "succeeded", "partial", "failed", "cancelled", "expired",
    ],
    default: "queued",
  },

  runAt: Date,
  watchWindowSec: { type: Number, default: 600 },
  quantity: { type: Number, default: 1 },
  maxPriceWei: String,
  maxTotalWei: String,
  protectionMode: {
    type: String,
    enum: ["auto", "max-unit", "max-total", "free", "off"],
    default: "auto",
  },
  gasPreset: { type: String, enum: ["calm", "standard", "fast", "aggressive"], default: "standard" },
  maxFeePerGas: String,

  priority: { type: Number, default: 0 },
  attempts: { type: Number, default: 0 },
  eventSeq: { type: Number, default: 0 }, // atomic counter for job_events.seq

  origin: { type: String, enum: ["web", "discord", "telegram", "api"], required: true },
  originRef: String,
  retryOf: String,
  errorCode: String,
  errorMessage: String,

  startedAt: Date,
  finishedAt: Date,
}, baseSchemaOptions);

JobSchema.index({ status: 1, runAt: 1 });
JobSchema.index({ userId: 1, createdAt: -1 });
JobSchema.index({ dropId: 1 });
JobSchema.index({ retryOf: 1 }, { sparse: true });
```

`status=expired` with `errorCode=HOST_OFFLINE` means the worker could not start before the horizon (for example, a free-plan machine was paused). The UI must show this as a missed job that sent no transaction, not as a mint failure.

### 2.9 `job_events`

```ts
const JobEventSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  jobId: { type: String, required: true },
  seq: { type: Number, required: true },
  type: { type: String, required: true },
  level: { type: String, enum: ["debug", "info", "warn", "error"], default: "info" },
  message: String,
  data: Schema.Types.Mixed,
}, baseSchemaOptions);

JobEventSchema.index({ jobId: 1, seq: 1 }, { unique: true });
JobEventSchema.index({ jobId: 1, createdAt: 1 });
JobEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });
```

`seq` is allocated by atomically incrementing `jobs.eventSeq`; the unique index makes concurrent writers safe.

### 2.10 `mint_attempts` and `mints`

```ts
const MintAttemptSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  jobId: { type: String, required: true },
  walletId: { type: String, required: true },
  stageId: { type: String, required: true },
  attemptNo: { type: Number, default: 1 },
  status: {
    type: String,
    enum: ["pending", "simulating", "sent", "confirmed", "reverted", "failed", "skipped"],
    default: "pending",
  },
  prepared: Schema.Types.Mixed,
  errorCode: String,
  errorMessage: String,
  txHash: String,
  blockNumber: Number,
  gasUsed: String,
  startedAt: { type: Date, default: Date.now },
  finishedAt: Date,
}, baseSchemaOptions);

MintAttemptSchema.index(
  { jobId: 1, walletId: 1, stageId: 1, attemptNo: 1 },
  { unique: true }
);
MintAttemptSchema.index({ txHash: 1 }, { sparse: true });
MintAttemptSchema.index({ status: 1 });

const MintSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  attemptId: { type: String, required: true, unique: true },
  chain: { type: String, required: true },
  contract: { type: String, required: true, lowercase: true },
  walletAddress: { type: String, required: true, lowercase: true },
  quantity: { type: Number, required: true },
  priceWei: { type: String, required: true },
  valueWei: { type: String, required: true },
  gasUsed: String,
  txHash: { type: String, required: true, unique: true },
  blockNumber: Number,
  status: { type: String, enum: ["success", "reverted"], required: true },
  explorer: String,
}, baseSchemaOptions);

MintSchema.index({ userId: 1, createdAt: -1 });
MintSchema.index({ contract: 1, chain: 1 });
```

### 2.11 Auth, notifications, audit

```ts
const SessionSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  refreshHash: { type: String, required: true },
  previousRefreshHash: String,       // accepted for 60s after a rotation
  previousRefreshExpiresAt: Date,
  family: { type: String, required: true },
  userAgent: String,
  ipHash: String,
  expiresAt: { type: Date, required: true },
  revokedAt: Date,
}, baseSchemaOptions);

SessionSchema.index({ userId: 1 });
SessionSchema.index({ family: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const ApiKeySchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  name: { type: String, required: true },
  keyHash: { type: String, required: true, unique: true },
  scopes: { type: [String], default: [] },
  lastUsedAt: Date,
}, baseSchemaOptions);

ApiKeySchema.index({ userId: 1 });

const NotificationSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  userId: { type: String, required: true },
  channel: { type: String, enum: ["in-app", "discord", "telegram", "email"], required: true },
  template: { type: String, required: true },
  payload: Schema.Types.Mixed,
  status: { type: String, default: "pending" },
  attempts: { type: Number, default: 0 },
  sentAt: Date,
}, baseSchemaOptions);

NotificationSchema.index({ status: 1, createdAt: 1 });
NotificationSchema.index({ userId: 1, createdAt: -1 });

const AuditLogSchema = new Schema({
  _id: { type: String, default: uuidv7 },
  actorType: { type: String, enum: ["user", "operator", "system"], required: true },
  actorId: String,
  action: { type: String, required: true },
  targetType: String,
  targetId: String,
  ipHash: String,
  metadata: Schema.Types.Mixed,
}, baseSchemaOptions);

AuditLogSchema.index({ actorId: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });
```

---

## 3. Consistency, idempotency, and migrations

### 3.1 Single-document atomicity first

Most operations touch one document:

- Create/update a wallet, collection, drop, stage, quote, notification.
- Transition a job with a compare-and-set:

```ts
const job = await Job.findOneAndUpdate(
  { _id: jobId, status: { $in: ["queued", "scheduled"] } },
  { $set: { status: "firing", startedAt: new Date() }, $inc: { attempts: 1 } },
  { new: true }
);
if (!job) return; // another worker won, or the job was cancelled
```

This is the primary defense against double firing.

### 3.2 Multi-document operations

MongoDB transactions require a **replica set**. Mintiny uses a managed cloud MongoDB such as Atlas, which provides one. Use them only where the invariant spans documents:

- Create job + initial `job.created` event.
- Confirm mint + write attempt + write mint receipt.

If the deployment is a standalone MongoDB, use this fallback:

1. Write the parent document first (idempotent by `_id`/unique key).
2. Write children with unique keys; retries hit duplicate-key and are ignored.
3. A repair job finds parents missing expected children and completes them.

The code should not assume transactions are available; wrap them behind a helper that falls back.

### 3.3 Idempotency

| Guard | Mechanism |
| --- | --- |
| Create job | `Idempotency-Key` stored on the job as `idempotencyKey` with a unique sparse index |
| Create mint | Unique `(jobId, walletId, stageId, attemptNo)` and `mints.txHash` |
| Event append | Unique `(jobId, seq)` with atomic `eventSeq` increment |
| State transition | `findOneAndUpdate` filtered by expected status |
| API replay | Idempotency record in Redis (24 h) + unique index in MongoDB |

Map duplicate-key error `11000` to a deterministic API response, never a 500.

### 3.4 Indexes and migrations

- `syncIndexes()` is allowed **only in development**.
- Production index changes ship as `migrate-mongo` migrations (`createIndex`, `dropIndex`, backfills).
- Deploy order for breaking changes: expand (new field + dual write) → backfill → switch reads → contract.
- Backfills are chunked (`_id` range or `createdAt` cursor), resumable, and rate-limited.
- Validate every write with zod at the API/worker boundary; Mongoose validation is a second line, not the only one.

Add `idempotencyKey` to the `jobs` schema:

```ts
idempotencyKey: { type: String },
JobSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
```

### 3.5 Retention

| Data | Retention |
| --- | --- |
| Job events | 90 days (TTL) |
| Quotes | 60 seconds after expiry (TTL) |
| Sessions | Until `expiresAt` (TTL) |
| Eligibility checks | 7 days (TTL) |
| Audit logs | 1 year (TTL) |
| Mints, jobs, wallets | Until user deletion (soft delete for wallets/jobs) |

---

## 4. Redis keys

| Key pattern | Type | TTL | Purpose |
| --- | --- | --- | --- |
| `session:{userId}:{sessionId}` | string | 15 min | Access token revocation check |
| `nonce:{wallet}` | string | 5 min | SIWE nonce |
| `opensea:siwe:session:{userId}:{address}` | string (AES-256-GCM envelope) | scoped-token life | OpenSea SIWE cookies, PAT, wallet JWT for one account and wallet (never plaintext) |
| `opensea:siwe:session:{userId}:{address}:lastError` | JSON | 1 h | Last OpenSea session/entitlement error for that account and wallet |
| `opensea:siwe:challenge:{userId}:{address}` | JSON | 5 min | Pending nonce, issued-at, and Cloudflare cookie for that account and wallet |
| `drop:{chain}:{contract}` | JSON | 60 s | Stage cache |
| `collection:{chain}:{contract}` | JSON | 10 min | Metadata cache |
| `elig:v2:{userId}:{chain}:{contract}:{stageId}:{wallet}` | JSON | 60 s | Eligibility cache, isolated per account and wallet |
| `quote:{id}` | JSON | 60 s | Single-use quote |
| `lock:wallet:{id}:nonce` | string | 30 s | Nonce/send mutex |
| `lock:job:{id}` | string | 60 s | Single firing worker |
| `lock:scheduler:leader` | string | 15 s | Sweeper leader |
| `ratelimit:{scope}:{id}` | counter | window | Rate limiting |
| `linkcode:{code}` | JSON | 10 min | Channel linking |
| `import:{token}` | JSON | 10 min | Secure key import intent |
| `export:{token}` | JSON | 2 min | Key export intent |
| `rpc:health:{chain}` | hash | 30 s | Latency/failure scores |
| `pubsub:job:{id}` | channel | — | WebSocket fan-out |

---

## 5. API conventions

- Base path: `/v1`. Through the public origin that is `${API_URL}/v1`; Caddy strips `/api` before the request reaches Nest.
- Auth: `Authorization: Bearer <access_token>` or `HttpOnly` cookie for the web app. Channel services use a scoped service token.
- Content type: `application/json`.
- Errors:

```json
{
  "error": {
    "code": "STAGE_NOT_OPEN",
    "message": "This stage opens at 2026-12-03T18:00:00Z.",
    "details": { "stageId": "…", "startTime": 1796407200 },
    "requestId": "req_01J…"
  }
}
```

- Pagination: cursor-based (`?limit=20&cursor=…`) returning `{ items, nextCursor }`. Use `_id` or `(createdAt, _id)` as the cursor.
- Idempotency: `Idempotency-Key` header required on `POST /mints` and `POST /jobs`; replays return the original result.
- Rate limits: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; `429` includes `Retry-After`.
- Dates: ISO 8601 UTC; durations in seconds.
- Big numbers: decimal strings.

---

## 6. Endpoints

### 6.1 Auth

| Method | Path | Description |
| --- | --- | --- |
| POST | `/auth/nonce` | Issue SIWE nonce for an address |
| POST | `/auth/verify` | Verify SIWE signature, create session |
| POST | `/auth/refresh` | Rotate refresh token |
| POST | `/auth/logout` | Revoke session |
| GET | `/auth/sessions` | List active sessions |
| DELETE | `/auth/sessions/:id` | Revoke a session |
| POST | `/auth/link-codes` | Issue a channel link code (service token) |
| POST | `/auth/link` | Consume a code after SIWE |
| GET | `/auth/me` | Current user and linked identities |

### 6.2 Collections and drops

| Method | Path | Description |
| --- | --- | --- |
| POST | `/collections/resolve` | Resolve raw input → collection + drop + stages |
| GET | `/collections/:chain/:address` | Cached collection |
| GET | `/collections/:chain/:address/drop` | Cached drop + stages |
| POST | `/collections/:chain/:address/refresh` | Force refresh |
| POST | `/drops/:dropId/eligibility` | Check wallets against a stage/drop (JSON) |
| POST | `/drops/:dropId/eligibility-stream` | Check wallets with NDJSON progress |
| POST | `/opensea/session/challenge` | Build the exact `opensea.io` SIWE challenge for the requested connected wallet |
| POST | `/opensea/session/verify` | Verify the wallet signature and store the scoped PAT and wallet JWT for that wallet |
| GET | `/opensea/session?address=` | Session status, scopes, expiry, and last entitlement error for the requested wallet |
| DELETE | `/opensea/session?address=` | Revoke the requested wallet's local OpenSea session only |
| GET | `/share/drops/:ref` | Public share card data |

**Resolve request**

```json
{ "input": "https://opensea.io/collection/toadlings", "quantity": 1 }
```

**Resolve response (truncated)**

```json
{
  "collection": {
    "chain": "base",
    "contract": "0xabc…",
    "slug": "toadlings",
    "platform": "opensea",
    "name": "Toadlings",
    "verified": true,
    "maxSupply": "10000",
    "totalSupply": "4210",
    "socials": { "website": "https://…", "twitter": "https://…" },
    "capability": "verified"
  },
  "drop": {
    "id": "drp_…",
    "stages": [
      {
        "id": "stg_…",
        "index": 0,
        "type": "gtd",
        "label": "GTD c00l",
        "startTime": 1796407200,
        "endTime": 1796410800,
        "priceWei": "0",
        "currency": { "symbol": "ETH", "decimals": 18 },
        "maxPerWallet": 2,
        "status": "upcoming"
      },
      {
        "id": "stg_…",
        "index": 1,
        "type": "public",
        "label": "Public",
        "startTime": 1796410800,
        "priceWei": "300000000000000",
        "currency": { "symbol": "ETH", "decimals": 18 },
        "maxPerWallet": 20,
        "status": "upcoming"
      }
    ]
  },
  "capability": "verified",
  "degraded": false
}
```

### 6.3 Wallets

| Method | Path | Description |
| --- | --- | --- |
| GET | `/wallets` | List owner-scoped vault and linked wallets |
| POST | `/wallets` | Generate N vault wallets (body: `{ count, label? }`) |
| POST | `/wallets/import/intent` | Issue a single-use P-256 public key and import token |
| POST | `/wallets/import` | Consume the token and store the key from a client-side envelope |
| GET | `/wallets/:id` | Wallet detail |
| PATCH | `/wallets/:id` | Rename, set burn-after-mint |
| DELETE | `/wallets/:id` | Delete (requires confirmation; keeps history) |
| POST | `/wallets/:id/export/challenge` | Issue a wallet-bound step-up SIWE challenge |
| POST | `/wallets/:id/export` | Consume the challenge, return a one-time key-page token |
| POST | `/wallets/export/reveal` | Consume the one-time token and return the key (`no-store`) |
| POST | `/wallets/:id/rotate` | Re-encrypt the wallet under the next AAD version |
| GET | `/wallets/:id/balance?chains=` | (v1.1) Native balances |
| POST | `/wallets/disperse` | (v1.1) Fund wallets from one source |
| POST | `/wallets/collect` | (v1.1) Sweep NFTs to a destination |

### 6.3.1 Vault wallet onboarding

Authenticated users can create or import local vault wallets:

- `POST /wallets` generates one vault wallet (or up to 10) and stores only an AES-GCM envelope, never the plaintext key.
- `POST /wallets/import/intent` issues a single-use P-256 public key and import token. The token is stored in Redis only as a SHA-256 hash with `WALLET_IMPORT_TTL_SEC` (default 600 seconds), and the response includes the AAD string binding the envelope to the token hash and user id.
- `POST /wallets/import` accepts `{ token, envelope: { epk, iv, ciphertext }, label?, chainScope?, burnAfterMint?, ephemeral? }`. It consumes the token atomically (`GETDEL`), opens the ECDH-P256 → HKDF-SHA256 → AES-256-GCM envelope in memory, derives and verifies the address, encrypts the key under the wallet/user/version AAD, rejects duplicate addresses, and writes a `wallet.imported` audit event. `ephemeral` defaults to true when `burnAfterMint` is set and false otherwise; pass `false` to delete immediately after the confirmed mint. Raw `privateKey` request bodies are rejected.
- `GET /wallets` and `GET /wallets/:id` are owner-scoped.
- `PATCH /wallets/:id` updates label, chain scope, or burn-after-mint behavior.
- `DELETE /wallets/:id` removes the vault record; execution history remains separately auditable.

The browser import form accepts a raw private key or a 12–24 word BIP-39 seed phrase; seed phrases are validated and derived to the first default Ethereum account (`m/44'/60'/0'/0/0`) locally, and only the derived 32-byte key is sealed and sent. Generation/import is available with `KMS_PROVIDER=local` and `MASTER_KEY`; AWS and GCP providers use the `KMS_KEY_ID` provider abstraction for both generated and imported keys. On mint broadcast the API records `lastUsedAt`. `burnAfterMint` wallets delete after their next confirmed mint, except ephemeral imported keys, which are scheduled for deletion 24 hours after the last completed job/mint by the worker sweeper (active jobs block deletion and extend the deadline). Wallet responses include `ephemeralExpiresAt` once that deadline is scheduled. Web onboarding surfaces generation and private-key import only after SIWE authentication and warns that importing/exporting private keys requires explicit custody of key material.

### 6.3.2 Vault key export and rotation

Export is a three-step, owner-scoped flow:

1. `POST /wallets/:id/export/challenge` returns a SIWE challenge bound to the
   session address, user id, and wallet id. Challenges live for 120 seconds.
2. `POST /wallets/:id/export` verifies the fresh signature and returns
   `{ token, expiresAt }`. The token is 32 random bytes, stored in Redis only as a
   SHA-256 hash, and is single-use with a `WALLET_EXPORT_TTL_SEC` lifetime
   (default 120 seconds). No key material is returned yet.
3. `POST /wallets/export/reveal` consumes the token atomically (`GETDEL`) before
   decryption, verifies the derived address against the stored wallet address,
   writes an audit event, and returns
   `{ walletId, address, privateKey }`. Responses set
   `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`,
   and `Expires: 0`. The web page clears the key after 60 seconds or on navigation.

`POST /wallets/:id/rotate` decrypts with the current AAD, verifies the derived
address, re-encrypts with the next `keyVersion` (and the currently configured
`KMS_KEY_ID`), and updates `{ encryptedKey, keyVersion, kmsKeyId }` only when the
old `keyVersion` still matches. Concurrent rotations return `CONFLICT` rather than
overwriting each other. Both export and rotation write `AuditLog` events
(`wallet.export.authorized`, `wallet.export.revealed`, `wallet.rotated`).

Export and rotation reject `external` and `watch` custody. The key is never
returned from `GET /wallets`, `PATCH /wallets/:id`, or `/auth/me`. Export
notifications and scheduled rotation are not implemented yet.

### 6.4 Quotes and mints

| Method | Path | Description |
| --- | --- | --- |
| POST | `/mints/quote` | Build a priced, simulated plan |
| GET | `/quotes/:id` | Retrieve an unexpired quote |
| POST | `/quotes/:id/execute` | Atomically consume and execute one quote |
| POST | `/mints/execute` | Fan out up to 50 quotes across distinct wallets |
| GET | `/mints/:id` | Read execution state and refresh its receipt |
| POST | `/mints/external-broadcast` | Submit a browser-signed external-wallet transaction for verification and recording |
| POST | `/mints/:id/speed-up` | (v1.1) Replace a stuck tx |

**Quote request**

```json
{
  "target": { "input": "https://opensea.io/collection/toadlings" },
  "stageId": "stg_…",
  "walletId": "wal_…",
  "quantity": 2,
  "protection": { "mode": "auto" },
  "gasPreset": "standard"
}
```

**Quote response**

```json
{
  "quoteId": "qte_…",
  "stage": { "type": "public", "label": "Public" },
  "quantity": 2,
  "unitPriceWei": "300000000000000",
  "totalPriceWei": "600000000000000",
  "estimatedGasWei": "42000000000000",
  "estimatedTotalWei": "642000000000000",
  "currency": { "symbol": "ETH", "decimals": 18 },
  "protection": { "mode": "auto", "maxPriceWei": "600000000000000" },
  "simulation": { "ok": true },
  "expiresAt": "2026-12-02T18:01:00Z"
}
```

`POST /quotes/:id/execute` has no request body. It consumes the quote once,
re-checks price protection, re-simulates, estimates gas, signs with an owned local
vault wallet, broadcasts, and waits briefly for a receipt. A pending transaction
returns with `status: "sent"`; poll `GET /mints/:executionId` for its receipt.
Quotes support `KMS_PROVIDER=local`, `aws`, and `gcp` for `generated`/`imported`
vault wallets. The wallet ciphertext is decrypted with AAD
`wallet:<walletId>|user:<userId>|v<keyVersion>` and is never logged or persisted in
plaintext. External wallets sign in the browser and submit the broadcast
transaction through `POST /mints/external-broadcast`; the API verifies the chain,
sender, target, value, and calldata against the quote before recording the
execution. Vault key export and rotation are implemented in §6.3.2 with fresh-SIWE
step-up, one-time no-store reveal links, audit events, and versioned rotation.
For fan-out, send `{ "quoteIds": ["qte_…", "qte_…"] }` to `POST /mints/execute`.
The endpoint limits concurrent sends, requires a different wallet per quote, and
returns an independent execution or error result for each quote.

**Execute response**

```json
{
  "executionId": "mex_…",
  "quoteId": "qte_…",
  "walletId": "wal_…",
  "chain": "base",
  "status": "confirmed",
  "txHash": "0x…",
  "explorer": "https://basescan.org/tx/0x…",
  "blockNumber": 21884102,
  "gasUsed": "42000"
}
```

### 6.5 Jobs

> **Implemented (Phase 4, partial).** A job repository persists jobs and an atomic
> `eventSeq` event log with validated transitions, BullMQ delayed enqueue, an
> atomic claim/leader lock, an API dispatcher reusing the mint engine, at-mode
> prewarm/hot phases, open-mode (`watch`) polling with probe-then-fan-out and a
> `watchWindowSec` deadline, a worker sweeper, live `job.updated` WebSocket frames
> with `Last-Event-ID` resume, in-app notifications, and the jobs/notifications web
> UI. Still planned: edit-before-hot (`PATCH`), the paginated events endpoint, and
> non-in-app notification channels.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/jobs` | Create mint-now, scheduled, or watch job |
| GET | `/jobs` | List jobs (status, mode, drop) |
| GET | `/jobs/:id` | Job + events + attempts |
| PATCH | `/jobs/:id` | Edit before hot window (planned) |
| POST | `/jobs/:id/cancel` | Cancel |
| POST | `/jobs/:id/retry` | Create a retry job for failed attempts |
| GET | `/jobs/:id/events` | Paginated event log (planned; live events stream over WebSocket) |

**Create job request**

```json
{
  "target": { "input": "0xabc… on base" },
  "mode": "open",
  "walletIds": ["wal_…", "wal_…"],
  "quantity": 1,
  "protection": { "mode": "auto" },
  "gasPreset": "fast",
  "watchWindowSec": 600
}
```

**Create job response**

```json
{
  "job": {
    "id": "job_…",
    "mode": "open",
    "status": "queued",
    "dropId": "drp_…",
    "stageId": "stg_…",
    "wallets": 2,
    "quantity": 1,
    "runAt": null,
    "priceProtection": { "mode": "auto" }
  },
  "preflight": {
    "balanceOk": true,
    "eligibility": "eligible",
    "stageOpen": false,
    "estimatedOpenAt": 1796410800,
    "scheduler": { "hostMode": "best_effort", "guaranteed": false }
  }
}
```

### 6.6 Notifications and settings

| Method | Path | Description |
| --- | --- | --- |
| GET | `/notifications` | In-app feed |
| POST | `/notifications/read` | Mark read |
| GET | `/settings` | User settings |
| PATCH | `/settings` | Update timezone, defaults, notifications |

### 6.7 Service/internal

| Method | Path | Description |
| --- | --- | --- |
| POST | `/internal/resolve` | Worker → API result ingestion (signed) |
| POST | `/internal/jobs/:id/events` | Worker event ingestion (signed) |
| GET | `/health` | Liveness/readiness + dependency checks (Mongo, Redis, RPC) + scheduler host mode (`always_on` / `best_effort`) |
| GET | `/metrics` | Prometheus (private) |

---

## 7. WebSocket contract

Connect: `${PUBLIC_ORIGIN}/ws` (same origin as the web app; the reverse proxy forwards `/ws` to the API). The path is outside the `/v1` API prefix.

Auth is the same session as HTTP: the browser sends the `mintiny_access` `HttpOnly` cookie automatically during the upgrade, and non-browser clients send `Authorization: Bearer <access_token>`. There is no token in the query string. The server resolves the token through the shared `AuthService.authenticateAccess`, so a missing, expired, or revoked session is rejected before any event is sent.

On success the server sends a `ready` frame:

```json
{ "type": "ready", "address": "0x…", "userId": "usr_…", "ts": 1733500000000 }
```

Client messages:

```json
{ "type": "subscribe", "topics": ["job:job_…", "user:usr_…"] }
{ "type": "unsubscribe", "topics": ["job:job_…"] }
{ "type": "ping" }
```

Server events:

```json
{ "type": "pong", "ts": 1733500000000 }
{ "type": "job.state", "jobId": "job_…", "status": "firing", "at": "…" }
{ "type": "mint.progress", "jobId": "job_…", "wallet": "0x…", "stage": "sent", "hash": "0x…" }
{ "type": "mint.receipt", "jobId": "job_…", "wallet": "0x…", "status": "success", "explorer": "…" }
{ "type": "job.terminal", "jobId": "job_…", "status": "succeeded", "summary": { "ok": 2, "total": 2 } }
{ "type": "drop.updated", "dropId": "drp_…", "stages": [ … ] }
```

- Unauthenticated upgrades close with WebSocket code `1008` (policy violation). Clients should treat `1008` as a signal to refresh the session, not to retry blindly.
- App-level `ping` → `pong`, plus a server heartbeat every 30 s; reconnect with exponential backoff and resume from `Last-Event-ID` (events have monotonic `seq` per job).
- Bots do not use WebSocket to the API in v1; they receive events via an internal subscription or poll the job endpoint with backoff.

---

## 8. Bot integration contracts

### 8.1 Discord

- **Preferred mode for now:** **gateway** (outbound WebSocket), which needs no public HTTPS endpoint and works behind Instabox without a domain.
- **Webhook mode (when a stable domain exists):** `POST /webhooks/discord`.
- **Verification:** Ed25519 signature (`X-Signature-Ed25519`, `X-Signature-Timestamp`) against the app public key; reject invalid with 401.
- **Ping:** respond to type `1` with type `1`.
- **Commands:** registered globally via REST at deploy; interaction type `2` (application command), `3` (component), `5` (modal).
- **Acknowledgement:** respond `type: 5` (deferred channel message) within 3 s, then `PATCH /webhooks/{app}/{token}/messages/@original`.
- **Custom IDs:** `mp:<action>:<entity>:<id>` (e.g., `mp:mint:confirm:qte_…`), max 100 chars, include an expiry timestamp where relevant.
- **Modals:** used for quantity, max price, and schedule time.
- **Ephemeral:** wallet operations, errors, and sensitive links.

### 8.2 Telegram

- **Preferred mode for now:** **long polling** (no public endpoint needed).
- **Webhook mode (when a stable domain exists):** `POST /webhooks/telegram`; verify `X-Telegram-Bot-Api-Secret-Token`.
- **Updates:** handle `message`, `callback_query`, and `inline_query` (share cards).
- **Callback data:** ≤ 64 bytes; use short IDs that map to server-side state (`m:qte_…`, `s:job_…`).
- **Edit throttling:** at most one edit per second per message; coalesce progress events.
- **Deep links:** `https://t.me/<bot>?start=<link-code>` for onboarding.

### 8.3 Shared conversation intents

Both bots call the same functions in `packages/channel-kit`:

```ts
type Intent =
  | { kind: "drop.lookup"; target: string }
  | { kind: "wallet.list" }
  | { kind: "wallet.create"; count: number; label?: string }
  | { kind: "wallet.import.link" }
  | { kind: "wallet.export.link"; walletId: string }
  | { kind: "eligibility.check"; target: string; walletIds: string[] }
  | { kind: "mint.quote"; target: string; walletId: string; quantity: number; protection?: Protection }
  | { kind: "mint.execute"; quoteId: string }
  | { kind: "job.create"; target: string; mode: "at" | "open"; runAt?: string; walletIds: string[]; quantity: number; protection?: Protection }
  | { kind: "job.list" }
  | { kind: "job.cancel"; jobId: string }
  | { kind: "job.detail"; jobId: string };
```

Renderers are surface-specific; business logic is shared.

---

## 9. Outbound webhooks (v1.1)

For API users:

| Event | Payload |
| --- | --- |
| `mint.succeeded` | `{ mintId, jobId, chain, contract, wallet, quantity, txHash, block }` |
| `mint.failed` | `{ jobId, wallet, code, message, retryable }` |
| `job.terminal` | `{ jobId, status, summary }` |
| `drop.stage_open` | `{ dropId, stageId, startTime }` |

- HMAC-SHA256 signature in `X-Mintiny-Signature`.
- Retries: 5 attempts, exponential backoff; delivered events are idempotent by `eventId`.

---

## 10. Versioning, compatibility, and migrations

- URL versioning (`/v1`); additive changes are non-breaking.
- Deprecations announced 60 days ahead via changelog and `Sunset` header.
- Bot command changes keep old aliases for at least one release.
- MongoDB changes are **forward-only** through `migrate-mongo`:
  1. Add indexes and new optional fields.
  2. Dual-write where needed.
  3. Backfill in chunks.
  4. Switch reads.
  5. Remove old fields in a later release.
- Never rely on Mongoose `strict: false` for user input; validate with zod and keep schema validation on.
- API responses never expose `encryptedKey`, `raw`, `refreshHash`, `keyHash`, or internal error stacks.

---

## 11. External and cloud KMS

Local vault wallets use `generated`/`imported` custody and are signed server-side.
External wallet signing sends the exact prepared transaction from the browser, broadcasts
it through the connected wallet, and reports the transaction hash to
`POST /mints/external-broadcast`. The API resolves the transaction on the expected chain
and verifies sender, target, value, and calldata against the consumed quote before it
records an execution. Cloud vault encryption uses AWS or GCP through `KMS_PROVIDER` and
`KMS_KEY_ID` for both generated and imported keys; local mode binds AES-GCM ciphertext to
`wallet:<walletId>|user:<userId>|v<keyVersion>` and never persists plaintext. GCP KMS has
no native associated-data parameter, so the envelope embeds the AAD inside the encrypted
plaintext and rejects a mismatch after decryption. OpenSea session envelopes use the same
provider abstraction. `MINT_FEE_CEILING_WEI` caps the estimated wei-per-gas at quote and
execution time.
