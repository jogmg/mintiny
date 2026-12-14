# 03 — System Architecture

> How the pieces fit together, why the stack was chosen, and where the failure boundaries are.

---

## 1. High-level design

```
                         ┌────────────────────────────────────┐
                         │              Clients               │
                         │  Web (Next.js)  Discord  Telegram  │
                         └───────┬────────────┬───────────────┘
                                 │ HTTPS/WSS  │ webhooks/long-poll
                                 ▼            ▼
                    ┌─────────────────────────────────────┐
                    │        API service (NestJS)         │
                    │  REST /v1 · WebSocket · webhooks    │
                    │  auth · collections · wallets       │
                    │  mints · jobs · channels · billing  │
                    └───────┬──────────────┬──────────────┘
                            │              │
              ┌─────────────▼───┐   ┌──────▼──────────────┐
              │   MongoDB 7     │   │  Redis 7 + BullMQ   │
              │   Mongoose ODM  │   │  queues · cache ·   │
              │  source of truth│   │  locks · rate limits│
              └─────────────────┘   └──────┬──────────────┘
                                           │
                    ┌──────────────────────▼──────────────────────┐
                    │                Worker fleet                 │
                    │  resolver · eligibility · mint · scheduler  │
                    │  notifier · maintenance                     │
                    └──────┬───────────────┬──────────────┬───────┘
                           │               │              │
                    ┌──────▼─────┐  ┌──────▼──────┐ ┌─────▼──────┐
                    │ RPC pool   │  │ Platform    │ │ KMS /      │
                    │ per chain  │  │ APIs        │ │ secrets    │
                    └────────────┘  └─────────────┘ └────────────┘
```

**Source of truth:** MongoDB (database name from `MONGODB_DB`, connection from `MONGODB_URI`). Redis is disposable (queues can be rebuilt from job documents). The vault key material lives encrypted in MongoDB; the KEK lives in KMS.

---

## 2. Components

| Component | Responsibility | Scaling |
| --- | --- | --- |
| **Web app** | Rendering, wallet connection, quote/confirm UI, live job updates, wallet management. | CDN + stateless SSR/ISR |
| **API** | Auth, authorization, validation, orchestration, webhook verification, WebSocket fan-out. | Horizontal, stateless |
| **Resolver worker** | Parse/resolve targets, fetch metadata, normalize drops/stages, cache. | Horizontal, rate-limited per platform |
| **Eligibility worker** | Merkle proofs, SIWE sessions, Scatter lists, bulk checks. | Horizontal, per-platform concurrency caps |
| **Mint worker** | Quote, simulate, protect, sign, send, confirm, receipt. | Horizontal, **sticky per wallet** via locks |
| **Scheduler** | Delay queues, due-job sweeper, hot-path timers, stage refresh. | Single leader for sweeper; workers horizontal |
| **Notifier** | Discord/Telegram DMs, in-app events, email later. | Horizontal with idempotent delivery |
| **Channel adapters** | Discord/Telegram protocol handling, rendering, interaction state. | Stateless; shared conversation service |
| **Key service** | Encrypt/decrypt wallet material, export tokens, rotation. | Isolated, audited, low concurrency |
| **Admin** | Read-only inspection, feature flags, replay. | Internal only |

---

## 3. Monorepo layout

```
mintiny/
├── apps/
│   ├── web/                  # Next.js 15 (App Router)
│   ├── api/                  # NestJS REST + WebSocket
│   ├── worker/               # BullMQ processors + scheduler
│   ├── discord/              # discord.js v14 gateway client
│   └── telegram/             # grammY long-poll/webhook client
├── packages/
│   ├── core/                 # domain model, use-cases, job state machine
│   ├── adapters/             # opensea, seadrop, scatter, manifold, zora, generic
│   ├── chains/               # chain registry, viem clients, gas, nonce manager
│   ├── db/                   # Mongoose models, indexes, migrations, repositories
│   ├── vault/                # key encryption, KMS providers, export tokens
│   ├── events/               # typed event bus + schemas (zod)
│   ├── channel-kit/          # shared conversation flows for Discord/Telegram
│   ├── ui/                   # shared React components + design tokens
│   └── config/               # tsconfig, eslint, env schema
├── docs/
├── infra/
│   ├── docker/               # Dockerfiles, compose
│   ├── terraform/            # optional cloud IaC
│   └── grafana/              # dashboards
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

**Dependency rule:** `apps/*` may depend on `packages/*`; packages never import from apps. `core` defines interfaces; `adapters` implement them; `chains` and `vault` are infrastructure.

---

## 4. Technology decisions

| Concern | Choice | Rationale | Alternatives considered |
| --- | --- | --- | --- |
| Language | TypeScript (strict) | Shared types across web/API/workers/bots; ecosystem | Go for workers (rejected: duplication) |
| Runtime | Node.js 22 LTS | Stable, native fetch, good async I/O | Bun (too young for key handling) |
| Monorepo | pnpm workspaces + Turborepo | Fast, simple, good caching | Nx (heavier) |
| Web | Next.js 15 App Router, React 19 | SSR/ISR for shareable drop pages, streaming | Vite SPA (worse SEO) |
| Styling | Tailwind CSS 4 + shadcn/ui | Fast, consistent, accessible primitives | Chakra/MUI |
| Web3 client | wagmi v2 + viem | Typed, tree-shakeable, great simulation support | ethers v6 (used by reference; fine but heavier) |
| API | NestJS 11 | Modules/DI map well to bounded contexts; first-class WS | Fastify + zod (leaner, less structure) |
| Validation | zod | Shared schemas across API/worker/bots | class-validator |
| Database | MongoDB 7 + Mongoose | Document shape fits variable adapter payloads and stage models; single URI from env; horizontal scaling | PostgreSQL + Prisma (rejected: fixed relational schema) |
| ODM | Mongoose | Schema validation, indexes, middleware, Nest integration | Native driver (leaner, more manual), TypeORM |
| Migrations | `migrate-mongo` | Versioned data/index migrations; MongoDB has no DDL | Manual scripts |
| Queue | BullMQ on Redis 7 | Delayed jobs, retries, concurrency, repeatables | SQS (no delayed precision), Temporal (heavy) |
| Bots | discord.js v14, grammY | Mature, typed, good interaction support | Telegraf, discordx |
| Auth | SIWE (EIP-4361) + JWT access/refresh | Wallet-native, no passwords | Email magic links (add later) |
| Encryption | AES-256-GCM + KMS envelope (AWS KMS / GCP KMS / local master key) | Standard, auditable, portable | libsodium secretbox (also fine) |
| Observability | OpenTelemetry + Sentry + Pino + Prometheus/Grafana | End-to-end traces across queue boundaries | Datadog (cost) |
| Testing | Vitest, Supertest, Playwright, Anvil (Foundry) | Fast units, real EVM forks | Hardhat (viable) |
| Deploy (now) | Instabox machine + one published HTTPS port (Caddy reverse proxy) | No domain required; HTTPS included; WebSockets supported | Fly.io/Render (needs a domain or generated hostname) |
| Deploy (later) | Docker + Fly.io/Render/AWS with a custom domain | Portable; same images | Kubernetes (overkill for beta) |

### Decision records (summary)

| ADR | Decision | Why |
| --- | --- | --- |
| ADR-001 | Single API service with modular boundaries, not microservices | Team size and latency; extract services only under measured pressure |
| ADR-002 | BullMQ for scheduling, MongoDB for truth | Delayed jobs + visibility; documents survive Redis loss |
| ADR-003 | Vault wallets as default for bots/scheduling | Bots cannot sign in a user's wallet; server-side signing is required for offline jobs |
| ADR-004 | Simulation is mandatory in the standard pipeline | Prevents gas burn and gives a reliable "is it open?" signal |
| ADR-005 | Adapter capability labels in the product | Third-party APIs change; honesty beats silent failure |
| ADR-006 | Channel code contains no business logic | Guarantees parity and one place to fix bugs |
| ADR-007 | Store normalized drop/stage data, plus raw payloads | Fast rendering and debugging without re-querying platforms |
| ADR-008 | Use MongoDB transactions when available, unique indexes always | Idempotency must not depend on a replica set; managed MongoDB provides one in every environment |
| ADR-009 | Single public origin via one published port | Cookies, SIWE, WebSocket, and webhooks stay same-origin without a custom domain |

---

## 5. Key request flows

### 5.1 Resolve a collection

```mermaid
sequenceDiagram
    participant U as User
    participant W as Web/Bot
    participant A as API
    participant DB as MongoDB
    participant Q as Queue
    participant R as Resolver
    participant P as Platform APIs/RPC

    U->>W: paste URL/contract
    W->>A: POST /v1/collections/resolve
    A->>DB: lookup cache (chain+address / slug)
    alt fresh cache
        DB-->>A: collection + drop + stages
        A-->>W: 200 resolved
    else stale/miss
        A->>Q: enqueue resolve
        A-->>W: 202 {requestId}
        Q->>R: resolve(target)
        R->>P: metadata, stages, on-chain reads
        P-->>R: payloads
        R->>DB: upsert collection/drop/stages
        R->>A: publish resolution event
        A-->>W: WS drop.resolved
    end
```

For interactive surfaces, the API performs a **fast path** (single attempt, 4 s deadline) inline, and falls back to async resolution rather than blocking indefinitely.

### 5.2 Mint now

```mermaid
sequenceDiagram
    participant U as User
    participant API as API
    participant C as Core
    participant V as Vault
    participant RPC as RPC
    participant DB as MongoDB

    U->>API: POST /v1/mints/quote {target, wallet, qty, protection}
    API->>C: resolve quote
    C->>RPC: read stage/price/balance
    C->>RPC: build calldata + eth_call
    C-->>API: quote {price, gas, total, simulation}
    API-->>U: quote + quoteId (TTL 60s)
    U->>API: POST /v1/mints {quoteId, confirm:true}
    API->>C: execute
    C->>V: decrypt wallet (audit)
    C->>RPC: re-simulate + price check
    C->>RPC: sign + send
    C->>RPC: wait receipt
    C->>DB: persist mint + events
    C-->>API: receipt
    API-->>U: 200 receipt / streamed via WS
```

### 5.3 Schedule at time

1. API validates the target, time, wallets, protection; runs **preflight** (balance, gas, eligibility) and stores a `job` document with `status=queued`.
2. API enqueues a delayed BullMQ job at `run_at - prewarm_lead` (default 60 s before).
3. At the delay, the worker transitions `scheduled → warming`, pre-warms platform sessions, then `waiting → hot` and sleeps to the exact second.
4. At fire time: refresh price/stage → simulate → send → `confirming → succeeded/partial/failed`.
5. A **sweeper** every 15 s selects `status in (queued, scheduled)` with `runAt <= now` and re-enqueues missing jobs (Redis loss / deploy).
6. Every transition appends a `job_events` document and publishes to the job's WebSocket channel.

### 5.4 Mint on open

Same as above, but the job carries `mode=open` and no fixed fire time. The worker:

```
resolve stage window
  ├─ known start → coarse wait (refresh every 15–30 s)
  │                → T-60s prewarm
  │                → T-2s hot spin
  └─ unknown     → poll simulation every 400 ms until deadline
→ probe wallet mintOne
  ├─ success → fan out remaining wallets (concurrency 5)
  ├─ closed-style revert → keep polling
  └─ fatal error → stop + notify
```

### 5.5 Bot account linking

```mermaid
sequenceDiagram
    participant U as User
    participant D as Discord
    participant B as Bot service
    participant API as API
    participant W as Web

    U->>D: /link
    D->>B: interaction
    B->>API: POST /v1/auth/link-codes {surface:discord, providerUserId}
    API-->>B: code (TTL 10m, single use)
    B-->>U: ephemeral link ${PUBLIC_ORIGIN}/link/CODE
    U->>W: open link, SIWE
    W->>API: POST /v1/auth/link {code, signature}
    API->>API: create identity link, issue channel token
    API-->>B: account.linked event
    B-->>U: DM "Linked to 0x…"
```

---

## 6. Queue and event design

### 6.1 Queues

| Queue | Payload | Concurrency | Retry |
| --- | --- | --- | --- |
| `resolve` | `{target, requestId}` | 20 | 3, exponential |
| `eligibility` | `{dropId, walletIds, requestId}` | 10 | 2 per wallet |
| `mint.quote` | `{quoteRequest}` | 20 | 1 |
| `mint.execute` | `{mintId}` | 25 (per-wallet lock) | classified |
| `job.schedule` | `{jobId}` (delayed) | 50 | 3 |
| `job.watch` | `{jobId}` | 25 | classified |
| `notify` | `{userId, channel, template, data}` | 50 | 5, backoff |
| `maintenance` | repeatable | 1 leader | — |

### 6.2 Event contract

All progress flows through a typed event:

```ts
type JobEvent =
  | { type: "job.state"; jobId: string; from: JobStatus; to: JobStatus; at: string }
  | { type: "stage.resolved"; jobId: string; stage: StageSummary }
  | { type: "price.locked"; jobId: string; maxPriceWei: string; auto: boolean }
  | { type: "wallet.eligible"; jobId: string; wallet: string; stageId: string; priceWei: string }
  | { type: "wallet.ineligible"; jobId: string; wallet: string; reason: string }
  | { type: "mint.detected"; jobId: string; wallet: string; fn: string; priceWei: string }
  | { type: "mint.simulated"; jobId: string; wallet: string; gasLimit: string }
  | { type: "mint.sent"; jobId: string; wallet: string; hash: string; explorer: string }
  | { type: "mint.confirmed"; jobId: string; wallet: string; status: "success" | "reverted"; block: number; gasUsed: string }
  | { type: "mint.failed"; jobId: string; wallet: string; code: ErrorCode; message: string; retryable: boolean }
  | { type: "job.terminal"; jobId: string; status: JobStatus; summary: ResultSummary };
```

Events are persisted (`job_events`) **and** published to Redis pub/sub for WebSocket fan-out. Bots subscribe per chat and coalesce edits (max 1 edit/second per message, 14-line rolling log).

### 6.3 Locks and idempotency

- `wallet:{id}:nonce` — Redis lock around nonce allocation + send.
- `job:{id}:wallet:{address}` — prevents duplicate attempts.
- DB unique indexes: `mint_attempts(jobId, walletId, stageId, attemptNo)` and `mints(txHash)`; `quotes.expiresAt` is a TTL index.
- API accepts `Idempotency-Key` on all POSTs that create jobs/mints.

---

## 7. Data flow and caching

| Data | Store | TTL | Invalidation |
| --- | --- | --- | --- |
| Collection metadata | MongoDB + Redis | 10 min | Manual refresh, metadata change |
| Drop stages | MongoDB + Redis | 60 s | Stage transition, manual refresh |
| Eligibility | Redis | 60 s | Stage change, wallet change |
| Quotes | Redis | 60 s | Single use |
| SIWE/OpenSea sessions | Redis (encrypted) | Token lifetime | Refresh/failure |
| Chain head/gas | Redis | 5–12 s | Per-chain block time |
| Nonce state | Redis + DB | — | On send/replace |

---

## 8. Failure boundaries

| Failure | Blast radius | Behaviour |
| --- | --- | --- |
| OpenSea API down | OpenSea drop resolution | Fall back to Seadrop/on-chain; show degraded badge |
| GraphQL hash changed | OpenSea Drops minting | Detect via schema/health check; disable OpenSea adapter, alert; on-chain path if available |
| RPC latency/timeouts | Mint precision | Retry with a secondary RPC; degrade to "best-effort" label |
| Redis loss | Queue delays | Sweeper re-enqueues from MongoDB; jobs survive |
| Worker crash mid-mint | One attempt | Lock expires; attempt marked `unknown`; reconcile by tx hash if sent, otherwise retry-safe policy |
| KMS unavailable | New signing | Jobs pause; no plaintext fallback; alert |
| Chat API outage | Notifications | Retry queue; web remains source of truth |
| Clock drift | Scheduled precision | NTP + server-side `Date.now()` guard; hot spin uses monotonic checks |

---

## 9. Deployment topology

### Current (no domain): Instabox + one published port

```
Browser / Discord / Telegram
        │  HTTPS (Instabox published URL, WebSocket supported)
        ▼
Instabox machine
  └── Caddy :8080  (published as host :8090 on a shared machine)
        ├── /            → web   :3000  (Next.js)
        ├── /api/*       → api   :4000  (NestJS REST)
        ├── /ws*         → api   :4000  (WebSocket)
        └── /webhooks/*  → api   :4000  (optional)
  Cloud MongoDB (Atlas) · Redis · worker · Discord gateway · Telegram long-poll
```

- `instabox port publish <machine> 8090` returns a stable HTTPS URL (`https://<port>-<machine-id>.instabox.tech/`) until the port is unpublished.
- A **single origin** avoids cross-subdomain cookie/CORS problems. SIWE, cookies, WebSocket, and optional webhooks all share the same host.
- Discord runs in **gateway mode** and Telegram in **long-poll mode**, so neither needs a public inbound webhook while there is no domain.
- No application rewrite when a domain arrives: update the public URL env vars, rebuild web, update WalletConnect/webhooks, and re-auth. See [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md).

> ⚠️ **Instabox free-plan constraint:** idle machines pause after ~30 minutes and a run is capped at 120 minutes (growing with use to 480). A scheduled mint hours away will **not** fire unless the machine is awake. For demos, schedule inside the current run window; for real scheduling, use a paid plan with auto-suspend disabled or move the worker/scheduler to an always-on host.

### Later (custom domain, multi-instance)

```
Cloudflare (DNS/WAF) → Fly.io / Render / AWS
  ├── web (2 instances)
  ├── api (2 instances)
  ├── worker (2–4 instances, separate pools for mint vs background)
  ├── discord bot (1 shard)
  └── telegram bot (1)
Managed MongoDB (Atlas, continuous backups) · Managed Redis · KMS
Sentry · Grafana Cloud · status page
```

### Scale notes

- Separate **mint worker pool** from background workers so resolution spikes cannot delay hot-path mints.
- One scheduler leader via Redis lock; all workers can execute delayed jobs.
- Shard Discord when > 2,500 guilds; Telegram webhook behind the API for horizontal scaling once HTTPS/domain is stable.
- Add an RPC proxy/edge for latency-sensitive regions; per-chain connection pools.
- Keep signing workers in a private subnet; no public ingress except the reverse proxy.

> MongoDB transactions require a replica set. Mintiny uses a managed cloud MongoDB such as Atlas, which provides one. The code uses unique indexes for idempotency and only uses transactions where multi-document atomicity matters.

---

## 10. Observability

**Logs** — Pino JSON with `requestId`, `userId` (hashed), `jobId`, `walletId`, `chain`, `adapter`. Never log keys, signatures, cookies, or full request bodies containing secrets.

**Metrics**
- `resolve_duration_ms{platform}`, `resolve_failures_total{reason}`
- `eligibility_checks_total{result}`, `siwe_login_total{result}`
- `quote_duration_ms`, `simulation_failures_total{code}`
- `job_state_transitions_total{from,to}`
- `mint_broadcast_latency_ms{chain}` (simulation pass → send)
- `mint_success_total{chain,adapter}`, `mint_failures_total{code}`
- `queue_depth{queue}`, `job_age_seconds`, `notification_failures_total`

**Traces** — one trace per API request and per job, with spans for queue → resolver → RPC → sign → send → receipt.

**Alerts**
- Job success rate < 90% over 15 min.
- Broadcast p95 > 5 s.
- Queue depth > 1,000 for 5 min.
- Any plaintext-key detection in logs (pattern-based) → page.
- KMS errors, DB replication lag, Redis failover.

---

## 11. Configuration

Environment schema is validated at boot (zod). Categories:

| Category | Examples |
| --- | --- |
| Core | `NODE_ENV`, `LOG_LEVEL`, `TRUST_PROXY` |
| Database | `MONGODB_URI`, `MONGODB_DB`, `REDIS_URL` |
| Public URLs | `PUBLIC_ORIGIN`, `APP_URL`, `API_URL`, `SIWE_DOMAIN`, `SIWE_URI`, `CORS_ORIGIN` |
| Auth | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SIWE_DOMAIN`, `SIWE_URI`, `COOKIE_SECURE` |
| Encryption | `KMS_PROVIDER`, `KMS_KEY_ID`, `MASTER_KEY` (self-host only) |
| Chains | `RPC_ETHEREUM`, `RPC_BASE`, … `RPC_TIMEOUT_MS` |
| Platforms | `OPENSEA_API_KEY`, `OS_HASH_*`, `SCATTER_API_URL` |
| Bots | `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `TELEGRAM_BOT_TOKEN` |
| Limits | `MINT_CONCURRENCY`, `BULK_CHECK_LIMIT`, `WATCH_WINDOW_SEC`, `SCHEDULER_HOST_MODE` (product quotas are deferred) |
| Observability | `SENTRY_DSN`, `OTEL_EXPORTER_OTLP_ENDPOINT` |

Full list: [`09-IMPLEMENTATION-PLAN.md`](09-IMPLEMENTATION-PLAN.md#5-environment-variables).

---

## 12. Security boundaries

- Public ingress: one published port (web + `/api`, `/ws`, optional webhooks) or the reverse proxy in front of it. Everything else private.
- API never decrypts keys; only the mint worker calls the vault service.
- Vault service exposes `encrypt`, `decrypt_for_job`, `export` with distinct authorization scopes.
- Export requires a fresh SIWE signature and produces a single-use, short-lived token delivered over HTTPS.
- Admin actions require SSO + hardware key (later) and are fully audited.
- Webhooks verify Discord Ed25519 signatures and Telegram secret tokens; reject otherwise. Discord gateway and Telegram long-poll modes avoid inbound webhooks entirely.

Details: [`05-WALLETS-AND-SECURITY.md`](05-WALLETS-AND-SECURITY.md).

---

## 13. Sequence: bot → engine

```
Discord interaction
  → verify signature (Ed25519)
  → ack (defer)
  → channel-kit: intent ("schedule", target, options)
  → API: POST /v1/jobs (channel token or linked user)
  → validate + preflight + persist
  → 201 { jobId, summary }
  → render job card in the original message
  → subscribe to job events → edit message / DM
```

The same `channel-kit` intent functions are used by Telegram; only renderers differ.
