# 09 — Implementation Plan

> Bootstrap commands, concrete work breakdown, environment variables, test strategy, and the first ten pull requests.

Read after `03-ARCHITECTURE.md`, `04-MINT-ENGINE.md`, `05-WALLETS-AND-SECURITY.md`, and `10-HOSTING-AND-URLS.md`.

> **Status (2026-12-13):** ✅ Phase 0 (foundations) and Phase 1 (resolution & drop detail) are complete. ◐ Phases 2–4 are partial. Implemented: SIWE auth, cloud MongoDB/Redis, the 12-chain registry (including Robinhood Chain, added 2026-12-08, and Arc, added 2026-12-16), parsing, OpenSea/SeaDrop/Scatter/Manifold/Zora/generic resolution, OS2 timelines, caching, adapter health, drop page/countdown/share, SeaDrop/Scatter/OpenSea-SIWE eligibility with bulk checks, SeaDrop + generic quotes/execution (simulation, gas/fee ceiling, price protection, vault and external-browser signing, receipts), `buildMint` for OpenSea on-chain delegation, Scatter, Manifold, and Zora, quote-time ERC-20 approval simulation + exact-amount approve-then-mint execution (external wallets approve before submitting), server-derived SeaDrop/OpenSea allowlist `PlatformSession`, vault generate/import, local/AWS/GCP KMS, fresh-SIWE key export with one-time no-store links, versioned key rotation, and the Instabox deploy pipeline. **Phase 4 so far:** persisted jobs with atomic `eventSeq` event appends and validated transitions, `POST/GET /v1/jobs` plus cancel/retry, BullMQ `job.schedule` delayed enqueue, an atomic job claim/leader lock, an API-side dispatcher that reuses the mint engine, at-mode T-60s prewarm and T-2s hot phases, open-mode (`watch`) polling with probe-then-fan-out and a watch-window deadline, a worker `SchedulerSweeper` that restores the phases and expires host-offline jobs with `HOST_OFFLINE`, live `job.updated` WebSocket frames with `Last-Event-ID` resume, in-app notifications with per-user read state, and the jobs/notifications web UI. **Outstanding:** non-in-app notification channels, the authenticated OpenSea server-built mint, authenticated Scatter sessions, Discord/Telegram commands (Phases 5-6), rate limits, and mainnet smoke tests. OpenSea signed/GTD UI parity is blocked on an entitled account. See [`08-ROADMAP.md`](08-ROADMAP.md#0-status-at-a-glance) and [`11-CI-CD.md`](11-CI-CD.md).
>
> Legend: ✅ done · ◐ partial / scaffolded · ⬜ not started.

---

## 1. Prerequisites

| Tool | Version | Purpose |
| --- | --- | --- |
| Node.js | 22 LTS | All apps |
| pnpm | 9+ | Workspaces |
| Docker Desktop | Latest | Redis, Anvil, local services |
| Foundry (`anvil`, `forge`) | Latest | Fork tests |
| MongoDB | 7 (managed cloud instance; supply `MONGODB_URI`) | Database |
| Redis | 7 (via Docker) | Queues/cache |
| Instabox CLI | Latest | Public host for the current phase |
| Discord application | — | Bot token + gateway |
| Telegram bot | — | Token from @BotFather |
| OpenSea API key | Optional | Higher rate limits |

MongoDB is not run locally. Use a managed cloud instance such as Atlas and supply its connection string as `MONGODB_URI`; Atlas provides the replica set that transactions require. MongoDB is never exposed publicly.

---

## 2. Bootstrap

```bash
# 1. Create the workspace from repo root
mkdir mintiny && cd mintiny
git init
pnpm init

# 2. Workspace files
#    pnpm-workspace.yaml, turbo.json, .npmrc, .nvmrc, tsconfig.base.json

# 3. Apps and packages
pnpm create next-app@latest apps/web --ts --tailwind --eslint --app --src-dir --import-alias "@/*"
pnpm dlx @nestjs/cli new apps/api --package-manager pnpm --skip-git
pnpm dlx create-turbo@latest # or hand-write turbo.json
mkdir -p apps/worker apps/discord apps/telegram packages/{core,adapters,chains,db,vault,events,channel-kit,ui,config}

# 4. Core dependencies
pnpm add -w -D typescript tsx vitest @types/node eslint prettier
pnpm --filter @mintiny/api add @nestjs/config @nestjs/jwt @nestjs/websockets @nestjs/platform-ws zod pino nestjs-pino
pnpm --filter @mintiny/api add @nestjs/mongoose
pnpm --filter @mintiny/db add mongoose
pnpm --filter @mintiny/db add migrate-mongo
pnpm --filter @mintiny/chains add viem
pnpm --filter @mintiny/core add zod viem
pnpm --filter @mintiny/worker add bullmq ioredis
pnpm --filter @mintiny/web add wagmi viem @tanstack/react-query @tanstack/react-query-devtools
pnpm --filter @mintiny/discord add discord.js
pnpm --filter @mintiny/telegram add grammy

# 5. Local infrastructure (Redis + optional Anvil)
docker compose -f infra/docker/docker-compose.yml up -d

# 6. Point MONGODB_URI at your cloud MongoDB, then run indexes and seed
pnpm --filter @mintiny/db migrate up
pnpm --filter @mintiny/db seed

# 7. Run everything
pnpm dev   # turbo: web + api + worker + bots
```

Public deployment is separate; see [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md).

### 2.1 Suggested `package.json` scripts

```json
{
  "scripts": {
    "dev": "turbo run dev --parallel",
    "build": "turbo run build",
    "lint": "turbo run lint",
    "typecheck": "turbo run typecheck",
    "test": "turbo run test",
    "test:e2e": "turbo run test:e2e",
    "db:migrate": "pnpm --filter @mintiny/db migrate up",
    "db:status": "pnpm --filter @mintiny/db migrate status",
    "db:seed": "pnpm --filter @mintiny/db seed",
    "format": "prettier --write ."
  }
}
```

`packages/db/package.json` provides `"migrate": "migrate-mongo"` and `"seed": "tsx src/seed.ts"` so the root aliases above work. `migrate-mongo-config.js` reads the same `MONGODB_URI` and `MONGODB_DB` as the app.

### 2.2 `infra/docker/docker-compose.yml`

```yaml
services:
  redis:
    image: redis:7-alpine
    command: ["redis-server", "--appendonly", "yes"]
    ports: ["6379:6379"]
    volumes: ["redisdata:/data"]

  # Optional fork node; enable with `--profile fork`.
  anvil:
    image: ghcr.io/foundry-rs/foundry:latest
    profiles: ["fork"]
    entrypoint: ["anvil", "--host", "0.0.0.0", "--fork-url", "${FORK_RPC_URL}"]
    ports: ["8545:8545"]

volumes:
  redisdata:
```

Local `.env`:

```bash
# Paste the connection string for your cloud MongoDB (Atlas or similar).
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=mintiny
# Optional: resolvers for mongodb+srv SRV/TXT lookups when system DNS can't answer them.
DNS_SERVERS=1.1.1.1,8.8.8.8
REDIS_URL=redis://localhost:6379
```

Use a dedicated least-privilege MongoDB user, TLS, and an IP access list that includes the API/worker hosts. The database is entirely external to the Compose stack.

`migrate-mongo-config.js` reads `MONGODB_URI` and `MONGODB_DB`; migrations live in `packages/db/migrations` and create indexes, TTLs, and backfills. `syncIndexes()` is development-only.

---

## 3. Package responsibilities

| Package | Contents | Depends on |
| --- | --- | --- |
| `core` | Domain types, parsers, job state machine, quote/orchestration use-cases, error taxonomy, time utils | `chains`, `events` |
| `adapters` | `opensea`, `seadrop`, `scatter`, `manifold`, `zora`, `generic`, shared ABIs | `core`, `chains` |
| `chains` | Registry, viem clients, RPC pool/health, gas oracle, nonce manager, simulation helpers | — |
| `db` | Mongoose models, indexes, `migrate-mongo` migrations, repositories, seed | — |
| `vault` | KMS providers, envelope encryption, import/export tokens, rotation | — |
| `events` | Event schemas (zod), publisher/subscriber, job event mapping | `db` |
| `channel-kit` | Shared intents, formatters, flow state, secure-link helpers | `core` |
| `ui` | Buttons, cards, modal primitives, tokens, icons | — |
| `config` | Env schema, constants, feature flags | — |

**Rule:** no package imports from `apps/*`. `core` must not import `adapters` directly; adapters are injected through a registry interface to keep the core testable.

---

## 4. Work breakdown structure

### 4.1 Foundations

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| F-01 | Monorepo + CI | root configs, `.github/workflows/ci.yml` | CI runs lint/typecheck/test on PR | ✅ Done (migration check moved to staging by design) |
| F-02 | Env schema | `packages/config/src/env.ts` | Boot fails fast on missing/invalid env | ✅ Done |
| F-03 | DB models v1 | `packages/db/src/models`, `packages/db/migrations` | Migration creates indexes/TTLs; seed works | ✅ Done (applied to cloud DB; seed verified) |
| F-04 | Redis + BullMQ wiring | `packages/events`, `apps/worker` | A test job round-trips | ✅ Done (`ping` job round-trip verified) |
| F-05 | API shell | `apps/api` | `/health`, error envelope, request IDs | ✅ Done |
| F-06 | Web shell | `apps/web` | Layout, theme, landing page | ✅ Done (`/` returns 200) |
| F-07 | SIWE auth | `apps/api/src/auth`, `apps/web/src/components/wallet-panel.tsx` | Sign in, `/auth/me`, refresh, logout | ✅ Done (smoke test passed; disconnect clears the wallet and server session; `/auth/me` returns the session address) |
| F-08 | Chain registry | `packages/chains/src/registry.ts` | 12 chains with RPC + health check | ✅ Done (public RPCs may report degraded) |
| F-09 | Observability | Pino, OTel, Sentry | Trace from API request to worker | ◐ Partial (wiring present; end-to-end trace not verified) |
| F-10 | Public origin | `infra/caddy`, `infra/docker/Dockerfile`, `infra/docker/docker-compose.prod.yml`, `infra/scripts/deploy.sh`, `.github/workflows/deploy.yml` | Web, `/api`, `/ws` served over one HTTPS host with secure cookies; `/health` exposes scheduler host mode | ✅ Done (Caddy, Compose, deploy script, and GitHub Actions workflow live; first deploy and manual dispatch both verified) |

### 4.2 Imports + parser

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| P-01 | Input parser | `packages/core/src/parse.ts` | Table-driven tests for every input shape | ✅ Done (`parseTarget`; OpenSea/Scatter/Zora/Manifold/raw contract) |
| P-02 | Quantity/chain tail parsing | `parse.ts` | Order-independent; asset tokenId not quantity | ✅ Done (order-independent tails; asset `/N` stays a tokenId) |
| P-03 | Time parser | `packages/core/src/time.ts` | ISO/unix/relative/HH:MM with timezone tests | ✅ Done (`parseTime` + `parseDuration`; IANA time zones) |
| P-04 | Error taxonomy | `packages/core/src/errors.ts` | Codes + user messages + retryability | ✅ Done |

### 4.3 Resolver

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| R-01 | OpenSea metadata client | `adapters/src/opensea/client.ts` | REST v2 + HTML fallback + cache | ✅ Done (REST v2, HTML/OG fallback, cache, chain aliases, v2 `/drops/{slug}` with `X-API-KEY`) |
| R-02 | Seadrop reads | `adapters/src/seadrop/reads.ts` | Public drop, root, mechanisms, supply | ✅ Done (stats, public drop, root, signers, token gates) |
| R-03 | Adapter interface + registry | `adapters/src/types.ts`, `registry.ts` | Priority order + capability labels | ✅ Done (OpenSea → SeaDrop → generic) |
| R-04 | Normalizer | `adapters/src/normalize.ts` | Platform payload → `Drop` + `Stage[]` | ✅ Done |
| R-05 | Generic probes | `adapters/src/generic/probe.ts` | Detects 8 signatures + price | ✅ Done (8 signatures, price probes, revert-data handling) |
| R-06 | Resolve endpoint + cache | `apps/api/src/collections` | Fast path + async fallback | ✅ Done (`/v1/collections/*`, Redis 300 s/120 s, Mongo upserts, 7 tests) |
| R-07 | Drop page | `apps/web/src/app/app/drop/[ref]` | Renders real data, share card | ✅ Done (stages/metadata, countdown, eligibility, wallet panel, quote/confirm, receipt page, OG/share card; scheduling UI belongs to Phase 4) |

### 4.4 Eligibility

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| E-01 | Merkle resolver | `adapters/src/seadrop/allowlist.ts` | Root → URI → tree → proof; cached | ✅ Implemented (root/event/URI/proof, IPFS/HTTPS fetch, cache; unit coverage; no recorded live fixture yet) |
| E-02 | OpenSea SIWE session | `adapters/src/opensea/session.ts`, `apps/api/src/opensea` | Cache, refresh, prewarm | ◐ Implemented (challenge/verify/PAT/JWT with encrypted Redis, sessions and eligibility cached per account and wallet; entitlement limitation documented) |
| E-03 | Authenticated eligibility | `adapters/src/opensea/eligibility.ts` | Matches OpenSea UI on samples | ◐ Implemented (`GET /drops/{slug}/eligibility` mapped by `stage_uuid`; live 5-drop match blocked by account entitlement) |
| E-04 | Scatter lists | `adapters/src/scatter/eligibility.ts` | Cheapest eligible list | ✅ Implemented (live `api.scatter.art/v1` invite lists; best-effort membership) |
| E-05 | Bulk endpoint | `apps/api/src/eligibility` | 50 wallets, streamed results | ✅ Implemented (authenticated up to 50 wallets; NDJSON progress; 20-wallet test coverage) |
| E-06 | Eligibility UI | `apps/web` | Per-wallet, per-stage, reasons | ✅ Implemented (wallet-scoped eligibility, stage reasons, public fallback, per-wallet OpenSea verification status with stale-response guards) |

### 4.5 Mint engine

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| M-01 | Adapter interface | `adapters/src/types.ts` | `buildMint`, `explainError` | ✅ Implemented |
| M-02 | Seadrop builders | `adapters/src/seadrop/adapter.ts` | Public + allowlist; active check | ✅ Implemented |
| M-03 | OpenSea builder | `adapters/src/opensea/adapter.ts` | Authenticated → public fallback | ◐ Implemented (`buildMint` re-resolves on-chain and delegates to SeaDrop then generic, matching the OS2 stage by type → index → first; authenticated server-mint resolver remains entitlement/live-API dependent) |
| M-04 | Generic builder | `adapters/src/generic/adapter.ts` | Args synthesis, value | ✅ Implemented |
| M-05 | Scatter builder | `adapters/src/scatter/adapter.ts` | ERC-20 approval path | ◐ Implemented (nested payload parsing, `erc20s[]`/`approval` normalization, calldata/value validation, multiple-approval rejection, generic fallback; quote/execute now runs the approval, authenticated Scatter session wiring still pending) |
| M-06 | Simulation + gas | `packages/chains/src/gas.ts` | Revert blocks send; presets | ✅ Implemented (`call` simulation gate, gas estimation, fee presets, EIP-1559/legacy fallback, `MINT_FEE_CEILING_WEI` wired into quote and execution) |
| M-07 | Price protection | `packages/core/src/protection.ts` | Auto/unit/total/free/off + tests | ✅ Implemented (`createPriceProtection`, `lockPriceProtection`, `evaluatePriceProtection`, `assertPriceProtection`; 5 unit tests cover auto-lock, unit/total caps, free/off, breach details, and validation) |
| M-08 | Vault | `packages/vault`, `apps/api/src/wallets` | Encrypt/decrypt/export/rotate; KMS test | ✅ Implemented (AES-256-GCM envelope + AWS/GCP KMS used by generated/imported wallets and OpenSea sessions; browser external signing; fresh-SIWE export with one-time no-store links and audit events; client-side-encrypted key import via single-use P-256 intent and WebCrypto envelope with browser-only BIP-39 seed-phrase derivation; versioned, conditional rotation; unit coverage for AAD/address mismatch, one-time/expiry, and concurrent rotation) |
| M-09 | Quote endpoint | `apps/api/src/mints` | Single-use, 60 s TTL | ✅ Implemented (`POST /v1/mints/quote`, `GET /v1/quotes/:id`, atomic consumption, simulation/gas/protection, fee ceiling, 60-second Mongo + Redis TTL) |
| M-10 | Execute + receipts | `apps/api/src/mints` | Per-wallet results; explorer links | ✅ Implemented (atomic consumption, re-simulation, local signing, verified external broadcasts, bounded fan-out, receipt recovery, `lastUsedAt` tracking, immediate burn-after-mint and 24-hour ephemeral wallet scheduling with sweeper cleanup; execution runs in the API, not the worker) |
| M-11 | Mint UI | `apps/web/src/app/app/drop/[ref]` | Confirm sheet + success state | ✅ Implemented (vault/external wallet selection, quote summary, confirmation, live receipt page) |
| M-12 | Manifold/Zora builders | `adapters/src/manifold`, `adapters/src/zora` | Claim/collect calldata | ◐ Implemented (Manifold persisted-probe reuse + `claimId` from `drop.platformRef`; Zora fixed-price 1155 calldata, on-chain sale window enforcement, mint fee included in value/quote; live fixture pending) |

### 4.6 Jobs/scheduler

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| J-01 | Job state machine | `core/src/jobs/state.ts` | Allowed transitions tested | ✅ Done |
| J-02 | Job repo + events | `packages/db`, `events` | Atomic create + event append | ◐ Implemented (`apps/api/src/jobs/job-store.ts` creates jobs and appends `JobEvent` rows in `eventSeq` order; list/get helpers; unit tested) |
| J-03 | Delayed enqueue + sweeper | `apps/worker/src/scheduler` | Restart-safe test | ◐ Implemented (`JobsQueue` adds delayed `job.prewarm`, `job.hot`, and `job.schedule` entries; `SchedulerSweeper` restores all three phases for due jobs, recovers `warming`/`waiting`/`hot`, skips live claims, and expires host-offline jobs after a watch job's full window; the API dispatcher takes an atomic 15-minute claim/leader lock); restart drill pending |
| J-04 | At-mode | `apps/api/src/jobs/jobs.dispatcher.ts` | Prewarm, hot path, fire | ✅ Done (T-60s prewarm builds and persists quotes with an extended TTL, T-2s hot refreshes expiring quotes and moves the job to `hot`, fire at the stage start reuses valid quotes and rebuilds expired ones; the sweeper restores the phases; env-tunable `SCHEDULE_PREWARM_SEC`/`SCHEDULE_HOT_LEAD_SEC`) |
| J-05 | Open-mode | `apps/api/src/jobs/jobs.dispatcher.ts` | Window, poll, probe, fan out | ✅ Done (watch jobs start at a known stage start or poll immediately, probing the first wallet about every 500 ms with jitter; `STAGE_NOT_OPEN`/closed-style reverts keep polling, transient errors back off, fatal errors stop, the lease is refreshed, and the probe-then-fan-out path fires at `watchWindowSec` deadline with `DEADLINE_EXCEEDED`) |
| J-06 | Cancel/retry | API + worker | Cancel pre-fire = 0 tx | ◐ Partial (API cancel/retry implemented; cancel removes the delayed entry; zero-tx integration drill pending) |
| J-07 | Job UI | `apps/web/src/app/app/jobs` | Timeline + attempts + live | ✅ Done (list/detail/timeline, attempts, watch deadline and countdowns, active/all filters, optimistic cancel, retry navigates to the new attempt, connection indicators, live `job.updated` merging, and `lastEventId` resume replay with a polling fallback) |
| J-08 | WebSocket | `apps/api/src/events/events.gateway.ts` | Authenticated connect, resume via Last-Event-ID | ✅ Done (cookie/bearer auth, `ready`, ping/pong, heartbeat, `1008` rejection, per-user `job.updated` emission, and owner-scoped `resume` frames replaying `JobEvent` rows after `lastEventId`; the web hook reconnects with exponential backoff and on tab visibility) |
| J-09 | Notifications | `worker/src/notify` | Idempotent delivery | ◐ In-app implemented (`NotificationsService` persists `channel: 'in-app'` notifications for terminal/scheduled job states, emits live frames, exposes list/unread/read endpoints, and the worker sweeper writes `job.expired` directly); email/bot channels and idempotent retry pending |
| J-10 | Schedule/watch creation | `apps/web/src/components/schedule-panel.tsx` | Stage, wallets, when, protection | ✅ Done (drop-page Schedule / watch tab with vault-wallet multi-select, quantity, gas preset, auto/free/off protection or a max unit price, run time for `at`, watch window for `open`, current-price estimate, and a job-created summary linking to the detail page) |

### 4.7 Bots

| ID | Task | Files | Done when | Status |
| --- | --- | --- | --- | --- |
| B-01 | Channel kit intents | `packages/channel-kit` | Shared flow functions tested | ⬜ Planned (Phase 5–6) |
| B-02 | Discord gateway + command registration | `apps/discord` | Slash commands live over gateway; webhook verifier ready but disabled | ◐ Scaffold only (idle without a token) |
| B-03 | Discord commands | `apps/discord/src/commands` | Parity table §4.2 | ⬜ Planned (Phase 5) |
| B-04 | Discord components/modals | `apps/discord/src/ui` | Confirm + schedule modals | ⬜ Planned (Phase 5) |
| B-05 | Telegram bot | `apps/telegram` | Long polling by default; webhook adapter tested | ◐ Scaffold only (idle without a token) |
| B-06 | Telegram commands/keyboards | `apps/telegram/src/commands` | Parity table §4.3 | ⬜ Planned (Phase 6) |
| B-07 | Link codes + secure wallet links | API + bots | End-to-end linking | ⬜ Planned (Phase 5–6) |
| B-08 | Key-paste protection | both bots | Delete + warn, never echo | ⬜ Planned (Phase 5–6) |

### 4.8 Hardening

| ID | Task | Done when | Status |
| --- | --- | --- | --- |
| H-01 | Rate limits + quotas | API + worker enforce; tests | ⬜ Planned (Phase 7) |
| H-02 | Authz/IDOR audit | Tests for cross-user access | ⬜ Planned (Phase 7) |
| H-03 | SSRF allowlist | Tests for internal IPs/redirects | ⬜ Planned (Phase 7) |
| H-04 | Load test | 500 jobs, 50-wallet bulk, targets met | ⬜ Planned (Phase 7) |
| H-05 | Accessibility | axe clean; keyboard pass | ⬜ Planned (Phase 7) |
| H-06 | Runbooks + alerts | Stuck job, RPC, KMS, OpenSea | ⬜ Planned (Phase 7) |
| H-07 | Legal pages | Terms, privacy, risk | ⬜ Planned (Phase 7) |
| H-08 | Beta cohort | 20–50 users, feedback triaged | ⬜ Planned (Phase 7) |
| H-09 | Host-loss drill | Stop worker before a due job; verify `HOST_OFFLINE`, no tx, notification; restart recovers queued work | ⬜ Planned (Phase 4/7) |

---

## 5. Environment variables

```bash
# ── Core ─────────────────────────────────────────────
NODE_ENV=development
PUBLIC_ORIGIN=http://localhost:3000
APP_URL=http://localhost:3000
API_URL=http://localhost:4000
LOG_LEVEL=debug
TRUST_PROXY=0

# ── Database / queue ─────────────────────────────────
# Cloud MongoDB connection string (Atlas or any managed replica set).
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=mintiny
# Optional: resolvers for mongodb+srv SRV/TXT lookups when system DNS can't answer them.
DNS_SERVERS=1.1.1.1,8.8.8.8
REDIS_URL=redis://localhost:6379

# ── Auth ─────────────────────────────────────────────
JWT_SECRET=change-me-32-bytes-min
JWT_REFRESH_SECRET=change-me-too
SIWE_DOMAIN=localhost:3000
SIWE_URI=http://localhost:3000
CORS_ORIGIN=http://localhost:3000
COOKIE_SECURE=false
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL=30d

# ── Encryption ───────────────────────────────────────
KMS_PROVIDER=local            # local | aws | gcp
KMS_KEY_ID=                   # for aws/gcp
MASTER_KEY=                   # 32-byte base64 for local only
DECRYPT_WINDOW_MS=120000
WALLET_EXPORT_TTL_SEC=120
WALLET_IMPORT_TTL_SEC=600

# ── Chains (override defaults) ───────────────────────
RPC_ETHEREUM=
RPC_BASE=
RPC_POLYGON=
RPC_ARBITRUM=
RPC_OPTIMISM=
RPC_ZORA=
RPC_BSC=
RPC_AVALANCHE=
RPC_BERA=
RPC_INK=
RPC_ROBINHOOD=
RPC_ARC=
RPC_TIMEOUT_MS=15000

# ── Platforms ────────────────────────────────────────
OPENSEA_API_KEY=
OPENSEA_API_URL=https://api.opensea.io/api/v2
OS_HASH_MINT_MODULE=
OS_HASH_MINT_TIMELINE=
OS_HASH_DROP_ELIGIBILITY=
OS_HASH_MINT_QUERY=
SCATTER_API_URL=https://api.scatter.art/v1
IPFS_GATEWAYS=https://ipfs.io/ipfs/,https://cloudflare-ipfs.com/ipfs/

# ── Bots ─────────────────────────────────────────────
DISCORD_TOKEN=
DISCORD_CLIENT_ID=
DISCORD_PUBLIC_KEY=            # only for HTTP interactions / future webhook
DISCORD_GUILD_ID=             # dev only
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=      # only for webhook mode
TELEGRAM_WEBHOOK_URL=         # empty = long-poll

# ── Limits ───────────────────────────────────────────
# Plans and product quotas are deferred. These remain technical guardrails.
BULK_CHECK_LIMIT=50
MINT_CONCURRENCY=5
MINT_FEE_CEILING_WEI=
WATCH_WINDOW_SEC=600
SCHEDULE_HORIZON_DAYS=30
SCHEDULER_HOST_MODE=best_effort   # always_on | best_effort

# ── Observability ────────────────────────────────────
SENTRY_DSN=
OTEL_EXPORTER_OTLP_ENDPOINT=
METRICS_ENABLED=true

# ── Feature flags ────────────────────────────────────
FEATURE_OPENSEA_ADAPTER=true
FEATURE_SCATTER_ADAPTER=true
FEATURE_MULTI_WALLET=true
FEATURE_POWER_MODE=false
```

Rules:
- `.env.example` is committed; `.env` is gitignored.
- Arc is registered as `arc` (5042) with 18-decimal USDC native gas; `RPC_ARC` overrides its default RPC (`https://rpc.mainnet.arc.io`).
- Production secrets come from the platform secret manager, never `.env` files in images.
- Boot validates with zod and refuses insecure defaults in production (e.g., `MASTER_KEY` missing, weak JWT secret).
- `NEXT_PUBLIC_*` vars are limited to non-secret values (API URL, chain IDs, WalletConnect project ID).
- Local development may use two ports (web `3000`, API `4000`) with CORS. Production must use one public origin.

### 5.1 Instabox production values

`instabox port publish mintiny 8090` prints the origin. Use it everywhere:

```bash
PUBLIC_ORIGIN=https://8090-<machine-id>.instabox.tech
APP_URL=https://8090-<machine-id>.instabox.tech
API_URL=https://8090-<machine-id>.instabox.tech/api
SIWE_DOMAIN=8090-<machine-id>.instabox.tech
SIWE_URI=https://8090-<machine-id>.instabox.tech
CORS_ORIGIN=https://8090-<machine-id>.instabox.tech
COOKIE_SECURE=true
TRUST_PROXY=1
NEXT_PUBLIC_ORIGIN=https://8090-<machine-id>.instabox.tech
NEXT_PUBLIC_API_URL=https://8090-<machine-id>.instabox.tech/api
NEXT_PUBLIC_WS_URL=wss://8090-<machine-id>.instabox.tech/ws
```

Caddy strips `/api`, so the versioned public base is `${API_URL}/v1`. Full setup and caveats: [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md).

---

## 6. Test strategy

### 6.1 Test pyramid

| Level | Scope | Tool | Target |
| --- | --- | --- | --- |
| Unit | Parsers, protection, state machine, gas math, error mapping | Vitest | 90%+ on `core` and `chains` |
| Adapter fixtures | Recorded API payloads → normalized output | Vitest + snapshots | Every adapter, happy + failure |
| Contract integration | Seadrop/generic/ERC-20 against Anvil fork | Vitest + viem | Public, allowlist, approval, revert |
| API | Auth, validation, authz, idempotency, rate limits | Supertest | All endpoints |
| Bot | Intent parsing, renderers, ack timing, key refusal | Vitest + mock transport | Both bots |
| E2E | Onboarding → resolve → quote → mint → receipt | Playwright + Anvil | One per adapter |
| Load | 500 concurrent jobs; 50-wallet checks | k6 | Targets in PRD §5 |
| Security | IDOR, SSRF, webhook forgery, secret leakage | Manual + scripts | No findings |

### 6.2 Fixtures

- Save real API responses (OpenSea timeline, Scatter lists) with PII removed.
- Maintain fork block numbers per chain in a fixture manifest for reproducibility.
- Generate a merkle tree fixture with a known wallet/proof.
- Include one malicious metadata fixture (HTML/JS in name/description) to verify escaping.

### 6.3 Determinism

- Inject `clock`, `sleep`, `random`, and `idGenerator` into scheduler and retry code.
- Never depend on wall-clock in unit tests.
- Freeze block numbers for fork tests.

### 6.4 CI pipeline

Implemented today:

```
PR and main:
  lint → typecheck → unit tests → build        (.github/workflows/ci.yml)

main after CI success:
  deploy workflow → wake Instabox machine → git checkout the CI commit
  → docker compose build (sequential, shared layers) → up -d
  → wait for /api/health → prune               (.github/workflows/deploy.yml + infra/scripts/deploy.sh)
```

Planned additions:

```
PR:
  integration (Anvil) on a subset (Seadrop public + generic)
  secret scan (gitleaks) → dependency audit
  docker build + image scan (trivy)

main:
  e2e (Playwright) against docker-compose
  smoke tests (health, resolve a known collection)

nightly:
  full fork integration across chains
  load test (reduced)
  dependency freshness report
```

Database migrations remain a deliberate, separate step; they are not run by CI or the deploy workflow.

### 6.5 Test data and privacy

- Never use real user keys or mainnet wallets in tests.
- Use throwaway Anvil accounts and testnet faucets.
- Recorded fixtures must not contain cookies, JWTs, or API keys.

---

## 7. Coding conventions

- TypeScript strict; no `any` in `core`/`adapters` (use `unknown` + zod at boundaries).
- Prefer `bigint` for on-chain values; serialize as strings at API boundaries.
- All external inputs validated with zod.
- Pure functions in `core`; side effects in adapters/workers.
- No business logic in React components or bot handlers.
- Name events in past tense (`mint.sent`, `job.terminal`); name commands in imperative (`createJob`).
- Every error carries a stable code and a user-facing message.
- Commit style: Conventional Commits; PRs squash-merge.
- Feature flags for anything risky (`FEATURE_*`).

---

## 8. First ten pull requests

| # | PR | Scope | Review focus | Status |
| --- | --- | --- | --- | --- |
| 1 | `chore: monorepo scaffold` | pnpm, turbo, tsconfig, eslint, CI | Build reproducibility | ✅ Done |
| 2 | `feat(db): initial models + index migrations` | Mongoose models, `migrate-mongo`, seed | Indexes, decimal strings, TTLs, no FK/cascade assumptions | ✅ Done |
| 3 | `feat(api): health, errors, logging, env` | Nest bootstrap, zod env, Pino | Fail-fast config, no secret logging | ✅ Done |
| 4 | `feat(auth): SIWE end-to-end` | Nonce, verify, JWT, refresh, sessions | Domain/nonce/expiry validation | ✅ Done |
| 5 | `feat(core): parser + time + errors` | Parse/quantity/chain/time, taxonomy | Table tests, edge cases | ✅ Done (parser + time + error taxonomy) |
| 6 | `feat(adapters): seadrop reads + generic probe` | Public drop, root, mechanisms, probe | Fork fixtures | ✅ Done (SeaDrop + generic + OpenSea client, registry, normalizer) |
| 7 | `feat(api): collections resolve + cache` | Endpoint, TTL, async fallback | Degraded mode | ✅ Done (persist + cache + capability labels + service tests) |
| 8 | `feat(web): drop detail page` | Route, stages, wallets panel, share card | Accessibility, mobile | ✅ Done (stages/metadata, countdown, eligibility, wallet panel, quote/confirm, receipt, OG/share card) |
| 9 | `feat(vault): envelope encryption` | KMS local + AWS/GCP, import/export | AAD, zeroization, audit | ✅ Implemented (local AES-256-GCM + AWS/GCP KMS + private-key import + fresh-SIWE export with one-time no-store links + versioned rotation + audit events) |
| 10 | `feat(core): quote + simulate + protection` | Quote, gas, protection, pipeline | No broadcast without simulation | ✅ Implemented (quote endpoint atomicity, simulation, gas, protection, 60s TTL) |

After PR 10, the team can demo: sign in → resolve → see stages → get a quote. Scheduling and mint execution follow in the next block.

**PRs 1–10 are complete for their Phase 0–3 scope.** Phase 1 now has parser/time/errors, the OpenSea client + OS2 timeline, SeaDrop/Scatter/Manifold/Zora/generic resolution, the registry/normalizer, adapter health, the resolve endpoint with persistence and caching, and the full drop page. Minting works end-to-end for SeaDrop and generic contracts, and `buildMint` now also covers OpenSea on-chain delegation, Scatter, Manifold, and Zora. Quote/execute executes `PreparedMint.approval` (exact-amount approve-then-mint; external wallets approve first) and derives a server-side SeaDrop/OpenSea allowlist `PlatformSession`. Phase 4 has durable jobs, a claim/leader lock, at-mode prewarm/hot phases, open-mode (`watch`) polling, a sweeper, live job updates with `Last-Event-ID` resume, in-app notifications, and the jobs/notifications web UI. Remaining: non-in-app channels, the authenticated OpenSea path, authenticated Scatter sessions, and the Phase 3 mainnet smoke tests. Vault key export and rotation are implemented. Bots are Phase 5–6.

---

## 9. Demo script (end of Phase 3)

1. Open the web app, sign in with a wallet.
2. Generate a vault wallet; show the address and balance.
3. Paste a Seadrop collection URL; show name, supply, stages, socials.
4. Run eligibility for the vault wallet; show "not eligible for allowlist, public opens at …".
5. Mint 1 on a testnet; show quote (price + gas + total), simulation pass, receipt with explorer link.
6. Paste a second collection with a merkle allowlist; show an eligible wallet and a non-eligible one.
7. Force a revert (closed stage) and show the blocked simulation.
8. Export the vault key; derive the same address in an external wallet.

This demo exercises the riskiest assumptions before scheduling and bots are built.

---

## 10. Launch operations

### 10.1 Environments

| Env | Purpose | Data |
| --- | --- | --- |
| `local` | Development | Cloud MongoDB via `MONGODB_URI` / local Redis / optional Anvil |
| `staging` | Pre-prod, testnet + small mainnet | Instabox machine + separate Atlas database + disposable Redis |
| `production` | Beta | Paid always-on Instabox machine or always-on host + Atlas + managed Redis |

The Free plan allows one machine. Do not run staging and production simultaneously on it; use separate Atlas databases and a paid plan when both environments must be live.

### 10.2 Deploy process

1. Merge to `main`. CI runs lint, typecheck, tests, and build.
2. On CI success, `.github/workflows/deploy.yml` wakes the Instabox machine and runs `infra/scripts/deploy.sh` for the exact CI commit.
3. `deploy.sh` checks out the commit, builds the five service targets sequentially from the shared Docker layers, and runs `docker compose up -d --remove-orphans`.
4. The script waits for `/api/health` through Caddy. On failure it prints container status and logs and exits non-zero, so the GitHub run fails.
5. Run post-deploy smoke tests manually when the change touches auth, routing, or the mint path: health, resolve, quote (no send), SIWE cookie, WebSocket, bot command.
6. Watch dashboards for 15 minutes; roll back by re-running the deploy with the previous commit SHA.

Full setup, workflow behavior, and rollback commands are in [`11-CI-CD.md`](11-CI-CD.md). Current no-domain hosting uses `instabox port publish mintiny 8090`; limits are in [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md).

### 10.3 Database migrations

- Forward-only `migrate-mongo`; expand → backfill → switch reads → contract for destructive changes.
- Create indexes and TTLs through migrations, not `syncIndexes()` in production.
- Long backfills run as background jobs, not in deploy.
- Always test against a production snapshot in staging.
- MongoDB transactions require a replica set; use a managed MongoDB such as Atlas, which provides one.

### 10.4 Backups

- Use an Atlas tier with continuous backups/point-in-time restore where available; on M0, schedule `mongodump` to off-machine object storage.
- Store backups encrypted and test a restore monthly.
- Redis is disposable; no backup required.
- KMS keys are backed by the provider; document recovery and key rotation.
- The Instabox machine's `/data` is not a backup. Machine snapshots do not replace database backups.

### 10.5 Support

- `/help` links to docs and support.
- In-app "Report a problem" attaches job ID and request ID (no secrets).
- Status page for adapter/platform incidents.

---

## 11. Immediate next steps

1. ✅ Confirm the repository location (`mintiny/`) and the Mintiny name. Deployed on the shared `agent-browser-1` machine at `https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech`; `/data/mintiny/.env` is in place, `INSTABOX_API_KEY` is set, and the GitHub Actions deploy has run successfully. No custom domain is required. See [`11-CI-CD.md`](11-CI-CD.md).
2. ✅ Decide v1 custody default (vault for scheduling, external for mint-now) — recorded in [`05-WALLETS-AND-SECURITY.md`](05-WALLETS-AND-SECURITY.md).
3. ✅ Provision an Atlas `MONGODB_URI` (migrations and seed applied), production RPC overrides, and the OpenSea API key (production resolution returns OS2 timelines). **Still to do:** Discord app and Telegram bot tokens.
4. ✅ Execute PRs 1–4 (foundations + auth).
5. ✅ Completed: parser/time/errors, the OpenSea client + OS2 timeline, SeaDrop/Scatter/Manifold/Zora/generic resolution, adapter health, and the full drop page.
6. ◐ The Phase 4 scheduler slice is implemented: jobs API, persisted events, delayed enqueue, an atomic claim/leader lock, an API dispatcher reusing the mint engine, at-mode T-60s prewarm and T-2s hot phases, open-mode (`watch`) polling with probe-then-fan-out, a worker sweeper, live `job.updated` WebSocket frames with `Last-Event-ID` resume, in-app notifications, and the jobs/notifications web UI. Non-in-app channels and restart/latency drills remain, alongside the authenticated OpenSea server-built mint, authenticated Scatter sessions, and the Phase 3 mainnet smoke tests.
7. ⬜ Finish durable scheduling (non-in-app channels, restart/latency drills), then Discord/Telegram commands, then hardening (rate limits, authz/SSRF audits, load tests, legal pages).
8. ◐ Test the Instabox free-plan pause/max-run behavior and document whether beta runs on a paid always-on machine or a split always-on worker. The Free plan auto-suspends after 1800 idle seconds and refuses `auto-suspend 0` with `spec_not_allowed`. An external Cloudflare Worker wakes `agent-browser-1` every 30 minutes, so manual wake is no longer needed; the scheduler still reports `best_effort` because a job can fall between wakes and max-run cooldowns still apply.
