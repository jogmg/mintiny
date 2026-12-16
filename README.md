# Mintiny

> Multi-surface NFT minting platform — web app, Discord bot, and Telegram bot sharing one mint engine and one job queue.

**Status:** Phase 0 (foundations) and Phase 1 (resolution & drop detail) are complete; Phase 2 (eligibility) and Phase 3 (mint engine) are partial. **Live:** [https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech](https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech) on the shared `agent-browser-1` machine; the existing agent-treasury stack keeps port `8080`. The deployed origin serves the web app, API, secure cookies, and an authenticated `/ws` gateway; every push to `main` deploys after CI.

Implemented today: SIWE auth, cloud MongoDB/Redis, the 12-chain registry (including Robinhood Chain, added 2026-12-08, and Arc, added 2026-12-16), the input/time parsers, OpenSea REST v2/HTML resolution plus the OpenSea OS2 timeline, SeaDrop/Scatter/Manifold/Zora/generic resolution, MongoDB/Redis caching, adapter health checks, the shareable drop page with countdown, SeaDrop/Scatter/OpenSea-SIWE eligibility with 50-wallet NDJSON bulk checks, quotes and execution for **SeaDrop and generic contracts** (simulation, gas/fee ceilings, price protection, vault and external-browser signing, receipts), local/AWS/GCP KMS for generated and imported wallets, and **vault key export/rotation** with fresh SIWE step-up, one-time no-store reveal links, and audit events.

Outstanding: `buildMint` for **OpenSea Drops, Scatter, Manifold, and Zora** (these resolve but cannot be quoted/minted yet), durable scheduling (Phase 4), Discord/Telegram commands, rate limits/abuse controls, and Phase 3 mainnet smoke tests. OpenSea signed/GTD eligibility parity is blocked on an entitled OpenSea account. See [`docs/08-ROADMAP.md`](docs/08-ROADMAP.md#0-status-at-a-glance) and [`docs/09-IMPLEMENTATION-PLAN.md`](docs/09-IMPLEMENTATION-PLAN.md#4-work-breakdown-structure).

---

## What we are building

Mintiny lets a user go from **a collection link to a confirmed mint** in three surfaces:

| Surface | What the user does |
| --- | --- |
| **Web** | Connect wallet → paste an OpenSea/collection/contract link → see full drop details, stages, price, and per-wallet eligibility → mint now or schedule. |
| **Discord** | `/drop <link>` → rich embed with stages and eligibility → buttons for **Mint now**, **Schedule**, **Check eligibility**. Wallet setup happens through a secure one-time link, never in chat. |
| **Telegram** | Same flows with inline keyboards, plus DM notifications when a scheduled mint fires or fails. |

All three surfaces read and write the **same account, the same wallets, and the same jobs**. A mint scheduled from Discord shows up on the web dashboard and reports back in the chat where it was created.

---

## Core capabilities (v1)

> Target v1 scope — see the status block above and [`docs/08-ROADMAP.md`](docs/08-ROADMAP.md#01-implemented-vs-outstanding-2026-12-08) for what is implemented today.

| Area | Capability |
| --- | --- |
| **Resolution** | Parse OpenSea collection/asset URLs, Scatter links, Zora links, and raw `0x…` contracts. Resolve collection metadata, chain, contract, supply, socials, and deployer. |
| **Drop detail** | Normalize stages across platforms: type (public / allowlist / signed / GTD / token-gated), price, currency, max per wallet, start/end, live status, countdown. |
| **Eligibility** | Per-wallet checks for merkle allowlists, OpenSea signed/GTD sessions (headless SIWE), Scatter lists, and token-gated hints. Plain-English reasons when not eligible. |
| **Mint engine** | Detect the mint path (OpenSea Drops/OS2, Seadrop v1/v2, Scatter, Manifold, Zora, generic ERC-721/1155), build the transaction, **simulate before sending**, estimate gas, sign, broadcast, confirm. |
| **Scheduling** | Fire at an exact time, or **the moment a drop opens** by polling a passing simulation. Server-side jobs survive restarts and run while the user is offline, provided the Mintiny worker is online (see [`docs/10-HOSTING-AND-URLS.md`](docs/10-HOSTING-AND-URLS.md)). |
| **Protection** | Price auto-lock and per-unit/total caps to stop bait-and-switch price raises. Balance/gas/eligibility preflight before a job is accepted. |
| **Wallets** | Generate vault wallets, import existing keys through a secure web flow, export at any time, multi-wallet fan-out, balance overview, optional disperse/collect. |
| **Operations** | Job timeline, per-wallet receipts with explorer links, retries with backoff, cancellation, notifications on every terminal state. |
| **Multi-chain** | Ethereum, Base, Polygon, Arbitrum, Optimism, Zora, BSC, Avalanche, Berachain, Ink, Robinhood Chain, Arc, plus a config-driven chain registry. |

---

## Architecture at a glance

```
        ┌──────────────┐   ┌──────────────┐   ┌───────────────┐
        │   Web app    │   │ Discord bot  │   │ Telegram bot  │
        │  Next.js 15  │   │  discord.js  │   │    grammY     │
        └──────┬───────┘   └──────┬───────┘   └──────┬────────┘
               └──────────────────┼──────────────────┘
                                  ▼
                       ┌────────────────────┐
                       │   API (NestJS)     │  REST + WebSocket
                       │ auth · collections │
                       │ wallets · mints    │
                       │ jobs · channels    │
                       └───────┬────────────┘
                 ┌─────────────┼─────────────────┐
                 ▼             ▼                 ▼
          ┌────────────┐ ┌────────────┐  ┌──────────────┐
          │  MongoDB   │ │ Redis +    │  │  KMS / key   │
          │ (Mongoose) │ │ BullMQ     │  │  encryption  │
          └────────────┘ └─────┬──────┘  └──────────────┘
                               ▼
                    ┌──────────────────────┐
                    │     Worker fleet     │
                    │ resolver · mint ·    │
                    │ scheduler · notifier │
                    └──────────┬───────────┘
                               ▼
                 ┌───────────────────────────┐
                 │ RPC pool · OpenSea API ·  │
                 │ Scatter API · chains      │
                 └───────────────────────────┘
```

Detailed design: [`docs/03-ARCHITECTURE.md`](docs/03-ARCHITECTURE.md).

**Current hosting:** Mintiny runs at `https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech` on the shared `agent-browser-1` machine (port `8090`; the existing agent-treasury stack stays on `8080`). Caddy is the single public origin for web, API, and WebSocket; MongoDB is a cloud instance supplied by `MONGODB_URI`; Discord uses the gateway and Telegram uses long polling, so no custom domain or inbound webhook is required. Every push to `main` deploys automatically after CI passes; the one-time setup is in [`docs/11-CI-CD.md`](docs/11-CI-CD.md). The Free plan pauses after 30 idle minutes; an external Cloudflare Worker wakes the machine every 30 minutes, so manual wakes are no longer needed, but scheduled mints remain best effort until the machine moves to an always-on plan. See also [`docs/10-HOSTING-AND-URLS.md`](docs/10-HOSTING-AND-URLS.md).

---

## Run it locally

MongoDB is not run locally. Point `MONGODB_URI` at a cloud MongoDB instance (Atlas or any managed replica set); Redis and an optional Anvil fork run in Docker. If `mongodb+srv` lookups time out on your network, set `DNS_SERVERS=1.1.1.1,8.8.8.8` (some routers/hotspots do not answer SRV/TXT queries).

```bash
Copy-Item .env.example .env      # PowerShell
# Edit .env and set MONGODB_URI to your cloud MongoDB connection string

docker compose -f infra/docker/docker-compose.yml up -d   # Redis (+ Anvil with --profile fork)
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- Web: `http://localhost:3000`
- API health: `http://localhost:4000/health`
- Worker queue round-trip: `pnpm --filter @mintiny/worker ping`

---

## Documentation map

| Doc | Purpose |
| --- | --- |
| [`docs/00-OVERVIEW.md`](docs/00-OVERVIEW.md) | Vision, personas, goals, non-goals, surface parity, glossary. |
| [`docs/01-REFERENCE-ANALYSIS.md`](docs/01-REFERENCE-ANALYSIS.md) | What we borrow, adapt, and avoid from `nft-mint-bot` and umi.bot, plus adjacent tools. |
| [`docs/02-PRD.md`](docs/02-PRD.md) | Requirements by area, user stories, bot commands, web routes, non-functional targets. |
| [`docs/03-ARCHITECTURE.md`](docs/03-ARCHITECTURE.md) | System design, monorepo layout, stack decisions, request flows, queues, deployment. |
| [`docs/04-MINT-ENGINE.md`](docs/04-MINT-ENGINE.md) | Adapter registry, eligibility resolvers, transaction pipeline, gas, price protection, scheduler state machine. |
| [`docs/05-WALLETS-AND-SECURITY.md`](docs/05-WALLETS-AND-SECURITY.md) | Custody models, key encryption, bot secure-input design, auth, threat model, compliance. |
| [`docs/06-DATA-MODEL-AND-API.md`](docs/06-DATA-MODEL-AND-API.md) | Database schema, Redis keys, REST/WS API, bot integration contracts. |
| [`docs/07-UX-FLOWS.md`](docs/07-UX-FLOWS.md) | Web wireframes, Discord/Telegram conversation flows, microcopy, states. |
| [`docs/08-ROADMAP.md`](docs/08-ROADMAP.md) | Phased delivery plan, estimates, risks, launch checklist, post-launch backlog. |
| [`docs/09-IMPLEMENTATION-PLAN.md`](docs/09-IMPLEMENTATION-PLAN.md) | Concrete bootstrap steps, work breakdown, env vars, test strategy, first PRs. |
| [`docs/10-HOSTING-AND-URLS.md`](docs/10-HOSTING-AND-URLS.md) | Running without a custom domain: Instabox public ports, single-origin reverse proxy, env-driven URLs, platform caveats. |
| [`docs/11-CI-CD.md`](docs/11-CI-CD.md) | Push-to-deploy pipeline: Instabox machine/secret setup, deploy script, health checks, rollback, and Free-plan caveats. |

---

## Recommended reading order

1. **Product** — `00-OVERVIEW` → `01-REFERENCE-ANALYSIS` → `02-PRD`
2. **Engineering** — `03-ARCHITECTURE` → `04-MINT-ENGINE` → `05-WALLETS-AND-SECURITY` → `06-DATA-MODEL-AND-API`
3. **Execution** — `07-UX-FLOWS` → `08-ROADMAP` → `09-IMPLEMENTATION-PLAN` → `10-HOSTING-AND-URLS` → `11-CI-CD`

---

## Non-negotiables

- **Simulate before send.** No transaction is broadcast without a passing `eth_call`, except in an explicitly labelled "skip simulation" power mode.
- **Keys never live in plaintext at rest.** Encryption at rest with envelope encryption; plaintext exists only in worker memory during a mint window.
- **No private keys in chat.** Discord and Telegram always direct key import through a short-lived, single-use HTTPS flow.
- **Price protection on by default** for scheduled and watch jobs.
- **One engine, three surfaces.** Channel code is presentation only; business logic lives in `packages/core`.

---

## Disclaimer

Minting bots interact with third-party platforms and smart contracts. Users are responsible for complying with platform terms, local laws, and for the contracts they choose to interact with. Mintiny does not guarantee a mint will succeed, be profitable, or avoid platform anti-automation measures.
