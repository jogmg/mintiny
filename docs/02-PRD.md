# 02 — Product Requirements Document (PRD)

> Scope: v1 public beta. Requirements are numbered for traceability into the roadmap and tests.

---

## 1. Summary

Mintiny is a multi-tenant NFT minting platform with three surfaces (web, Discord, Telegram) backed by a shared account, wallet vault, and durable job queue. A user resolves a drop, checks eligibility, mints immediately, or schedules a mint that runs server-side.

**Primary platforms in v1:** OpenSea Drops (OS2), Seadrop v1/v2, Scatter.art, Manifold claims, Zora, and generic ERC-721/1155 contracts.

**Primary chains in v1:** Ethereum, Base, Polygon, Arbitrum, Optimism, Zora, BSC, Avalanche, Berachain, Ink, Robinhood Chain, Arc. Chain registry is config-driven so more can be added without code changes.

---

## 2. Actors

| Actor | Description |
| --- | --- |
| **Visitor** | Unauthenticated; can browse landing page and public drop cards. |
| **User** | Authenticated via wallet (SIWE) or linked chat account. Owns wallets and jobs. |
| **Operator** | Internal admin; can inspect jobs, disable adapters, replay failed notifications. |
| **Platform API** | OpenSea, Scatter, RPC providers; external dependencies. |
| **Chat platform** | Discord/Telegram; delivers interactions and messages. |

---

## 3. Functional requirements

### 3.1 Authentication and onboarding

| ID | Requirement |
| --- | --- |
| FR-AUTH-01 | A user can sign in on the web with an EVM wallet using Sign-In with Ethereum (EIP-4361). No email/password required. |
| FR-AUTH-02 | A signed-in user can link a Discord account and a Telegram account through a one-time code (TTL 10 min, single use, bound to the issuing surface). |
| FR-AUTH-03 | A chat-only user can create an account from the bot: the bot issues a secure onboarding link that completes SIWE or vault-wallet creation on the web. |
| FR-AUTH-04 | Sessions use short-lived access tokens and rotating refresh tokens; users can view and revoke active sessions. |
| FR-AUTH-05 | Account deletion removes personal data and revokes sessions. Vault wallets must be exported or explicitly abandoned before deletion. |
| FR-AUTH-06 | New users see a 3-step onboarding: connect → create/import wallet → resolve first drop. It can be skipped. |

**Acceptance criteria**
- A new user can go from landing page to a resolved drop in ≤ 90 seconds without documentation.
- Linking a Discord account from the web produces a confirmation DM in Discord within 5 seconds.
- An expired or reused link code returns a clear error and does not link.

---

### 3.2 Collection and drop resolution

| ID | Requirement |
| --- | --- |
| FR-RES-01 | Accept OpenSea collection URLs, OpenSea asset URLs, Scatter URLs, Zora collect URLs, Manifold claim URLs, and raw `0x…` addresses. |
| FR-RES-02 | For URLs, resolve the contract address, chain, and (when available) platform slug. |
| FR-RES-03 | Fetch and cache collection metadata: name, description, image, banner, verified status, total/max supply, socials, deployer. |
| FR-RES-04 | Detect the platform adapter and expose its capability level: `verified`, `best-effort`, or `experimental`. |
| FR-RES-05 | Normalize stages: index, type (`public`, `allowlist`, `signed`, `gtd`, `token-gated`, `unknown`), label, price + currency, max per wallet, start/end time, live status, supply, allowlist member count when available. |
| FR-RES-06 | If a stage time is unknown, show "not announced" rather than a fabricated time. |
| FR-RES-07 | Resolution failures return a human-readable reason and suggested next step (e.g., "contract not deployed yet", "unsupported platform", "paste the contract address"). |
| FR-RES-08 | Cached drop data has a TTL (metadata 10 min, stages 60 s) and a manual refresh action. |

**Acceptance criteria**
- Pasting `https://opensea.io/collection/<slug>` renders a drop card with name, image, chain, contract, supply, socials, and stages.
- If OpenSea API is unavailable, resolution falls back to HTML/on-chain data or returns a labelled degraded result within 8 seconds.
- A collection with no mint currently open still renders, with the next stage and countdown.
- Invalid input returns an inline error, never a blank page.

---

### 3.3 Eligibility

| ID | Requirement |
| --- | --- |
| FR-ELIG-01 | Check eligibility per wallet per stage for every supported mechanism. |
| FR-ELIG-02 | Merkle allowlist: read root, resolve allowlist URI, fetch tree, find wallet proof. |
| FR-ELIG-03 | OpenSea signed/GTD: establish a headless SIWE session per wallet; query the authenticated eligibility resolver. |
| FR-ELIG-04 | Scatter: query eligible mint lists; identify the cheapest eligible list. |
| FR-ELIG-05 | Token-gated stages that cannot be verified on-chain are marked `unverified` with an explanation and a link to the platform. |
| FR-ELIG-06 | Eligibility results include: eligible (yes/no/unknown), stage, price, max mintable, reason, checked-at, and confidence. |
| FR-ELIG-07 | Bulk check supports up to 50 wallets per request in v1, streamed via job events. |
| FR-ELIG-08 | Results are cached for 60 seconds per (wallet, drop) and invalidated on stage change. |

**Acceptance criteria**
- A wallet on a merkle allowlist shows `Eligible · Allowlist · 0.05 ETH · max 2`.
- A wallet not on the list shows `Not eligible · not in allowlist` and still shows the public stage if one exists.
- An OpenSea signed stage shows eligibility only after a successful SIWE session; failures are labelled, not hidden.
- Checking 20 wallets returns a per-wallet result even if some RPC calls fail.

---

### 3.4 Mint now

| ID | Requirement |
| --- | --- |
| FR-MINT-01 | Mint now produces a quote before sending: stage, quantity, unit price, total price, estimated gas, estimated total, protection status. |
| FR-MINT-02 | The user must explicitly confirm the quote (web: button; bots: confirm button or command flag). |
| FR-MINT-03 | Every mint is simulated with `eth_call` before broadcast. A revert blocks the send and shows the decoded reason. |
| FR-MINT-04 | Quantity respects stage max-per-wallet and remaining supply where readable. |
| FR-MINT-05 | Multi-wallet mints run with a configurable concurrency (default 5) and report per-wallet results. |
| FR-MINT-06 | On success, show tx hash, block, gas used, explorer link, and minted quantity. On failure, show a classified error and whether a retry is safe. |
| FR-MINT-07 | A mint cannot be submitted twice for the same (job, wallet, stage) due to idempotency guards. |
| FR-MINT-08 | A user can abort an in-flight mint before broadcast; after broadcast, the UI shows "sent — cannot cancel". |

**Acceptance criteria**
- A free public mint on a testnet completes end-to-end with a receipt.
- A simulated revert (e.g., wrong stage) produces `Simulation failed: <reason>` and no transaction.
- If the price changes between quote and send, the mint aborts when protection is on.
- One wallet failing in a 3-wallet batch does not prevent the other two from reporting.

---

### 3.5 Scheduling

| ID | Requirement |
| --- | --- |
| FR-SCHED-01 | A user can schedule a mint for a specific date/time with an IANA timezone. |
| FR-SCHED-02 | Accepted time inputs: ISO 8601, Unix seconds/milliseconds, relative (`in 5m`, `2h`), and `HH:MM` (next occurrence in the user's timezone). |
| FR-SCHED-03 | A scheduled job is persisted before confirmation is shown and survives process restarts. |
| FR-SCHED-04 | The scheduler re-validates the stage and price at T-30s and aborts on a price breach or ended stage. |
| FR-SCHED-05 | Users can edit quantity, wallets, and max price before the job enters the hot window; after that, only cancel. |
| FR-SCHED-06 | Jobs have explicit states: `queued`, `scheduled`, `warming`, `waiting`, `hot`, `firing`, `confirming`, `succeeded`, `partial`, `failed`, `cancelled`, `expired`. |
| FR-SCHED-07 | Every state transition is persisted with a timestamp and reason. |
| FR-SCHED-08 | A sweeper re-enqueues due jobs that were missed (worker crash, deploy, clock drift). |
| FR-SCHED-09 | Default maximum schedule horizon: 30 days. |
| FR-SCHED-10 | Scheduling reliability is tied to host uptime. The UI must show whether the worker is always-on or best effort, and warn before accepting a job that may outlive the current run window. |

**Acceptance criteria**
- Schedule a mint 5 minutes out; restart the API and worker; the job still fires on time.
- A job scheduled for a time already in the past is rejected at creation.
- Cancelling a job before `firing` prevents any transaction.
- If the stage ends before the scheduled time, the job fails with `stage_ended` and notifies the user.
- On a best-effort host, a job that cannot run while the worker is offline is marked `expired` with a host-offline reason, never reported as successful.

---

### 3.6 Mint on open ("watch")

| ID | Requirement |
| --- | --- |
| FR-OPEN-01 | A user can create a job that mints as soon as the drop/stage becomes mintable. |
| FR-OPEN-02 | If a known start time exists, the worker coarse-waits, pre-warms sessions at T-60s, then enters a hot path in the final 2 seconds. |
| FR-OPEN-03 | If no start time exists, the worker polls a passing simulation every 300–500 ms until the deadline. |
| FR-OPEN-04 | The first wallet is used as a probe; on success, remaining wallets fan out. |
| FR-OPEN-05 | Price protection auto-locks the initially detected price unless the user overrides it. |
| FR-OPEN-06 | The watch window defaults to 10 minutes after the scheduled open (configurable up to 60). |
| FR-OPEN-07 | Transient errors (RPC timeout, 429) are retried with exponential backoff and jitter; fatal errors stop immediately. |
| FR-OPEN-08 | The UI shows the targeted stage, price, and countdown before the job starts. |

**Acceptance criteria**
- On a test drop with a known start, the first broadcast occurs within 2 seconds of the start block.
- On a drop that opens late, the job keeps polling and mints when it opens.
- If the price is raised at open, the job aborts before broadcast and reports `price_protection`.
- A 429 from OpenSea triggers backoff and does not hot-loop.

---

### 3.7 Wallets

| ID | Requirement |
| --- | --- |
| FR-WAL-01 | A user can generate one or many vault wallets. |
| FR-WAL-02 | A user can import an existing private key or BIP-39 seed phrase (12–24 words, first default Ethereum account) through a secure web flow; seed phrases are derived locally in the browser and are never accepted in chat. |
| FR-WAL-03 | A user can export a vault wallet's private key after re-authentication (SIWE signature or fresh session + 2FA-equivalent). |
| FR-WAL-04 | Each wallet shows address, label, custody type, balance per chain (native + relevant ERC-20 for mint payment), and created date. |
| FR-WAL-05 | Wallets can be grouped and selected by group in mint/schedule flows (v1: flat selection; v1.1: groups). |
| FR-WAL-06 | Imported keys can be marked `burn_after_mint`: by default the key is kept as ephemeral storage for 24 hours after the last completed job/mint, then deleted (the user can instead choose immediate deletion after the confirmed mint; generated burn wallets delete immediately). The user is warned to export the key first. |
| FR-WAL-07 | Plans and wallet quotas are deferred; every account can create wallets without a product cap for now. |
| FR-WAL-08 | Address-only ("watch") wallets can be added for eligibility checks without signing capability. |

**Acceptance criteria**
- Generated wallet can receive funds and mint.
- Exported key produces the same address in an external wallet.
- Importing via chat is impossible; the bot refuses and offers a secure link.
- Deleting a wallet requires confirmation and does not delete historical mints.

---

### 3.8 Jobs, monitoring, and notifications

| ID | Requirement |
| --- | --- |
| FR-JOB-01 | A unified job list shows all jobs across surfaces with status, drop, chain, quantity, wallets, and next action time. |
| FR-JOB-02 | A job detail view shows a chronological event timeline and per-wallet attempt table. |
| FR-JOB-03 | Job progress streams live to the web via WebSocket; bots edit a single status message. |
| FR-JOB-04 | Terminal states trigger notifications on the surface where the job was created, plus in-app. |
| FR-JOB-05 | Users can cancel `queued`/`scheduled`/`waiting` jobs. Cancellation during `firing` is best-effort. |
| FR-JOB-06 | Users can retry failed attempts where the error is classified retry-safe. |
| FR-JOB-07 | Job retention: 90 days for events, mints retained indefinitely unless the user deletes them. |
| FR-JOB-08 | A daily summary notification is optional (mints, failures, upcoming drops). |

**Acceptance criteria**
- A job created in Discord appears on the web within 2 seconds.
- Job state changes render in the bot's edited message without duplicate messages.
- A completed job posts a receipt with a working explorer link.

---

### 3.9 Settings

| ID | Requirement |
| --- | --- |
| FR-SET-01 | Timezone (IANA), default chain, default quantity, default gas preset, default price protection. |
| FR-SET-02 | Notification preferences per surface (DM, in-app, email later). |
| FR-SET-03 | Security settings: active sessions, linked accounts, export history, delete account. |
| FR-SET-04 | Appearance: light/dark/system. |
| FR-SET-05 | API keys for programmatic access (v1.1). |

---

### 3.10 Operator/admin

| ID | Requirement |
| --- | --- |
| FR-ADM-01 | View job and mint attempts with filters; inspect error payloads (redacted). |
| FR-ADM-02 | Disable an adapter or chain via feature flag without deploy. |
| FR-ADM-03 | Replay failed notifications. |
| FR-ADM-04 | Set global rate limits and per-plan wallet quotas. |
| FR-ADM-05 | Immutable audit log for admin actions. |

---

## 4. Surface specifications

### 4.1 Web routes

| Route | Purpose |
| --- | --- |
| `/` | Landing: value prop, live demo card, CTA. |
| `/connect` | Wallet connect + SIWE. |
| `/onboarding` | 3-step setup (wallet → preferences → first drop). |
| `/app` | Dashboard: active jobs, next drops, wallet summary, recent activity. |
| `/app/drop/[ref]` | Drop detail (ref = `chain:address` or slug). |
| `/app/jobs` | Job list with filters. |
| `/app/jobs/[id]` | Job timeline, attempts, receipts. |
| `/app/wallets` | Wallet list, balances, generate/import/export. |
| `/app/activity` | Mint history and receipts. |
| `/app/settings` | Preferences, linked accounts, security. |
| `/share/drop/[ref]` | Public, read-only drop card (OG image, CTA to sign in). |
| `/link/[code]` | Consume a channel link code. |
| `/import/[token]` | Secure key import flow (single use, short TTL). |

### 4.2 Discord commands

| Command | Options | Behaviour |
| --- | --- | --- |
| `/start` | — | Onboarding card; buttons: **Create wallet**, **Link account**, **Open web**. |
| `/link` | — | Returns a one-time web link to link/complete the account. |
| `/wallet` | `action` (`list`/`create`/`import`/`export`), `label` | Lists wallets/balances; create in-bot; import/export via secure link. |
| `/drop` | `target`, `wallets` (optional) | Resolves and renders a drop embed with stage list and eligibility summary. |
| `/mint` | `target`, `quantity`, `wallet`, `max_price` | Quotes then confirms via button; executes immediately. |
| `/schedule` | `target`, `time`, `quantity`, `wallet`, `max_price` | Creates a scheduled job; returns job card. |
| `/watch` | `target`, `quantity`, `wallet`, `max_price` | Creates a mint-on-open job. |
| `/eligibility` | `target`, `wallet` | Per-wallet eligibility breakdown. |
| `/jobs` | — | List active/recent jobs with status buttons. |
| `/job` | `id` | Job detail + **Cancel**/**Retry** buttons. |
| `/balance` | `wallet` | Native balances across supported chains. |
| `/settings` | — | Timezone, defaults, notifications. |
| `/help` | — | Command reference and support link. |

**Interaction rules**
- Acknowledge every interaction within 3 seconds; defer if resolution takes longer.
- Use ephemeral messages for wallet operations and errors.
- All destructive actions require a confirm button with a 60-second expiry.
- Never request or accept a private key in a message. Detect key-like input and delete/warn.

### 4.3 Telegram commands

Mirror Discord with Telegram-native UI:

| Command | Behaviour |
| --- | --- |
| `/start` | Onboarding keyboard: **Open web**, **Create wallet**, **Paste drop link**. |
| `/wallet` | Inline keyboard: list, generate, import (secure link), export (secure link). |
| `/drop <target>` | Drop card with **Mint now**, **Schedule**, **Eligibility** buttons. |
| `/mint <target> [qty] [wallet] [max]` | Quote + confirm keyboard. |
| `/schedule <time> | <target> [options]` | Same `|` separator as the reference; returns job card. |
| `/watch <target> [options]` | Mint-on-open job. |
| `/jobs`, `/job <id>`, `/cancel <id>` | Job management. |
| `/balance`, `/settings`, `/help` | As above. |

**Telegram-specific**
- Auto-detect a bare drop URL/contract message and run `/drop`.
- Use inline keyboards for wallet and stage selection.
- Edit the original message for progress; send a separate receipt on completion.
- Respect `TIMEZONE` from settings, default to Telegram locale hint, fall back to UTC.

---

## 5. Non-functional requirements

| Area | Requirement |
| --- | --- |
| **Latency** | Drop resolution p95 ≤ 4 s (cached ≤ 800 ms). Quote p95 ≤ 3 s. Broadcast after simulation ≤ 2 s p95. |
| **Availability** | API 99.5% monthly target when deployed on an always-on host. The current Instabox Free deployment is explicitly best effort and is not covered by that target. |
| **Durability** | Jobs persisted before acknowledgement; at-least-once execution with idempotent attempts. |
| **Scale (v1)** | 10k registered users, 1k concurrent jobs, 50 wallets per bulk check, 5 concurrent mints per job by default. |
| **Security** | No plaintext keys at rest; secrets in KMS/secret manager; audit log for sensitive actions; OWASP ASVS L2. |
| **Privacy** | Collect minimum PII; allow export/deletion; no private key telemetry. |
| **Observability** | Structured logs with request/job IDs; traces across API → queue → worker → RPC; dashboards for job success rate and latency. |
| **Accessibility** | WCAG 2.1 AA for web; keyboard navigable; reduced-motion support. |
| **Compatibility** | Latest 2 versions of Chrome, Firefox, Safari, Edge; mobile responsive; Discord/Telegram latest clients. |
| **Deployment independence** | All absolute URLs derive from `PUBLIC_ORIGIN`; the app runs correctly on a bare host + published port (Instabox) and needs no custom domain. |
| **Localization** | English v1; all strings externalized for future translation. |
| **Recovery** | MongoDB continuous backups / point-in-time restore where available, RPO 5 min, RTO 1 h; job replay runbook. |

---

## 6. Metrics and analytics

**Funnel**
- Landing → connect → wallet created → drop resolved → quote → mint confirmed → mint success.
- Bot: command invoked → account linked → drop resolved → mint/schedule confirmed.

**Quality**
- Resolution success rate by platform.
- Simulation pass rate; revert reasons top 10.
- Job success / partial / failure rates by adapter and chain.
- Time-to-broadcast at open (p50/p95).
- Price-protection aborts.
- Notification delivery rate.

**Business (later)**
- Wallet quota utilization, plan conversion, retention, referrals.

All analytics events are privacy-preserving: no addresses in third-party analytics, or hash them with a rotating salt.

---

## 7. Release criteria (beta)

- [ ] All P0 requirements (auth, resolve, eligibility, mint now, schedule, watch, wallets, jobs) pass acceptance tests.
- [ ] End-to-end mint succeeds on at least three chains and four platforms on mainnet with small amounts.
- [ ] Security review completed: key handling, authz, webhook verification, rate limits.
- [ ] Load test: 500 concurrent jobs with no lost jobs and p95 latency within target.
- [ ] Runbooks for: stuck job, RPC outage, OpenSea API change, key compromise, failed deploy.
- [ ] Legal pages: terms, privacy, risk disclosure.
- [ ] Support channel + status page live.

---

## 8. Open questions / decisions log

| # | Question | Current decision | Revisit |
| --- | --- | --- | --- |
| Q1 | Default custody: vault vs external wallet? | Vault for bots/scheduling; external supported for mint-now | After beta feedback |
| Q2 | Free tier limits? | None for now: plans are deferred, so wallets and scheduled jobs are uncapped | Pricing phase |
| Q3 | Do we support OpenSea API keys per user? | Platform key in v1; user keys later for higher limits | When rate limits bite |
| Q4 | Multi-wallet default concurrency? | 5, configurable per plan | Load testing |
| Q5 | Do we expose a public REST API in v1? | Read-only + mint endpoints behind auth; documented | v1.1 |
| Q6 | How do we handle token-gated stages? | Mark unverified, link out; no on-chain guessing | Adapter-by-adapter |
| Q7 | Self-host from day one? | Docker Compose target documented, shipped in v1.1 | After beta |
| Q8 | Which private-mempool support? | Not in v1; RPC racing and Flashbots in latency phase | Post-beta |
