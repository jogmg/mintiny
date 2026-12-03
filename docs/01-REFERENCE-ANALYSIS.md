# 01 — Reference Analysis

> What we keep, what we change, and what we deliberately leave behind.

Two primary references informed this plan:

1. **`nft-mint-bot/`** (local, in this workspace) — a working single-operator Telegram bot + CLI with a strong universal mint engine.
2. **umi.bot** — a commercial web-based minting platform with excellent onboarding, wallet tooling, and launchpad coverage.

We also borrowed patterns from adjacent tools (Quasarr, Sensei) where they solve real problems.

---

## 1. `nft-mint-bot` — inventory

### 1.1 What it does well

| Strength | How it works | What we adopt |
| --- | --- | --- |
| **Universal mint detection** | Ordered probe of Seadrop v1/v2, OpenSea Drops (OS2), Scatter, then generic `mint`/`publicMint`/`claim` signatures via `eth_call` | Adapter registry with the same detection order, but typed and testable |
| **Simulate-first** | Every mint runs `provider.call` before broadcast; a reverting simulation never spends gas | Hard rule in the core pipeline; surfaced in UI as "Simulated ✓" |
| **Auto price + gas** | Reads on-chain price, `estimateGas` +20%, EIP-1559 with headroom, legacy fallback | Same defaults, exposed as gas presets; per-chain decimals handled |
| **Merkle allowlist resolution** | Reads `getAllowListMerkleRoot`, finds latest `AllowListUpdated` event, fetches tree JSON from IPFS/HTTPS, uses wallet proof | Same, with caching and a clear failure reason |
| **OpenSea signed/GTD** | Headless SIWE login → cached session → authenticated mint-build probe | Same, moved into a session service with refresh and pre-warm |
| **Scatter.art** | Public API resolves eligible lists, picks best, builds tx, handles ERC-20 approval | Same, plus typed price display |
| **Eligibility preview** | `/check` prints stages, price, supply, links, deployer, per-wallet eligibility | Becomes the drop detail page and the `Check eligibility` action |
| **Scheduled + snipe** | `/mintat` waits to a timestamp; `/mintopen` polls simulation until it passes | Becomes durable `at` and `open` jobs in BullMQ |
| **Price protection** | Auto-locks baseline; `max:price`, `max:free`, `max:0.05total`, `max:any`; aborts on raise | Same semantics, productized with clear UI and audit events |
| **Multi-wallet fan-out** | Independent nonce + simulation per wallet, max 5 parallel, partial success tolerated | Same, with per-wallet state and receipts |
| **Pre-warm sessions** | Refreshes SIWE/session during the wait so login is off the critical path | Same, scheduled at T-60s |
| **Time parsing** | ISO, unix s/ms, relative (`in 5m`), `HH:MM` next occurrence, timezone | Same formats plus IANA timezone per user |
| **Honest limits** | README documents unproven paths and fallbacks | We keep an explicit "supported / best-effort / unsupported" matrix in-product |

### 1.2 Structural observations

- The engine is **small and readable**: `mint.js` (single-target pipeline), `schedule.js` (wait + poll), plus one file per platform.
- `onEvent({stage, ...})` is a clean progress contract. We promote it to a typed event stream.
- `parse.js` → `resolve.js` → adapter is the right shape. We keep it and add `Collection`/`Drop`/`Stage` normalization.
- Errors are classified (`CLOSED_RE`, `FATAL_RE`, OpenSea terminal codes) to decide "keep polling" vs "stop". This taxonomy is important and under-documented; we formalize it.

### 1.3 Gaps relative to Mintiny

| Gap | Consequence | Mintiny fix |
| --- | --- | --- |
| Telegram + CLI only | No web UX, no visual drop detail | Next.js web app + shared API |
| Single operator (`ALLOWED_USER_IDS`) | Not multi-tenant | Accounts, SIWE, per-user isolation |
| Keys in env / plaintext `wallets.json` | High blast radius | Encrypted vault, KMS envelope, export flow |
| Jobs in memory | Restart loses schedules | MongoDB-backed jobs + BullMQ delays + sweeper |
| No database | No history, no receipts, no analytics | MongoDB + Mongoose, event log per job |
| No accounts or billing | Can't serve end users | Users, plans, quotas (billing later) |
| No observability | Debugging is log archaeology | Structured logs, traces, metrics, job timelines |
| Fragile OpenSea persisted-query hashes | Breaks silently on frontend redeploy | Hashes in config + health check + on-chain fallback |
| No fund management | Users must fund wallets elsewhere | Balance view, later disperse/collect |
| Minimal tests | Regressions in parsing/scheduling | Unit + Anvil-fork integration + e2e testnet |
| Terse chat-only copy | Steep learning curve | Guided flows, buttons, modals, previews |

---

## 2. umi.bot — observed product

### 2.1 Positioning

- Web-based, **nothing to install**, browser-first.
- "The ultimate minting bot" — multi-chain, launchpad coverage, fast minting, wallet tools.
- Claims 80,000+ tokens minted; built by the maker of Misei (SEI ecosystem).
- Subscription model with wallet quotas.

### 2.2 Feature inventory (from the public site and FAQ)

| Area | What umi offers | Relevant to us? |
| --- | --- | --- |
| **Minting** | OpenSea, Hyperlaunch (Drip), Blever, Scatter, Mintify, Ronin, Poply, Rarible, Puffles, LiquidFi, Transient, OddsLaunchpad | Yes — adapter roadmap; start with OpenSea/Seadrop/Scatter/generic |
| **Wallet generation** | Generate many wallets in-app ("12 wallets generated!") | Yes — vault wallet generator |
| **Wallet quotas** | 8 wallets/day plan, 75/week, 200/month | Yes — quota model for plans |
| **Bulk whitelist checking** | Check many wallets against a drop | Yes — core differentiator for us |
| **Disperse** | Fund many wallets in one action | Yes — v1.1 |
| **Portfolio / collect** | View and transfer NFTs, sweep | Yes — v1.1 |
| **Built-in RPC + proxy** | Low-latency minting without custom RPC | Yes — managed RPC pool; proxy later |
| **Browser-only workflow** | Paste launchpad link → pick wallets → options → schedule | Yes — this is the core web UX |
| **Dark mode** | Theme toggle | Yes — table stakes |
| **Key security** | Encrypted local sync + encrypted DB copy; temp mint storage encrypted with server secret and auto-deleted | Yes — replicate and improve transparency |
| **Custom launchpads** | Available on request | Later — generic adapter + demand-driven |
| **Direct contract minting** | Not supported (per FAQ), planned | We support it from day one (reference already does) |
| **Pricing** | $12/day, $59/week, $149/month; priority minting add-on | Reference for packaging, not a v1 requirement |
| **Community** | Discord + Twitter, support tickets | We should ship a support channel and status page |

### 2.3 UX lessons worth copying

1. **Four-step mental model:** paste link → pick wallets → set options → schedule. We should make this the spine of the web app and the bots.
2. **Tool-oriented navigation:** Mints / Wallets / Transfer / Portfolio. Clear nouns, no deep settings tree.
3. **"12 wallets generated" as a visual proof point** — show concrete artifacts, not abstract features.
4. **Wallet quotas are visible upfront** — pricing and limits are part of onboarding, not a surprise at mint time.
5. **"Nothing to install"** — reduce friction aggressively; web + chat covers everything.
6. **Simplified safety story** — two-layer encryption, temporary storage, staff cannot decrypt. We should publish a clearer, verifiable version of this (open docs, export anytime).

### 2.4 What we intentionally do differently

| umi | Mintiny |
| --- | --- |
| Closed-source, hosted-only | Self-host option and open core (planned) |
| Web only | Web + Discord + Telegram with shared state |
| No direct contract minting (at time of research) | First-class raw contract + generic adapter |
| Subscription-first | Free tier for checks/1 wallet; paid for scale (planned) |
| Opaque launchpad support | Public support matrix with "best-effort" labels |
| Custody-centric | Custody is a choice; external-wallet mint-now supported |

---

## 3. Adjacent references (patterns only)

| Source | Pattern | Use |
| --- | --- | --- |
| **Quasarr** | Desktop app with wallet groups, task lifecycle (`ready → simulating → sending → success`), per-wallet simulation table, AES-256-GCM local keys | Job timeline UI and per-wallet status table |
| **Quasarr** | Gas ceiling per task; EIP-1559 calculator | Gas presets + hard cap per job |
| **Sensei** | "Revert check" simulation loop, flip-state trigger, pending-block simulation, retry/spam modes | Mint-on-open detector; optional "flip state" trigger in v1.1 |
| **Mint-Bot docs (community)** | One task = one wallet; groups share gas; retries; send-after-mint to a destination wallet | Data model for `wallet_groups` and `auto_sweep` (v1.1) |
| **mixue97/nft-mint-bot** | Pre-encode calldata, pre-sign, multi-RPC racing, Flashbots protect | Latency roadmap: pre-signing, RPC racing, private mempool (later) |

---

## 4. Adopt / Adapt / Avoid

### Adopt (keep the good)

- Adapter-based mint detection and a single canonical pipeline.
- Simulate-before-send as a hard gate.
- Per-wallet eligibility with human-readable reasons.
- Durable scheduled + mint-on-open jobs with pre-warm.
- Price protection with auto-lock and caps.
- Multi-wallet fan-out with partial success.
- Structured progress events (`target`, `detected`, `gas`, `sent`, `done`, ...).
- Time parsing that accepts human input.
- Honest capability labelling.

### Adapt (change the shape)

- Telegram commands → **shared conversation service** consumed by Discord and Telegram.
- In-memory jobs → **MongoDB + BullMQ** with a sweeper and idempotency keys.
- Env private keys → **encrypted vault wallets** with export and custody modes.
- Single `onEvent` callback → **typed event bus** persisted per job and streamed over WebSocket.
- OpenSea hash overrides → **versioned adapter config** with health checks and fallback.
- `/check` text block → **normalized JSON** rendered by each surface.
- Auto-lock only at schedule time → **re-check at T-30s, build, and simulate**.

### Avoid (do not carry over)

- Plaintext keys in `.env` or `wallets.json` for a multi-user product.
- Global `ALLOWED_USER_IDS` as the only authorization model.
- In-memory-only jobs for anything a user schedules.
- Silent fallbacks that change which stage is minted (e.g., GTD → public) without telling the user.
- Unbounded polling with no deadline or backoff.
- Hardcoded frontend query hashes without a config/health escape hatch.
- A single global wallet list shared by all users.

---

## 5. Feature parity matrix

| Capability | nft-mint-bot | umi.bot | Mintiny v1 |
| --- | :--: | :--: | :--: |
| Web app | — | ● | ● |
| Telegram | ● | — | ● |
| Discord | — | community only | ● |
| OpenSea drops | ● | ● | ● |
| Seadrop v1/v2 | ● | ● | ● |
| Scatter | ● | ● | ● |
| Generic contract | ● | — | ● |
| Multi-chain | ● 13 chains | ● | ● 10+ |
| Per-wallet eligibility | ● | ● | ● |
| Bulk eligibility | ◐ text list | ● | ● |
| Mint now | ● | ● | ● |
| Schedule at time | ● | ● | ● |
| Mint on open | ● | ● | ● |
| Price protection | ● | ◐ | ● |
| Multi-wallet | ● | ● | ● |
| Wallet generation | — | ● | ● |
| Wallet import | ● env | ● | ● secure flow |
| Wallet export | — | ◐ | ● |
| Disperse / collect | — | ● | v1.1 |
| Portfolio | — | ● | v1.1 |
| Durable jobs | — | ● | ● |
| Accounts / multi-tenant | — | ● | ● |
| Receipts / history | ◐ | ● | ● |
| Public API | CLI | — | ● |
| Self-host | ● | — | ● |
| Direct contract mint | ● | — | ● |

---

## 6. Differentiators for Mintiny

1. **Tri-surface continuity** — start on web, monitor and cancel in Discord, receive the receipt in Telegram. Nobody else does this cleanly.
2. **Explainable eligibility** — not just "eligible", but *which stage, what price, why not, and what to do next*.
3. **Safety preflight** — balance, gas, approval, price, and simulation checks summarized before a job is accepted.
4. **No lock-in** — exportable keys, self-host path, public API, and an honest support matrix.
5. **Direct contract support** — the escape hatch power users need, with the same protection pipeline.
6. **Open capability ladder** — every adapter is labelled `verified`, `best-effort`, or `experimental` in the UI.

---

## 7. Source notes

- Reference bot inspected: `nft-mint-bot/src/{mint,parse,resolve,wallets,schedule,bot,chains,seadrop,scatter,opensea-drop,opensea-auth,allowlist,price}.js` and `README.md`.
- umi.bot pages reviewed: `/`, `/faq`, `/plans` (public marketing copy, December 2026).
- Adjacent tools reviewed at the pattern level only; no code copied.
- All third-party APIs and query hashes are subject to change; adapter health checks and fallbacks are mandatory.
