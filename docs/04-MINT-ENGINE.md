# 04 — Mint Engine

> The core of Mintiny: one canonical pipeline that turns any supported target into a simulated, protected, signed transaction — and a scheduler that makes it happen at the right moment.

This document is the implementation contract for `packages/core`, `packages/adapters`, and `packages/chains`.

---

## 1. Domain model

```ts
// packages/core/src/domain.ts
export type ChainKey = string; // registry-backed, e.g. "ethereum" | "base"

export interface Target {
  input: string;                 // raw user input
  source: "url" | "contract" | "slug";
  platformHint?: Platform;
  chain?: ChainKey;              // if known from URL/tail
  contract?: `0x${string}`;
  slug?: string;
  tokenId?: string;
  quantity: number;              // default 1
}

export interface Collection {
  chain: ChainKey;
  contract: `0x${string}`;
  slug?: string;
  platform: Platform;
  name: string;
  description?: string;
  image?: string;
  banner?: string;
  verified: boolean;
  maxSupply?: bigint;
  totalSupply?: bigint;
  socials: { website?: string; twitter?: string; discord?: string; telegram?: string };
  deployer?: `0x${string}`;
  capability: "verified" | "best-effort" | "experimental";
  fetchedAt: string;
}

export type StageType =
  | "public" | "allowlist" | "signed" | "gtd" | "token-gated" | "unknown";

export interface Stage {
  id: string;
  index: number;
  type: StageType;
  label: string;
  startTime?: number;            // unix seconds; undefined = not announced
  endTime?: number;
  priceWei: bigint;
  currency: { symbol: string; address?: `0x${string}`; decimals: number };
  maxPerWallet?: number;
  supply?: bigint;
  allowlistMemberCount?: number;
  status: "upcoming" | "open" | "closed" | "unknown";
  raw?: unknown;                 // adapter payload for debugging
}

export interface Drop {
  id: string;
  collection: Collection;
  platform: Platform;
  platformRef?: string;
  stages: Stage[];
  openStage?: Stage;
  nextStage?: Stage;
  fetchedAt: string;
}

export interface Eligibility {
  wallet: `0x${string}`;
  stageId: string;
  result: "eligible" | "ineligible" | "unknown";
  priceWei?: bigint;
  maxMintable?: number;
  reason?: string;
  confidence: "on-chain" | "authenticated" | "inferred";
  checkedAt: string;
}

export interface Quote {
  id: string;
  target: Target;
  dropId: string;
  stageId: string;
  wallet: `0x${string}`;
  quantity: number;
  unitPriceWei: bigint;
  totalPriceWei: bigint;
  estimatedGasUnits: bigint;
  estimatedGasWei: bigint;
  estimatedTotalWei: bigint;
  currency: Stage["currency"];
  protection: PriceProtection;
  simulation: { ok: boolean; reason?: string };
  prepared: PreparedMint;
  expiresAt: string;
}

export interface PreparedMint {
  chainId: number;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  gasLimit?: bigint;
  approval?: { token: `0x${string}`; spender: `0x${string}`; amount: bigint };
  description: string;           // "seadrop v2 mintPublic × 2"
}

export interface MintResult {
  wallet: `0x${string}`;
  status: "success" | "reverted" | "error";
  hash?: `0x${string}`;
  block?: number;
  gasUsed?: bigint;
  explorer?: string;
  error?: { code: ErrorCode; message: string; retryable: boolean };
}
```

---

## 2. Input parsing and resolution

### 2.1 Parse (`packages/core/src/parse.ts`)

Supported inputs:

| Input | Example | Result |
| --- | --- | --- |
| OpenSea collection URL | `https://opensea.io/collection/toadlings` | slug → resolve contract |
| OpenSea asset URL | `https://opensea.io/assets/base/0xABC…/5` | chain, contract, tokenId |
| Scatter URL | `https://scatter.art/c/<slug>` | scatter slug |
| Zora collect URL | `https://zora.co/collect/base:0xABC…/1` | chain, contract, tokenId |
| Manifold claim | `https://manifold.xyz/c/<id>` | claim id (requires contract) |
| Raw contract | `0xABC… on base 2` | chain, contract, quantity |
| Quantity syntax | trailing `N` or `xN` | quantity |
| Chain aliases | `eth`, `mainnet`, `arb`, `op`, `bnb`, `avax` | canonical key |

Rules:
- Chain and quantity after a contract are order-independent; `on` is filler.
- In an asset URL, a trailing `/N` is a **tokenId**, never quantity.
- Defaults: quantity `1`, chain `ethereum` (or the collection's chain once resolved).
- A bare link with no recognizable scheme returns `TargetParseError` with examples.

### 2.2 Resolve

```
resolve(target):
  1. URL/slug → contract + chain (platform API, then HTML fallback, then error)
  2. Build candidate adapters in priority order
  3. Ask each adapter supports(collection) using cheap signals
  4. First supporting adapter → fetchDrop()
  5. If none → GenericAdapter.fetchDrop() (contract ABI probes)
  6. Normalize into Collection + Drop + Stage[]
  7. Cache with TTL and capability label
```

Adapter priority (most specific first):

1. `OpenSeaDropsAdapter` — OpenSea OS2 GraphQL (slug required)
2. `SeadropAdapter` — SeaDrop v1/v2 contract calls
3. `ScatterAdapter` — Scatter public API
4. `ManifoldAdapter` — claim contract
5. `ZoraAdapter` — Zora 1155 collect
6. `GenericAdapter` — ERC-721/1155 `mint`/`publicMint`/`claim` probes

**Implementation status (2026-12-08):** resolution and stage normalization are implemented for all six adapters. `buildMint` is implemented for SeaDrop (public and allowlist), generic contracts, OpenSea on-chain delegation, Scatter server payloads with `erc20s[]`/`approval` parsing plus generic fallback, Manifold claims, and Zora fixed-price 1155 collects. The quote API derives a server-side `PlatformSession` for SeaDrop/OpenSea allowlist stages (latest `AllowListUpdated` → IPFS/HTTPS tree, cached five minutes) and executes the optional ERC-20 approval: quote-time simulates the exact `approve` when the allowance is short, and execution sends and confirms the approval before re-simulating and broadcasting the mint. External wallets must approve the token before submitting. OpenSea authenticated/SIWE server-built mints, Scatter authenticated sessions, and live platform fixtures remain outstanding.

---

## 3. Adapter interface

```ts
// packages/adapters/src/types.ts
export interface MintAdapter {
  readonly platform: Platform;
  readonly capability: "verified" | "best-effort" | "experimental";

  /** Cheap detection. Must not throw for non-matches. */
  supports(collection: Collection, ctx: ChainContext): Promise<boolean>;

  /** Metadata + stages. */
  fetchDrop(collection: Collection, ctx: ChainContext): Promise<Drop>;

  /** Per-wallet, per-stage eligibility. */
  checkEligibility(args: {
    drop: Drop;
    stage: Stage;
    wallet: `0x${string}`;
    ctx: ChainContext;
  }): Promise<Eligibility>;

  /** Build a ready-to-simulate transaction. */
  buildMint(args: {
    drop: Drop;
    stage: Stage;
    wallet: `0x${string}`;
    quantity: number;
    ctx: ChainContext;
    session?: PlatformSession;
  }): Promise<PreparedMint>;

  /** Optional: human-readable decoding of revert data. */
  explainError?(error: unknown): { code: ErrorCode; message: string; retryable: boolean };
}
```

`ChainContext` provides viem public client, chain config, RPC health, gas oracle, and platform clients.

---

## 4. Platform adapters

### 4.1 OpenSea Drops (OS2)

**Resolution:** OpenSea GraphQL (mint module / timeline queries) plus REST v2 for collection metadata.

- Stages come from the mint timeline query: label, price, currency, start/end, max per wallet, stage index, stage type (type may be auth-gated; infer from label when absent).
- Minting: OpenSea's preferred flow has the transaction **built server-side** by OpenSea (`relayer` + `requestId`), then signed and sent by us. *(Not implemented yet: the authenticated server-mint resolver remains entitlement/live-API dependent. The current `buildMint` re-resolves the collection on-chain and delegates to the SeaDrop builder, then the generic builder, matching the selected OS2 stage by type, then index, then the first stage. Public on-chain mints therefore work; signed/GTD stages still need the authenticated path.)*
- Eligibility: signed/GTD stages require an authenticated session.

**Session flow (headless SIWE):**

```
POST /siwe/nonce
→ wallet.signMessage(EIP-4361 message)
→ POST /siwe/verify
→ access_token (JWT) + refresh_token
→ session cached per wallet address
```

- Refresh before expiry; full re-login only when refresh fails.
- Pre-warm during the wait phase (T-60s).
- Eligibility is probed via the **authenticated mint-build resolver**, not the display resolver (which may return null for headless sessions).

**Fragility:** persisted-query hashes change when OpenSea deploys. Mitigations:
1. Hashes in config (`OS_HASH_MINT_MODULE`, `OS_HASH_MINT_TIMELINE`, `OS_HASH_DROP_ELIGIBILITY`, `OS_HASH_MINT_QUERY`).
2. Startup + hourly health check with a known public drop.
3. On failure, mark the adapter degraded, alert, and fall back to on-chain/Seadrop where possible.
4. Never fail silently: the drop card shows `OpenSea adapter degraded — using on-chain data`.

**Build order:** prefer authenticated when a session exists, then public; reverse when no session. If authenticated fails with a non-auth error, fall back once to public. A 429 aborts immediately with backoff.

### 4.2 Seadrop v1/v2

**Detection:** probe the SeaDrop contract for version/`getPublicDrop` behavior; map NFT → SeaDrop via `getSeaDrop`/`getPublicDrop` or known deployment.

**Reads:**

| Call | Purpose |
| --- | --- |
| `getPublicDrop(nft)` | start/end, price, max per wallet, fee recipient |
| `getAllowListMerkleRoot(nft)` | merkle root (zero = none) |
| `getMintMechanisms(nft)` | signers / token-gated mechanisms |
| `tokenStatus(nft)` | max supply, total supply |
| `AllowListUpdated` logs (topic0) | latest allowlist URI |

**Mint paths:**
- Root = `0x0` → `mintPublic(nft, feeRecipient, minter, quantity, feeRecipient, feeBps)`.
- Root set + wallet in tree → `mintAllowList(nft, feeRecipient, minter, quantity, feeRecipient, feeBps, mintParams, proof)`.
- Root set + wallet not in tree → fall back to `mintPublic`, **but only if a public stage exists and is open**; otherwise report not eligible (do not silently burn gas).
- Signed / token-gated mechanisms the bot cannot resolve → mark `unverified` and explain.

**Allowlist resolution:**
1. Read root.
2. Find latest `AllowListUpdated` event; get `allowListURI` (IPFS or HTTPS).
3. Fetch JSON tree (gateway fallback list, size limit 20 MB, schema validation).
4. Look up wallet → `{ proof, mintParams }`.
5. Cache tree by root hash; invalidate when root changes.

**Active-window check:** read `getPublicDrop` and compare `startTime`/`endTime` to the next block timestamp, not wall clock alone.

### 4.3 Scatter.art

- Resolve collection by slug via public API (no key required).
- Eligibility: `eligible-invite-lists` for the wallet; pick the best list (cheapest native, else paid token; prefer free).
- Build: the API returns a transaction payload, often nested, with `{ to, data, value, erc20s[] }` plus proof/signature. The builder walks the payload, accepts `erc20s[]` and a single `approval` object, normalizes token/spender/amount, and rejects malformed calldata or values. Multiple distinct approvals are rejected rather than silently dropping one.
- If no transaction payload is present, the builder falls back to the generic contract probe.
- ERC-20 payments: the prepared mint carries `approval { token, spender, amount }`. The quote/execute pipeline now handles it: quote-time simulates the exact `approve` when the allowance is insufficient, execution sends and confirms that approval before re-simulating the mint, and an external submission is rejected until the wallet's allowance covers the quote. **Outstanding:** the API still does not pass an authenticated Scatter session payload, so session-gated Scatter mints cannot execute end-to-end yet.
- Display the selected list name and price; warn when the best list is paid vs free.

### 4.4 Manifold

- Claims require the claim contract address. If a user pastes a `manifold.xyz/c/<id>` URL, resolve the claim contract when possible; otherwise ask for the contract.
- Detect `claim`/`mint` signatures and price. `buildMint` reuses a persisted probe (`stage.raw`/`drop.raw`) when it still contains a signature, otherwise re-probes the contract.
- The claim ID is read from `drop.platformRef` (falling back to `collection.raw.claimId`) for the receipt description.
- Eligibility is usually public; token-gated claims are marked unverified.

### 4.5 Zora

- 1155 `collect` style mints with fixed price and quantity.
- Resolve chain/contract/tokenId from the URL; the builder also accepts the token ID from `stage.raw`, `drop.raw`, or `drop.platformRef`.
- Build: re-reads the fixed-price strategy `sale(tokenContract, tokenId)` and the collection `mintFee()`, enforces the on-chain sale window (`saleEnd == 0` is treated as ended), and sends `(pricePerToken + mintFee) × quantity` as value. Calldata is `mint(strategy, tokenId, quantity, [], abi.encode(wallet))`. Quote-time `priceWei` also includes the protocol fee so auto price protection compares against the total cost.
- The fixed-price strategy address is `0x04E2516A2c207E84a1839755675dfd8eF6302F0a`; live fixture validation remains outstanding.

### 4.6 Generic ERC-721/1155

Probe candidate signatures in order (first match wins):

```
mintPublic(uint256)
publicMint(uint256)
mint(uint256)
claim(uint256)
mint(address,uint256)
claim(address,uint256)
mint(address,uint256,uint256,bytes)
mint()
```

Detection rule: `eth_call` succeeds → match; reverts with non-empty data → the function exists but needs payment/proof, still a match; reverts with empty data or "function not found" → try next.

Price detection order:
1. `mintPrice()`, `price()`, `cost()`, `PRICE()` (uint256)
2. Seadrop public drop price
3. Required `value` inferred from a successful `eth_call` with value (binary search only when safe)
4. Default `0` with a warning

Capability label: `experimental` unless the function + price are confidently detected.

---

## 5. Eligibility engine

```
for each wallet:
  ├─ adapter.checkEligibility(stage)
  │    ├─ merkle: root + tree + proof
  │    ├─ opensea signed/GTD: SIWE session + authenticated resolver
  │    ├─ scatter: eligible lists
  │    ├─ token-gated: cannot verify → unknown + reason
  │    └─ public: eligible if wallet has balance and stage is open/upcoming
  └─ annotate: price, maxMintable, confidence, reason
```

Rules:
- Eligibility is **per stage**, not per drop.
- An `unknown` result never blocks a mint by itself; the UI shows a warning and requires confirmation.
- Never silently mint a different stage than the one the user selected. If the selected stage is closed and a fallback exists, ask.
- Cache 60 s; invalidate on stage transition or root change.
- Rate-limit platform calls per wallet and per drop; dedupe concurrent checks for the same key.

---

## 6. Mint pipeline

Every mint — immediate, scheduled, or watch — runs the same pipeline:

```
1. LOAD        target, drop, stage, wallets, protection
2. PREFLIGHT   chain ID match, balance ≥ value + gas, stage window, quantity limits
3. SESSION     platform session (SIWE/OpenSea) if the stage needs it; pre-warmed when possible
4. BUILD       adapter.buildMint → PreparedMint { to, data, value, approval? }
5. PRICE CHECK baseline/cap vs actual; abort on breach
6. SIMULATE    eth_call at latest block (optional pending in power mode)
7. GAS         estimateGas × buffer; EIP-1559 or legacy; hard cap
8. SIGN        decrypt vault wallet inside the job window; sign locally
9. SEND        broadcast via primary RPC; optional secondary race (later)
10. CONFIRM    wait for receipt (timeout per chain); classify status
11. RECORD     persist mint + events; emit receipt; notify
```

### 6.1 Preflight

| Check | Failure behaviour |
| --- | --- |
| Chain mismatch (drop vs provider) | Reject before building |
| Native balance < mint value + estimated gas | Reject the quote with `INSUFFICIENT_FUNDS` and the wallet's balance versus what it needs, so the user tops up before scheduling. A failed balance read never blocks the quote; signature/broadcast failures are classified instead |
| ERC-20 balance/allowance insufficient | Quote simulates the exact `approve` and marks `approvalRequired`; execute sends/confirms the approval first. External wallets must approve before submitting |
| Stage not open and mode = now | Suggest schedule/watch |
| Quantity > max per wallet | Clamp with user confirmation |
| Supply exhausted | Reject |
| Wallet locked by another job | Queue or reject (configurable) |

#### 6.1.1 Scheduling-time funding check

Creating a scheduled (`at`/`open`) job also runs a best-effort funding
assessment, so a wallet that cannot pay is surfaced before the mint window
rather than at fire time.

- `POST /v1/jobs/funding` is a read-only preview used by the schedule panel; it
  persists nothing. `POST /v1/jobs` stores the same assessment on the job as
  `job.funding` and appends a `job.funding` event when a wallet is short.
- The payment leg is always derived from the stage price × quantity. Gas is
  added only when a live quote can be built for the stage (via the same
  `prepareMint` path the real quote uses). A stage that has not opened, an
  allowlist-ineligible wallet, or an RPC refusal degrades to price-only with
  `gasKnown: false`; gas is estimated again at prewarm.
- Per-wallet status is `ok`, `short`, or `unknown`. A failed balance read is
  `unknown`, never `short`, so an RPC hiccup cannot look like an empty wallet.
  Unknown never blocks job creation. A zero balance is `short` even when gas is
  unknown, because it can never pay for gas.
- By default a shortfall warns and the job is still created. The optional
  `requireFunded: true` flag rejects creation with `INSUFFICIENT_FUNDS` and
  includes the assessment in the error details.
- Prewarm re-checks funding. Quote failures coded `INSUFFICIENT_FUNDS` mark the
  `job.prewarmed` event as `warn`, add `fundingShortfall` to its data, and
  publish a `job.funding` notification so the user can top up before the fire
  phase.
- Both the cost estimate and the balance reads are bounded (4s) so a slow RPC
  cannot stall job creation.

### 6.2 Simulation

- Always at the latest block in standard mode.
- Power mode may simulate pending; labelled experimental.
- A revert with decodable custom error is mapped to a user message.
- Simulation doubles as the **open detector**: closed-style reverts loop, success fires.
- Simulation is **not** a guarantee (state can change in the same block); this is stated in the UI.

### 6.3 Gas

```ts
function gasPreset(name: "calm" | "standard" | "fast" | "aggressive") {
  const buffers = { calm: 1.0, standard: 1.2, fast: 1.5, aggressive: 2.0 };
  // gasLimit = estimate × 1.2 (always), fee = base fee × buffer + priority
}
```

- EIP-1559: `maxPriorityFeePerGas` = provider suggestion × 1.1, `maxFeePerGas` = `baseFee × 2 + priority` (capped by the job's max fee).
- Legacy chains: `gasPrice` with buffer.
- `estimateGas` failure is a hard stop (likely revert).
- Per-job `max_fee_per_gas` ceiling; per-user default.
- Arc uses USDC as its native gas token with 18 decimals (not 6) and enforces a 20 gwei `maxFeePerGas` floor; always use chain config, never assume ETH.
- Show both estimated and max cost before confirmation.

### 6.3.1 Execution failures

An execution that throws before broadcast is named by `classifyBroadcastError` in
`@mintiny/chains`, which walks viem's wrapped `cause` chain:

| Cause | Code | Retryable |
| --- | --- | --- |
| Insufficient native currency for value + gas | `INSUFFICIENT_FUNDS` | no |
| Send-time revert (reuses the simulation messages) | `SIMULATION_REVERTED` | no |
| Stale/pending nonce | `NONCE_CONFLICT` | yes |
| Fees moved (base fee or underpriced replacement) | `CONFLICT` | yes |
| Timeout / HTTP / socket failure | `RPC_TIMEOUT` | yes |
| Anything else | `CONFLICT`, message keeps the collapsed cause | no |
| Wallet key cannot be decrypted | `INTERNAL_ERROR` | yes |

The code and message are stored on `MintExecution` and become the job's
`errorCode`/`errorMessage`, and the underlying reason is logged with the
execution id, quote id, chain, and wallet address. A mint is never reported as a
bare "create a new quote" when the real cause is knowable.

### 6.4 Price protection

Modes:
- `auto` — lock the price detected when the job is created.
- `max-unit` — user cap per NFT.
- `max-total` — cap across quantity.
- `free` — only 0 price.
- `off` — explicit, labelled risk.

Checks occur:
1. At job creation (baseline capture).
2. At T-30s (stage refresh).
3. After calldata build (actual `value`).
4. Immediately before simulation/send.
5. During watch-mode refresh loops.

On breach: abort with `PRICE_PROTECTION`, no transaction, notify the user with the old and new price.

### 6.5 Signing

- Vault wallets: decrypt only inside the mint worker; hold plaintext in memory for the shortest possible window; zeroize after signing.
- External wallets: API returns `PreparedMint`; the web client signs via wagmi; server never sees the key.
- Nonce: per-wallet lock; `pending` nonce = latest confirmed + locally pending count; reconcile on restart.
- Replacement: if a tx is stuck beyond N blocks, offer an explicit "speed up / cancel" (same nonce, higher fee) — v1.1.

---

## 7. Scheduler

### 7.1 Job state machine

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> scheduled: validated + delayed
    scheduled --> warming: T-60s
    warming --> waiting: sessions ready
    waiting --> hot: T-2s
    hot --> firing: trigger
    firing --> confirming: tx sent
    confirming --> succeeded: all wallets success
    confirming --> partial: some success
    confirming --> failed: all failed
    queued --> cancelled
    scheduled --> cancelled
    waiting --> cancelled
    warming --> cancelled
    hot --> failed: fatal pre-send
    firing --> failed: fatal
    scheduled --> expired: horizon/missed
    queued --> expired: host offline / horizon
    waiting --> expired: stage ended
```

`partial` and `failed` are terminal; retry creates a **new job** linked via `retry_of`.

> A best-effort host can be asleep when a job is due. The job remains persisted, but if the worker cannot start before the horizon, the sweeper marks it `expired` with `HOST_OFFLINE` and notifies the user. It is never reported as a successful mint. See [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md#8-instabox-lifecycle-the-scheduling-caveat).

### 7.2 "At time" timing

| Offset | Action |
| --- | --- |
| Creation | Preflight, persist job, enqueue delayed |
| T-60s | `warming`: refresh stage, pre-warm SIWE, re-check price/balance |
| T-10s | `waiting`: final price lock, resolve nonce, warm RPC |
| T-2s | `hot`: tight loop until fire time |
| T-0 | `firing`: build → simulate → send |
| +timeout | `confirming`: wait for receipts |

### 7.3 "Watch" timing

```
if known start:
  coarse wait (refresh stage every 15–30 s)
  T-60s prewarm
  T-2s hot spin
poll simulation every 300–500 ms (jittered)
  closed-style revert → continue
  success → probe wallet → fan out
  fatal → stop
deadline = open + watchWindow (default 10 min, max 60)
```

### 7.4 Durable scheduling

**Implemented (2026-12-13):**
- `apps/api/src/jobs/job-store.ts` persists jobs and appends a `JobEvent` for every transition, incrementing `eventSeq` atomically so event order is stable.
- `JobsQueue` adds BullMQ delayed jobs keyed by job id. An `at` job gets three entries: `job.prewarm` at T-60s, `job.hot` at T-2s, and `job.schedule` at the stage start. The API-side `JobsDispatcher` consumes them and reuses `MintsService` for quotes and execution, because mint execution still lives in the API.
- BullMQ reserves `:` in custom job ids, so all three delayed entries are keyed through the shared `schedulerJobKeys` helper as `job-<id>`, `job-<id>-prewarm`, and `job-<id>-hot`. A colon-separated fire id is rejected at enqueue time; that bug left jobs in `hot` until the sweeper expired them with `HOST_OFFLINE`.
- `job.prewarm` builds a quote per wallet, stores the quote ids and expiry on the job, and emits a `job.prewarmed` event. Prewarm failures are recorded but never fail the job.
- `job.hot` moves the job to `hot`, refreshes quotes that would expire before the stage start (falling back to the prewarmed quote when a refresh fails), and emits `job.hot`.
- `job.schedule` fires at the stage start, reusing valid prewarmed quotes and rebuilding only expired ones before broadcasting.
- `open` (`watch`) jobs use the same prewarm/hot/fire entries when the stage has a known future start; otherwise they fire immediately. The dispatcher enters a watch loop that probes the first wallet, polls roughly every 500 ms with jitter, keeps polling on `STAGE_NOT_OPEN` and closed-style `SIMULATION_REVERTED` errors, backs off on transient errors (`RATE_LIMITED`, `RPC_TIMEOUT`), stops on fatal errors, refreshes the leader lease, and fails with `DEADLINE_EXCEEDED` at `runAt + watchWindowSec`. Once the probe quote succeeds it transitions to `firing` and fans out the remaining wallets. `watchWindowSec` defaults to `WATCH_WINDOW_SEC` (600 s) and is validated to 60–3600 s; a watch loop occupies one dispatcher concurrency slot for the length of the window, so size `MINT_CONCURRENCY` accordingly.
- `apps/worker/src/scheduler/sweeper.ts` restores the prewarm/hot/fire entries for due jobs, skips live claims, includes `warming`/`waiting`/`hot` in recovery, and expires jobs whose `runAt` passed more than 5 minutes ago with `HOST_OFFLINE` and a `job.expired` event. Watch jobs are only expired after their full window plus the offline grace.
- A dispatcher atomically claims a pre-send job (`claimedBy` + `claimExpiresAt`, 15-minute lease) before transitioning it. Duplicate delayed entries, sweeper re-enqueues, and concurrent dispatchers cannot double-fire; a losing dispatcher skips instead of failing the job, and the sweeper ignores live claims.
- `POST /v1/jobs`, `GET /v1/jobs`, `GET /v1/jobs/:id`, `POST /v1/jobs/:id/cancel`, and `POST /v1/jobs/:id/retry`. Scheduled jobs require vault-custodied wallets.
- `NotificationsService` publishes `job.updated` frames through `EventsGateway.emitToUser` for every transition and persists an in-app `Notification` (`channel: 'in-app'`, `template: 'job.<status>'`, `status: 'sent'`) for `scheduled`, `succeeded`, `partial`, `failed`, `cancelled`, and `expired`. The worker sweeper writes the `job.expired` notification directly because it has no WebSocket.
- `GET /v1/notifications`, `GET /v1/notifications/unread-count`, `POST /v1/notifications/:id/read`, and `POST /v1/notifications/read-all` expose per-user read state. The `Notification` model records `readAt`.
- `apps/web/src/app/app/jobs` and `/app/jobs/[id]` render the job list, detail, timeline, cancel/retry, and live updates from the authenticated `/ws` socket with a polling fallback; `/app/notifications` reads and marks notifications.
- Reconnecting clients send a `{ type: 'resume', jobId, lastEventId }` frame. The gateway verifies job ownership and replays persisted `JobEvent` rows with `seq > lastEventId` as a `job.events` frame (capped at 200), so a dropped socket does not lose timeline steps. The web hook reconnects with exponential backoff and skips reconnect on `1008`.

**Still planned:**
- Non-in-app notification channels (email/bot). Because the worker cannot emit WebSocket frames, worker-side expiry reaches the UI through polling rather than a live push.

The sweeper query uses the existing `(status, runAt)` index. A job is acknowledged to the user only after the DB commit. Clock: trust server time; warn if NTP drift > 500 ms; hot path recomputes remaining time each loop.

### 7.5 Multi-wallet orchestration

- Probe wallet first (lowest index or user-selected primary); on success, fan out the rest.
- Concurrency default 5, configurable per plan; stagger 250 ms to avoid RPC bursts.
- Independent nonce + simulation per wallet; partial success is normal.
- One wallet's fatal error does not cancel others; aggregate into `partial`.
- Per-wallet attempt documents with error codes.

---

## 8. Error taxonomy

| Code | Example | Retryable | Action |
| --- | --- | --- | --- |
| `PARSE_ERROR` | Unrecognized input | No | Show examples |
| `RESOLVE_FAILED` | Slug not deployed | No | Suggest contract |
| `UNSUPPORTED_PLATFORM` | Unknown launchpad | No | Paste contract / request support |
| `STAGE_NOT_OPEN` | "not active yet" | Watch only | Offer schedule/watch |
| `STAGE_ENDED` | "stage closed" | No | Show ended |
| `NOT_ELIGIBLE` | Not in merkle / OpenSea | No | Explain + next stage |
| `INSUFFICIENT_FUNDS` | Balance < value + gas | No | Top-up guidance |
| `SIMULATION_REVERT` | Custom error | Maybe | Decode + show reason |
| `PRICE_PROTECTION` | Price raised | No | Show old/new price |
| `GAS_ESTIMATE_FAILED` | Estimate revert | No | Re-simulate; likely state change |
| `RATE_LIMITED` | 429 | Yes, backoff | Jittered exponential |
| `RPC_TIMEOUT` | Provider timeout | Yes | Failover RPC |
| `NONCE_CONFLICT` | Replacement/underpriced | Yes | Reconcile nonce |
| `TX_REVERTED` | On-chain revert | No | Receipt + reason |
| `SIGNER_UNAVAILABLE` | KMS/vault down | Yes | Pause job, alert |
| `CANCELLED` | User cancelled | No | Stop |
| `HOST_OFFLINE` | Worker was not running when the job was due | No | Mark expired, notify, offer reschedule |
| `DEADLINE_EXCEEDED` | Watch window elapsed | No | Report last error |

Retry policy:
- Transient (RPC/429): exponential backoff 1 s → 2 s → 4 s (cap 30 s) with jitter, bounded attempts.
- Closed-style revert in watch mode: keep polling until deadline.
- Fatal: stop immediately, persist, notify.
- Never retry a transaction whose hash was broadcast; reconcile instead.

---

## 9. Idempotency and nonce management

- `mint_attempts` unique on `(job_id, wallet_id, stage_id)`.
- `mints` unique on `idempotency_key` derived from `(job_id, wallet, stage, attempt)`.
- Redis lock `wallet:{id}:nonce` with TTL 30 s; heartbeat if a send takes longer.
- Nonce source: `pending` count from the RPC, reconciled with local DB on boot.
- If a send times out, mark `unknown`, then check the tx hash / nonce on-chain before retrying.
- Job-level lock prevents two workers from firing the same job.

---

## 10. Supported chains

Config-driven registry (`packages/chains/src/registry.ts`):

| Chain | Key | ID | Native | Notes |
| --- | --- | --- | --- | --- |
| Ethereum | `ethereum` | 1 | ETH | Primary |
| Base | `base` | 8453 | ETH | Primary |
| Polygon | `polygon` | 137 | POL | |
| Arbitrum | `arbitrum` | 42161 | ETH | |
| Optimism | `optimism` | 10 | ETH | |
| Zora | `zora` | 7777777 | ETH | |
| BNB Chain | `bsc` | 56 | BNB | |
| Avalanche | `avalanche` | 43114 | AVAX | |
| Berachain | `bera` | 80094 | BERA | |
| Ink | `ink` | 57073 | ETH | |
| Robinhood Chain | `robinhood` | 4663 | ETH | OpenSea-supported L2; added 2026-12-08 |
| Arc | `arc` | 5042 | USDC (18 decimals) | Circle L1; native USDC gas; added 2026-12-16 |

Each entry: `id`, `name`, `rpcUrls[]`, `explorer`, `nativeCurrency {symbol, decimals}`, `blockTimeMs`, `supportsEip1559`, `confirmations`.

Arc is registered as `arc` (chain ID 5042) with 18-decimal USDC as its native gas token. `RPC_ARC` overrides its default RPC (`https://rpc.mainnet.arc.io`).

RPC strategy:
- Primary + fallback per chain; health-scored.
- Timeout 15 s default, 5 s for quote/simulation.
- Rate-limit awareness; per-chain concurrency caps.
- Optional user-provided RPC in v1.1.

---

## 11. Testing strategy

| Layer | Tool | Coverage |
| --- | --- | --- |
| Unit | Vitest | Parsing, normalization, price protection, time parsing, error mapping, state machine |
| Adapter contract | Vitest + fixtures | Each adapter against recorded payloads; snapshot stages |
| On-chain integration | Anvil fork | Seadrop v1/v2, generic ERC-721, approvals; simulate + send |
| API | Supertest | Authz, idempotency, validation, rate limits |
| Bot | Unit + contract tests | Intent parsing, renderers, interaction ack, secure-input refusal |
| E2E | Playwright | Onboarding → resolve → quote → mint (fork/testnet) |
| Load | k6 | 500 concurrent jobs, 50-wallet bulk checks |
| Security | Manual + scanners | Key handling, webhook verification, SSRF, injection |

**Fork fixtures to build:**
- Seadrop public drop.
- Seadrop merkle allowlist (with a generated tree).
- Generic `mint(uint256)` payable.
- ERC-20-priced mint (approval path).
- A reverting mint for error mapping.

**Determinism:** inject clock, RNG, and sleep into the scheduler; the reference bot's `rateLimitDelayMs(attempt, retryAfterMs, random)` pattern is a good template.

---

## 12. Performance budget (hot path)

| Step | Budget |
| --- | --- |
| Load pre-warmed session + stage | ≤ 50 ms (in memory) |
| Build calldata | ≤ 20 ms |
| Price check | ≤ 5 ms |
| Simulation (`eth_call`) | ≤ 150 ms p50, ≤ 500 ms p95 |
| Gas estimate | ≤ 150 ms |
| Sign | ≤ 20 ms |
| Broadcast | ≤ 300 ms p50, ≤ 800 ms p95 |
| **Total** | **≤ 1.2 s p50, ≤ 2 s p95** |

Optimizations: pre-build calldata when the stage is known, cache chain ID/gas parameters, keep persistent RPC connections, avoid DB round-trips in the hot loop (load job state before T-2s).
