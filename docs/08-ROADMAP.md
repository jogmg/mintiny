# 08 — Roadmap

> A realistic path from repository to public beta, with exit criteria that prevent wishful "done".

---

## 0. Status at a glance

_Last updated: 2026-12-08._

Legend: ✅ done · ◐ partial / scaffolded · ⬜ not started.

| Phase | Status | Notes |
| --- | --- | --- |
| **Phase 0 — Foundations** | ✅ **Complete** | Monorepo, config, DB models/migrations, Redis/BullMQ, API shell, web shell, SIWE auth, chain registry, observability wiring, CI, the automated Instabox deploy pipeline, and a full `pnpm dev` run are implemented and verified against the cloud MongoDB. The deployed origin serves web, API, secure cookies, and an authenticated WebSocket gateway at `/ws`. The only open operational caveat is Free-plan scheduling, which is tracked under Phase 4. |
| **Phase 1 - Resolution & drop detail** | ✅ **Complete** | Input/time parsers, OpenSea REST v2/HTML fallback, Scatter/Manifold/Zora adapters, OS2/Drops timelines, SeaDrop/generic resolution, normalized models, MongoDB/Redis plus memory caching, adapter health checks, public share metadata, countdown UI, and degraded fallback are implemented and live-tested. A 20-collection OpenSea sweep passed against production with all 20 resolving and an uncached p95 of 2568 ms. |
| **Phase 2 — Eligibility** | ◐ **Partial** | SeaDrop Merkle allowlist resolution, Scatter live list checks, OpenSea SIWE, the 60-second cache, 20/50-wallet bulk checks with NDJSON progress, cache invalidation on stage refresh, and drop-detail UI are implemented. Exit validation is complete locally; five-drop OpenSea UI matching remains blocked by an entitled account. |
| **Phase 3 — Mint engine & mint-now** | ◐ **Partial** | Simulation, gas, price protection, single-use quotes, authenticated vault/external-wallet signing, AWS/GCP KMS providers, execution, bounded fan-out, receipt recovery, vault key export/rotation, and the web confirmation/receipt flow are implemented. `buildMint` now covers SeaDrop public/allowlist, generic contracts, OpenSea on-chain delegation, Scatter payload/`erc20s[]` parsing, Manifold claims, and Zora fixed-price 1155 collects. Quote/execute now carries `PreparedMint.approval` (exact-amount approve-then-mint, external wallets must approve first) and derives a server-side SeaDrop/OpenSea allowlist `PlatformSession`. Remaining: the authenticated OpenSea server-built mint, authenticated Scatter sessions, and live mainnet smoke tests. |
| **Phase 4 — Durable scheduling** | ◐ **Partial** | Jobs API, persisted job events with atomic sequence, validated transitions, free-plan active-job caps, BullMQ delayed enqueue, an atomic job claim/leader lock, an API dispatcher reusing the mint engine, at-mode prewarm (T-60s) and hot (T-2s) phases, open-mode (`watch`) polling with probe-then-fan-out and a watch-window deadline, a worker sweeper for phase re-enqueue/`HOST_OFFLINE` expiry, in-app notifications, WebSocket `Last-Event-ID` resume, and the jobs/notifications web UI with live updates are implemented. Remaining: non-in-app channels and restart/latency drills. |
| **Phase 5 — Discord bot** | ⬜ Not started | Scaffold only (idle without a token). |
| **Phase 6 — Telegram bot** | ⬜ Not started | Scaffold only (idle without a token). |
| **Phase 7 — Hardening & beta** | ⬜ Not started | |
| **Phase 8 — Post-beta** | ⬜ Not started | |

**Immediate next phase:** finish Phase 4 and close out Phase 3. The scheduler slice now has a jobs API, persisted events, delayed enqueue, an atomic claim/leader lock, an API dispatcher, at-mode T-60s prewarm and T-2s hot phases, open-mode (`watch`) polling with probe-then-fan-out, a worker sweeper, live `job.updated` WebSocket frames with `Last-Event-ID` resume, in-app notifications, and the jobs/notifications web UI; non-in-app channels remain. In parallel, add the authenticated OpenSea server-built mint path and run the mainnet smoke tests. The prepared-mint `approval` and a server-derived SeaDrop/OpenSea allowlist `PlatformSession` are already wired through quote/execute; authenticated Scatter sessions remain outstanding, and OpenSea signed/GTD eligibility parity remains blocked on an entitled account.

### 0.1 Implemented vs outstanding (2026-12-08)

**Implemented**
- **Foundations:** monorepo/CI, env validation, cloud MongoDB models + migrations, Redis/BullMQ ping, SIWE auth, health/RPC/adapter checks, single-origin Instabox deploy.
- **Chains:** 11 registered (Ethereum, Base, Polygon, Arbitrum, Optimism, Zora, BSC, Avalanche, Berachain, Ink, Robinhood Chain). Robinhood Chain (`4663`) added 2026-12-08.
- **Resolution:** OpenSea REST v2 + HTML fallback + OS2 timeline, SeaDrop reads, Scatter/Manifold/Zora resolution, generic probes, normalized stages, MongoDB/Redis caching, degrade labels, drop page, countdown, OG/share card.
- **Eligibility:** SeaDrop Merkle allowlist, Scatter invite lists, OpenSea SIWE session + authenticated eligibility, 60-second cache, 50-wallet bulk + NDJSON progress, eligibility UI. SeaDrop/Scatter verified; OpenSea UI parity still needs an entitled account.
- **Mint engine:** `buildMint` for SeaDrop public/allowlist, generic contracts, OpenSea on-chain delegation, Scatter server payloads/`erc20s[]`, Manifold claims, and Zora fixed-price 1155 collects; quote-time ERC-20 approval simulation + exact-amount approve-then-mint execution (external wallets approve before submitting), server-derived SeaDrop/OpenSea allowlist `PlatformSession` (5-minute cache); simulation gate, gas presets/fee ceiling, price protection, single-use quotes, vault and external-browser signing, bounded fan-out, receipts/recovery, burn-after-mint.
- **Wallets/KMS:** generate, import, list/update/delete, encrypted local envelope, AWS/GCP KMS, external-wallet verification, fresh-SIWE export with one-time no-store reveal links, key rotation, and audit events.
- **Web:** sign-in, resolve, drop detail, eligibility, quote/confirm, mint receipt.
- **Ops:** push-to-deploy, production Compose/Caddy, `/health`, authenticated `/ws` gateway.

**Outstanding**
| Item | Status | Notes |
| --- | --- | --- |
| OpenSea Drop `buildMint` | ◐ Partial | Re-resolves the collection on-chain and delegates to the SeaDrop builder, then the generic builder, matching the selected OS2 stage by type → index → first. Public and SeaDrop allowlist on-chain mints work, with a server-derived allowlist `PlatformSession`; the authenticated server-built mint calldata still depends on platform API support. |
| Scatter `buildMint` | ◐ Partial | Parses nested server `{ to, data, value }` payloads with `erc20s[]`/`approval`, validates calldata/value, rejects multiple distinct approvals, and falls back to a generic contract probe. Quote/execute now runs the prepared approval (external wallets must approve first), but the API still passes no authenticated Scatter session; live fixtures remain. |
| Manifold/Zora `buildMint` | ◐ Partial | Manifold reuses a persisted probe/signature and reads the claim ID from `drop.platformRef`; Zora re-reads the fixed-price strategy and mint fee, enforces the sale window, and includes the fee in value and quote price. Live fixture validation remains. |
| Durable scheduling (Phase 4) | ◐ Partial | Jobs API/repo with atomic event append, validated transitions, delayed BullMQ enqueue, an atomic claim/leader lock, an API dispatcher reusing the mint engine, at-mode T-60s prewarm and T-2s hot phases, open-mode (`watch`) polling with probe-then-fan-out and a watch-window deadline, a worker sweeper (phase re-enqueue + `HOST_OFFLINE` expiry), live `job.updated` frames with `Last-Event-ID` resume, in-app notifications with read state, and the jobs/notifications web UI are implemented. Non-in-app channels and restart/latency drills remain. |
| Discord/Telegram bots (Phases 5–6) | ⬜ Not started | Scaffolds only; no commands, linking, modals, or key-paste protection. |
| Rate limits/abuse controls | ◐ Partial | Wallet count quota is enforced; no global API/worker rate limiting or plan quotas. |
| Mainnet smoke tests | ⬜ Not started | Needs funded wallets and RPC endpoints; no testnet/fork E2E yet. |
| OpenSea signed/GTD parity | ◐ Partial | Implementation done; five-drop UI comparison blocked on an entitled account. |
| Arc chain | ⬜ Not registered | `RPC_ARC` is accepted by the env schema but Arc is not in the registry. |
| Observability end-to-end | ◐ Partial | Sentry/OTel wiring exists; trace-to-worker not verified. |

---

## 1. Delivery strategy

- **Vertical slices, not layers.** Each phase ships something a user can touch.
- **One platform deep before many platforms wide.** OpenSea Drops + Seadrop + generic contracts first; Scatter and others follow.
- **Testnet/fork first, mainnet with small amounts.** No phase exits without a real transaction on a test network and a fork.
- **Bot parity follows, not leads.** Web + API define the contract; bots are thin clients.

**Assumed team:** 2 engineers (1 full-stack/web3, 1 backend/infra), 1 part-time designer, 1 part-time QA/community. A solo builder should multiply durations by ~1.8.

**Total to public beta:** 10–12 weeks with the assumed team.

---

## 2. Phase plan

### Phase 0 — Foundations (Week 1)

**Deliverables**
- [x] Monorepo scaffold (pnpm + Turborepo), TypeScript strict, ESLint/Prettier, CI.
- [x] `packages/config` env schema; `.env.example`; `PUBLIC_ORIGIN`-derived URL helpers.
- [x] MongoDB 7 (cloud via `MONGODB_URI`) + Mongoose models/index migrations; Redis; Docker Compose for local Redis and Anvil.
- [x] API skeleton with `/health`, error envelope, request IDs, Pino logging.
- [x] Next.js app shell + design tokens (light/dark).
- [x] SIWE auth end-to-end (nonce → verify → JWT → `/auth/me`), with domain-bound nonce and secure cookies.
- [x] Chain registry (11 chains) with RPC health checks.
- [x] Sentry + OpenTelemetry wiring.
- [x] Instabox deploy pipeline: unified multi-target Dockerfile, production Compose with healthchecks, Caddy single-origin routing, `infra/scripts/deploy.sh`, and a GitHub Actions `deploy` workflow that runs after CI on `main`. See [`11-CI-CD.md`](11-CI-CD.md).
- [x] Provision the Instabox machine, publish port `8090`, add the production `.env` and `INSTABOX_API_KEY`, and run the first deploy. *(Live on the shared `agent-browser-1` machine at `https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech`; the existing agent-treasury stack keeps port `8080`. The deploy workflow has run successfully from GitHub Actions.)*

**Exit criteria**
- [x] `pnpm dev` starts web, API, worker, and bots; MongoDB comes from `MONGODB_URI` and Redis comes from the local Compose stack. *(Verified: web on :3000, API on :4000, worker running, bots idling without tokens.)*
- [x] A wallet can sign in and see its address in the app. *(Verified locally and again against the deployed origin with a nonce → sign → verify → `/v1/auth/me` smoke test, including session-address matching, secure host-only cookies, and logout invalidation; disconnect now clears both the wallet connection and the server session.)*
- [x] CI runs lint, typecheck, unit tests, and build on every PR. *(The Mongo migration/index check was intentionally moved out of CI to run against the cloud database in staging.)*
- [x] `/health` reports DB, Redis, and RPC status.
- [x] The deployed Instabox origin serves the web app, API, and WebSocket over one HTTPS host. *(Verified: `/`, `/app/drop`, `/api/health`, `/api/v1/collections/resolve`, and the full SIWE flow. The authenticated `/ws` gateway accepts a valid access-cookie session and closes missing, invalid, or revoked sessions with code `1008`.)*

**Phase 0 close-out**
1. ✅ Provision the Instabox machine, publish port `8090`, create `/data/mintiny/.env`, add the `INSTABOX_API_KEY` secret, and run the first deploy.
2. ✅ Verify the deployed origin serves `/`, `/api/v1/...`, `/ws`, and secure cookies. Web, API, resolve, the full SIWE flow (with secure host-only cookies), and the WebSocket gateway all pass.
3. ◐ Decide always-on vs best-effort hosting for scheduling (a Phase 4 dependency, not a Phase 0 blocker). The Free plan pauses after 30 idle minutes; an external Cloudflare Worker wakes `agent-browser-1` every 30 minutes, which covers most idle pauses but is not a hard guarantee for a specific mint time. Scheduling remains labelled best effort; move to Pro or a split always-on worker for reliable firing.

---

### Phase 1 — Resolution and drop detail (Weeks 2–3)

**Deliverables**
- [x] Input parser (all URL shapes + contract) with unit tests. *(`parseTarget` handles OpenSea collection/asset/item URLs, Scatter, Zora, Manifold, raw contracts, order-independent chain/quantity tails, and chain aliases.)*
- [x] Time parser (ISO, Unix seconds/ms, relative, `HH:MM` with IANA time zones) with unit tests. *(`parseTime` + `parseDuration` in `packages/core/src/time.ts`.)*
- [x] OpenSea REST v2 metadata + HTML fallback. *(`OpenSeaClient` with cache, chain aliases, and OG/contract HTML fallback.)*
- [x] `SeadropAdapter.fetchDrop` (public drop, allowlist root, mechanisms, supply). *(`getPublicDrop`, `getMintStats`, allowlist root, signers, token-gated tokens.)*
- [x] `OpenSeaDropsAdapter.fetchDrop` (timeline/stages; capability label; degraded mode). *(v2 `GET /drops/{slug}` with `X-API-KEY` maps OS2 stages to `NormalizedStage`; the adapter prefers matching drop stages, then SeaDrop, then generic. Capability is `best-effort`, and a missing key or empty stages degrade to the SeaDrop/generic path.)*
- [x] `GenericAdapter.fetchDrop` (mint function + price probes).
- [x] Normalized `Collection`/`Drop`/`Stage`; caching (MongoDB + Redis).
- [x] Web drop page with stages, supply, socials, deployer, countdown, share card. *Public route and OG metadata implemented; countdown implemented in the drop UI.*
- [x] `POST /collections/resolve` fast path + async fallback. *Redis and in-process memory fast path plus registry fallback labels.*
- [x] Adapter health checks and feature flags. *Cached adapter health reporting is exposed by `/api/health`; feature flags control OpenSea and Scatter adapters.*

**Progress (2026-12-06):** The complete resolution surface is implemented and live-tested. OpenSea OS2 timelines, Scatter/Manifold/Zora resolution, Redis/Mongo persistence, adapter health, countdown/share UX, and labelled degraded fallback are all present. The live 20-collection sweep passed, and uncached p95 was 2568 ms.

**Verified 20-collection set:** `boredapeyachtclub`, `mutant-ape-yacht-club`, `pudgypenguins`, `azuki`, `milady`, `clone-x`, `moonbirds`, `doodles-official`, `otherdeed`, `bored-ape-kennel-club`, `koi-no-yokan`, `beanzofficial`, `decentraland`, `the-sandbox-assets`, `onchainmonkey`, `parallel-alpha`, `cool-cats-nft`, `world-of-women-nft`, `renegade`, `azuki-elemental`.

**Exit criteria**
- 20 real OpenSea/Seadrop collections resolve with correct chain, contract, and stages.
- Cached resolve p95 < 800 ms; uncached p95 < 4 s.
- A degraded OpenSea API produces a labelled fallback, not a blank page.
- Share card has OG metadata and renders without auth.

---

### Phase 2 — Eligibility (Week 4)

**Deliverables**
- Merkle allowlist resolver (root, event, IPFS fetch, proof) with cache.
- OpenSea SIWE session service (nonce → sign → verify → refresh, pre-warm API).
- Authenticated eligibility resolver; terminal error mapping.
- Scatter eligible lists (adapter + display).
- Eligibility UI: per wallet, per stage, reasons, confidence.
- Bulk eligibility endpoint + progress events (50 wallets).
- Token-gated stages marked unverified with explanation.

**Progress (2026-12-07):** SeaDrop Merkle allowlist proof resolution, 60-second eligibility cache, authenticated/bulk API, drop-detail UI, Scatter invite-list checks, and the OpenSea SIWE session + authenticated eligibility path are implemented. Scatter stages are built from the live `eligible-invite-lists` endpoint, prices are converted from decimal `token_price`/`decimals` to wei, and `wallet_limit=4294967295` is treated as unlimited. OpenSea sessions use the exact `opensea.io` message, browser signing, a `read:eligibility` PAT, an encrypted Redis envelope, JWT refresh, and `stage_uuid` mapping. OpenSea provisions `read:eligibility` asynchronously for freshly verified wallets, so `createScopedToken` retries the transient `Requested scopes exceed account entitlement` rejection up to three times with backoff before surfacing `OPENSEA_ENTITLEMENT_REQUIRED`.

The bulk endpoint now supports 50 wallets, a deduplicated per-target loop, per-result isolation, Redis 60-second cache reuse, and NDJSON progress at `/v1/drops/:dropId/eligibility-stream`. Refreshing persisted drop stages invalidates matching eligibility cache keys. A 20-wallet unit test verifies 20 distinct results and 20 progress events.

**Production verification (2026-12-07):** Deployed `1fabc43` to `agent-browser-1`; `/api/health` reports Mongo, Redis, RPC, OpenSea, and Scatter all `ok`. A throwaway wallet completed Mintiny SIWE, then `POST /v1/opensea/session/challenge` reached OpenSea and `POST /v1/opensea/session/verify` returned `403 OPENSEA_ENTITLEMENT_REQUIRED` — the signed message was accepted, but PAT creation was rejected because the wallet is not entitled to `read:eligibility`. For Scatter, `tribe-of-girl` returned 6 public lists without a wallet and 8 lists with a random wallet, confirming `minterAddress` filtering works on live collections; expired collections such as `mezzanottes` can return every list, so ended lists are filtered and results stay best-effort. Scatter resolution built three stages with wei prices (`0.014 → 14000000000000000`, `0.01 → 10000000000000000`, `0.0075 → 7500000000000000`), and per-stage eligibility matched the persisted Scatter `raw.id` (whitelist ineligible, public and promotional stages eligible).

**Exit criteria**
- ✅ A known allowlisted wallet shows eligible with the correct price and max (SeaDrop; Scatter live filtering confirmed).
- ✅ A non-allowlisted wallet shows a clear reason and the public fallback (if any).
- ⏸ OpenSea signed/GTD eligibility matches the OpenSea UI on 5 sampled drops. Fresh wallets can now obtain `read:eligibility` after the transient entitlement retry, but validation against the OpenSea UI still needs an entitled OpenSea account.
- ✅ Bulk support reaches 50 wallets and the 20-wallet path has unit coverage for 20 distinct results and progress events. Production p95 for 20 wallets requires live RPC/OpenSea traffic and is retained as a post-blocker measurement.

---

### Phase 3 — Mint engine and mint-now (Weeks 5–6)

**Progress (2026-12-08):** Shared `PreparedMint` contracts and SeaDrop public/allowlist builders are implemented. `buildMint` now also covers OpenSea on-chain delegation, Scatter nested payloads with `erc20s[]`/`approval` parsing (and a generic fallback), Manifold claim probes, and Zora fixed-price 1155 collects. OpenSea re-resolves the collection and delegates to SeaDrop then generic, matching the selected OS2 stage by type, index, then first. Scatter validates calldata/value and rejects multiple distinct approvals. Manifold reuses a persisted probe when it carries a signature. Zora re-reads the strategy `sale()` and `mintFee()`, enforces the sale window, and charges `(pricePerToken + mintFee) × quantity`. The generic adapter synthesizes calldata for detected public mint signatures, uses the connected wallet for address-taking variants, and calculates native-currency value from the detected unit price. Unit coverage verifies quantity validation, calldata, wallet recipients, total value, and insufficient-funds explanations. Simulation and gas provide a mandatory pre-send `eth_call` gate, low/standard/fast presets, EIP-1559 and legacy pricing, timeout classification, and fee ceilings. Price protection provides auto-lock baselines, per-NFT and per-total caps, free-only enforcement, explicit off mode, and structured `PRICE_ABOVE_LIMIT` breaches. M-09 quotes have 60-second MongoDB/Redis expiry, mandatory simulation and gas estimation, and atomic single-use consumption. M-10 consumes quotes atomically, re-checks protection, re-simulates, signs with local encrypted vault wallets, supports bounded per-wallet fan-out with isolated results, broadcasts, and persists receipt/explorer metadata. Vault-wallet onboarding now generates or imports encrypted local wallets through authenticated owner-scoped APIs and the signed-in web wallet panel. The drop page now provides vault-wallet selection, staged quantity/protection controls, quote simulation, confirmation, broadcast, and live receipt refresh. A dedicated mint receipt route shows status, transaction, block, gas, explorer, and terminal error details. External wallet signing now verifies the broadcast transaction’s chain, sender, target, value, and calldata against the quote before recording an execution. AWS/GCP KMS covers generated and imported wallets, with AAD binding preserved on GCP, and OpenSea session envelopes use the same provider abstraction. `MINT_FEE_CEILING_WEI` is enforced during quote and execution gas estimation, and `burnAfterMint` wallets are deleted after a confirmed mint. Vault key export now requires a fresh SIWE step-up, issues a single-use two-minute reveal token, serves the key from a dedicated no-store page that clears after 60 seconds, and writes audit events; rotation re-encrypts under a new AAD version with a conditional version check.

**Deliverables**
- [x] `PreparedMint` builders for SeaDrop public/allowlist, generic contracts, OpenSea on-chain delegation, Scatter, Manifold, and Zora. *(Quote/execute now executes `PreparedMint.approval` and derives a server-side SeaDrop/OpenSea allowlist `PlatformSession`; the authenticated OpenSea server-built mint and authenticated Scatter sessions remain outstanding.)*
- [x] Simulation gate + error decoding (`explainError` per adapter). *(`simulateMintTransaction` performs `call` before `estimateGas` and classifies reverts, insufficient funds, and RPC failures.)*
- [x] Gas estimation, presets, EIP-1559 + legacy, per-chain config, fee ceilings. *(`estimateMintGas` supports low/standard/fast presets and aborts when a proposed fee exceeds `feeCeilingWei`.)*
- [x] Price protection (auto, max-unit, max-total, free, off).
- [x] Quote endpoint + single-use quotes.
- [x] Vault wallet generate/import (AES-GCM local, AWS/GCP KMS provider abstraction), fresh-SIWE key export with a one-time 60-second reveal page, versioned key rotation, audit events, and external browser signing.
- [x] Mint execution, external browser signing, bounded per-wallet fan-out, and receipt retrieval/recovery.
- [x] Web confirm flow, vault/external wallet selection, quote summary, and receipt page.
- ⬜ Mainnet smoke tests with small amounts on 3 chains.

**Exit criteria**
- End-to-end mint succeeds for: Seadrop public, Seadrop allowlist, OpenSea public, generic ERC-721 — on a testnet and at least one mainnet small mint.
- A forced revert never broadcasts a transaction.
- Price cap aborts before send; the user sees old/new price.
- KMS integration test proves a DB dump alone cannot decrypt a key.
- Exported key derives the same address.

---

### Phase 4 — Durable scheduling (Weeks 6–7)

**Progress (2026-12-13):** The scheduler slice is implemented. `apps/api/src/jobs` persists jobs and appends `JobEvent` rows in atomic `eventSeq` order, exposes create/list/get/cancel/retry endpoints, resolves the target stage and wallets, rejects external wallets (scheduling requires vault custody), and caps free-plan active jobs. `JobsQueue` adds delayed `job.schedule` entries plus `job.prewarm` at T-60s and `job.hot` at T-2s for `at` and future-start `open` jobs. The API-side `JobsDispatcher` claims each job atomically (`claimedBy` + a 15-minute `claimExpiresAt` lease) so duplicates and concurrent dispatchers cannot double-fire. Prewarm builds and stores quotes; hot refreshes them and moves the job to `hot`; fire reuses valid quotes and rebuilds expired ones before broadcasting. Open-mode (`watch`) jobs poll the probe wallet about twice a second (jittered) until the stage accepts a quote, then transition to `firing` and fan out the remaining wallets; `STAGE_NOT_OPEN` and closed-style reverts keep polling, transient errors back off, fatal errors stop, and the watch window ends with `DEADLINE_EXCEEDED`. `apps/worker/src/scheduler/sweeper.ts` restores the phases, skips live claims, includes `waiting` in recovery, and expires host-offline jobs with `HOST_OFFLINE` after a watch job's full window. `NotificationsService` emits live `job.updated` frames to each user's authenticated sockets and persists in-app notifications with read state; the job list/detail and notifications pages consume them with a polling fallback. The drop page now offers a **Schedule / watch** tab that creates `at` and `open` jobs from the resolved stage, with vault-wallet multi-select, quantity, gas, price protection, a run time or watch window, and an optional max price. The jobs list/detail pages merge live frames in place (instead of refetching on every frame), show connection state and watch deadlines, and keep resume replay.

**Deliverables**
- [x] Job schema, state machine, event log, transitions.
- [x] BullMQ delayed jobs + MongoDB sweeper + atomic claim/leader lock.
- [x] `at` mode: prewarm at T-60s, hot path at T-2s, fire with the prepared quotes. *(Opt-in quotes extended to survive the prewarm lead; the sweeper restores all three phases.)*
- [x] `open` mode: window resolution, coarse wait, simulation polling, probe-then-fan-out. *(Stage start drives prewarm/hot; otherwise the dispatcher polls about every 500 ms with jitter, backs off on transient errors, and fails with `DEADLINE_EXCEEDED` when the window elapses.)*
- ◐ Preflight (balance, gas, stage, eligibility) and job creation UX. *(Stage/wallet/chain/plan checks and the drop-page Schedule / watch panel are implemented; balance/gas/eligibility preflight remains.)*
- [x] Job list/detail UI with live WebSocket updates. *(List, detail, timeline, attempts, watch deadline/countdown, cancel/retry, connection indicators, live frame merging, and resume replay are implemented, with a polling fallback.)*
- [x] WebSocket resume: reconnect sends `lastEventId`, the gateway replays the owner's missed `JobEvent` rows.
- [x] Cancellation before firing; retry for retry-safe failures. *(Unit tested; zero-tx integration drill pending.)*
- ◐ Notification service. *(In-app delivery with per-user read state and live frames implemented; email/bot channels pending.)*

**Exit criteria**
- Restarting API/worker/Redis does not lose a due job.
- 100 jobs scheduled across 10 minutes all fire within ±2 s of target (testnet) on an always-on worker.
- Open-mode job mints within 2 s of the contract becoming callable.
- Cancellation before `firing` results in zero transactions.
- Price protection re-checks at T-30s and at build.

> Scheduling is only as reliable as the host. The free Instabox plan pauses on idle and caps each run, so long-lead jobs are best effort there. This deployment uses a Cloudflare Worker that wakes the machine every 30 minutes; that removes most idle pauses but cannot guarantee a specific mint second. Real scheduling requires a paid always-on machine or a separate always-on worker. See [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md#8-instabox-lifecycle-the-scheduling-caveat).

---

### Phase 5 — Discord bot (Weeks 7–8)

**Deliverables**
- discord.js app with slash command registration, gateway connection by default.
- Account linking (`/link`) and secure wallet import/export links.
- `/drop`, `/wallet`, `/mint`, `/schedule`, `/watch`, `/jobs`, `/job`, `/balance`, `/settings`, `/help`.
- Embeds, buttons, select menus, modals, ephemeral responses.
- Deferred acknowledgements, edit throttling, terminal receipts.
- Job event subscription and DM notifications.
- Key-paste detection and message deletion.

**Exit criteria**
- A brand-new Discord user links, creates a wallet, and schedules a mint without leaving Discord (except the secure link).
- Every command responds within 3 s (deferred where needed).
- Progress edits do not exceed 1/sec and never duplicate messages.
- A private key pasted in chat is deleted and never echoed.

---

### Phase 6 — Telegram bot (Weeks 8–9)

**Deliverables**
- grammY bot with long polling as the default; webhook adapter ready for a stable domain.
- Command parity with Discord, inline keyboards, deep-link onboarding.
- Bare-link auto-detection (`/drop` equivalent).
- Edit-in-place progress + DM receipts.
- Webhook secret verification path tested but disabled until a stable host exists.

**Exit criteria**
- Feature parity matrix from `02-PRD.md` §8 is green for Telegram.
- A drop link sent as a bare message renders the drop card.
- Notifications survive a bot restart (queued, not lost).

---

### Phase 7 — Hardening and beta (Weeks 9–11)

**Deliverables**
- Multi-wallet UI polish, plan quotas, rate limits, abuse controls.
- Instabox production deployment: single-origin Caddy, secure cookies, WalletConnect origin, bot modes.
- Observability dashboards, alerts, runbooks.
- Security review: authz, IDOR, SSRF, webhook verification, key handling.
- Load tests (500 concurrent jobs, 50-wallet bulk checks).
- Error-copy pass, accessibility audit, mobile pass.
- Legal pages (terms, privacy, risk disclosure), status page, support channel.
- On-call rotation and incident drills.
- Closed beta with 20–50 users; feedback loop.

**Exit criteria**
- Beta release checklist (below) complete.
- 7 consecutive days with > 97% job success on beta traffic from an always-on production worker.
- No P0/P1 security findings open.
- Rollback and incident runbooks tested.

---

### Phase 8 — Post-beta (Weeks 12+)

Prioritized by demand:

1. **More launchpads:** Mintify, Rarible, Hyperlaunch/Drip, Blever, LiquidFi, Poply.
2. **Wallet groups + disperse/collect + portfolio.**
3. **Latency:** RPC racing, pre-signed transactions, private mempool (Flashbots), flip-state triggers.
4. **Billing:** plans, quotas, Stripe/USDC, invoices.
5. **Teams:** shared workspaces, roles, audit exports.
6. **API + webhooks:** public keys, scoped access, HMAC events.
7. **Self-host distribution:** Docker images, Helm chart, docs.
8. **i18n:** Spanish, Portuguese, Indonesian, Vietnamese.
9. **Non-EVM research:** Solana first, then Sui/Aptos.

---

## 3. Timeline (Gantt-style)

```
Week   1  2  3  4  5  6  7  8  9 10 11 12
P0     ██
P1        ██████
P2              ████
P3                 ██████
P4                    ████
P5                       ████
P6                          ████
P7                             ██████
Beta                                ██
P8                                    ██→
```

Parallelizable from Phase 3 onward: a second engineer can start bot scaffolding against the API contract while the engine is finished.

---

## 4. Work breakdown by area

| Area | Key tasks |
| --- | --- |
| **Platform adapters** | parse, resolve, metadata, stages, eligibility, build, error decode, health check, fixtures |
| **Chain layer** | registry, RPC pool, gas oracle, nonce manager, simulation, receipts, explorer links |
| **Vault** | KMS providers, envelope encryption, import/export, rotation, burn-after-mint, audit |
| **Jobs** | schema, state machine, BullMQ, sweeper, hot path, cancellation, retry, events |
| **API** | auth, collections, wallets, quotes, mints, jobs, notifications, rate limits, OpenAPI |
| **Web** | design system, onboarding, dashboard, drop page, schedule sheet, jobs, wallets, settings, share cards |
| **Discord** | registration, linking, commands, components, modals, rendering, notifications |
| **Telegram** | webhook, commands, keyboards, deep links, rendering, notifications |
| **Infra** | Docker, CI/CD, migrations, secrets, observability, backups, runbooks |
| **Quality** | unit/integration/e2e/load, security review, accessibility, copy review |

---

## 5. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| OpenSea GraphQL changes break drops | High | High | Config hashes, health checks, degraded mode, on-chain fallback, alerting |
| Platform ToS or anti-bot action | Medium | High | Disclose risk, rate-limit, no captcha bypass, support direct-contract path |
| Key compromise | Low | Critical | Envelope encryption, KMS, decrypt window, audit, incident drills |
| Scheduler misses the open | Medium | High | Durable jobs, sweeper, prewarm, hot path, watch window, clock monitoring |
| Instabox Free pauses the machine | High | High | Paid always-on plan, separate always-on worker, or explicitly label scheduling best effort |
| Published hostname changes on machine recreation | Medium | Medium | All URLs derive from `PUBLIC_ORIGIN`; rebuild web, update WalletConnect/bot config, re-auth |
| RPC latency/outage at mint time | Medium | High | RPC pool, failover, health scores, per-chain tuning |
| Revert gas burn | Medium | Medium | Mandatory simulation, price protection, preflight |
| Scope creep across launchpads | High | Medium | Fixed v1 adapter list; demand-based post-beta |
| Solo-team underestimation | High | Medium | Phase exit criteria; cut P2 features rather than quality |
| Regulatory/legal exposure | Low–Medium | High | Legal review, disclaimers, geo controls, no profit promises |
| Support burden from beginners | Medium | Medium | Guided flows, explainable errors, docs, in-app help |

---

## 6. Beta launch checklist

**Product**
- [ ] Onboarding works on mobile and desktop.
- [ ] Every error state has a next action.
- [ ] Timezones render correctly for 5 sample zones.
- [ ] Share cards render on X/Discord/Telegram.
- [ ] Empty, loading, and degraded states reviewed.

**Engineering**
- [ ] Migrations/index changes run forward and are tested on a database snapshot.
- [ ] Jobs survive a rolling deploy and a Redis restart.
- [ ] Free-plan scheduling limits are visible in the UI, or the production worker is always on.
- [ ] Rate limits and quotas enforced in API and worker.
- [x] WebSocket reconnect resumes missed job events.
- [ ] Sentry noise < 50 events/day; alerts routed.

**Security**
- [ ] External security review or structured self-review completed.
- [ ] Key export, import, and burn-after-mint tested.
- [ ] Webhook signature rejection tested.
- [ ] Dependency audit and SBOM generated.
- [ ] Incident runbooks and on-call rotation live.

**Operations**
- [ ] Status page + support channel live.
- [ ] MongoDB backups and restore drill verified.
- [ ] Dashboards: job success, latency, queue depth, RPC health.
- [ ] Cost model reviewed (RPC, KMS, hosting, chat APIs).

**Legal**
- [ ] Terms, privacy, risk disclosure published.
- [ ] Data deletion and export flows work.
- [ ] Mintiny name and trademark check started; no production host is hardcoded.

---

## 7. Definition of done (per feature)

A feature is done when:

1. It works on web and the surfaces claimed in the parity matrix.
2. It has unit tests for logic and an integration test for the happy path.
3. It emits the expected events and appears in the job timeline.
4. It handles its top three failure modes with human-readable copy.
5. It is observable (logs + at least one metric).
6. It is documented in the relevant doc and changelog.
7. It passes accessibility and mobile checks (UI features).
8. It has a rollback plan (feature flag or migration strategy).

---

## 8. Post-launch metrics review cadence

- **Daily:** job success rate, failures by code, support tickets.
- **Weekly:** funnel conversion, retention, adapter health, latency percentiles.
- **Monthly:** cost per mint, plan conversion (when live), roadmap reprioritization.

---

## 9. What we will not do in the first year

- Custody user trading funds or operate a marketplace.
- Promise or optimize for profit; we optimize for successful mints.
- Build custom launchpad support without demonstrated demand.
- Support non-EVM chains before EVM depth is proven.
- Add a mobile native app before the responsive web + bots are excellent.
