# 00 — Product Overview

> Vision, users, goals, and the principles that constrain every design decision.

---

## 1. Vision

**From link to minted in under a minute — on the web, in Discord, or in Telegram.**

NFT drops are fragmented across launchpads, each with its own stage model, allowlist mechanics, and timezone. Collectors juggle links, calendar reminders, price surprises, and half a dozen bot commands. Existing tools are either powerful CLIs for one operator or closed web apps that demand custody of every key.

Mintiny makes minting **legible and safe for normal users**, while keeping the **speed and multi-wallet depth** that experienced minters need.

One account. One wallet vault. One job queue. Three surfaces that always agree.

---

## 2. Problem statement

| Pain | Today | Mintiny |
| --- | --- | --- |
| Drop details are scattered | Users open OpenSea, Discord, a calendar, and a block explorer side by side | One normalized drop card: stages, price, supply, timing, socials, contract |
| Eligibility is opaque | "You are not eligible" with no reason | Per-wallet eligibility with a plain-English explanation and the next open stage |
| Mint timing is stressful | Manual refreshing, missed opens, timezone mistakes | Server-side scheduled and mint-on-open jobs with countdowns and alerts |
| Bots are unfriendly | Raw command syntax, no previews, keys pasted into chat | Guided flows, buttons/modals, secure link-based wallet setup |
| Cross-device state is lost | Desktop bot only; no history | Web dashboard and chat share jobs, wallets, and receipts |
| Key handling is scary | Plaintext env vars, no export, no encryption story | Envelope encryption, export anytime, clear custody modes |

---

## 3. Personas

### P1 — The Collector ("Ada")
- 1–3 wallets, mints 2–5 drops a month, mostly from a phone or laptop.
- Wants: paste a link, understand the price and timing, click mint.
- Fears: signing something malicious, paying the wrong price, missing a drop.
- Success: mints without reading docs and without touching a CLI.

### P2 — The Active Minter ("Ben")
- 5–30 wallets, follows alpha channels, mints weekly, uses Discord daily.
- Wants: bulk eligibility checks, schedule at open, multi-wallet fan-out, fast feedback.
- Fears: wasted gas on reverts, one wallet failing the whole batch, missing the first block.
- Success: sets up a drop from Discord in under two minutes and watches receipts stream in.

### P3 — The Community Operator ("Cleo")
- Runs a 5k-member Discord/Telegram for a collection or alpha group.
- Wants: share a clean drop card, let members check eligibility and mint, see community stats.
- Fears: scams impersonating the project, support burden, members losing funds.
- Success: pins one message; members self-serve; support tickets drop.

### P4 — The Power User ("Dev")
- 50–300 wallets, runs their own RPCs, wants automation and exportability.
- Wants: wallet groups, disperse/collect, custom gas, raw calldata escape hatch, API access.
- Fears: lock-in and opaque fees.
- Success: uses the API/self-host path and trusts the engine enough to automate.

**v1 optimizes for P1 and P2.** P3 is served by shareable cards; P4 gets wallet export and a public API, with groups/disperse as fast-follow.

---

## 4. Jobs to be done

1. *When I see a drop link, I want to know what it costs, when it opens, and whether my wallet qualifies — without opening five tabs.*
2. *When a drop opens at 3 a.m., I want the mint to happen without me being awake.*
3. *When I have several wallets, I want to check and mint them together without losing track of which one failed.*
4. *When I'm in Discord, I want to act on a drop without leaving the app or pasting a private key.*
5. *When something goes wrong, I want a clear reason and a next step, not a raw revert string.*
6. *When I stop using the product, I want my keys and my history to leave with me.*

---

## 5. Goals and success metrics

### Product goals (first 90 days after beta)

| Goal | Metric | Target |
| --- | --- | --- |
| Fast comprehension | Time from pasted link → drop card rendered | p50 < 2 s, p95 < 4 s |
| Low-friction onboarding | New user → first successful mint | ≥ 40% within 24 h |
| Reliable scheduling | Scheduled jobs that execute without user online, on an always-on host | ≥ 97% |
| Mint responsiveness | First simulation pass → tx broadcast | p50 < 800 ms, p95 < 2 s |
| Safety | Mints broadcast without a passing simulation | 0 (outside explicit power mode) |
| Trust | Support tickets about "wrong price" | < 1% of mints |
| Retention | Week-4 retention of users who minted once | ≥ 25% |

### Engineering goals

- One canonical domain model consumed by all surfaces.
- 90%+ unit coverage on parsing, resolution, eligibility, and job state transitions.
- Every mint attempt auditable end-to-end (quote → simulation → send → receipt).
- No plaintext secret in logs, traces, queues, or database snapshots.

---

## 6. Non-goals (v1)

- Non-EVM chains (Solana, Sui, Aptos, Bitcoin). The domain model leaves room; the engine does not implement them yet.
- Marketplace trading, sniping, or flipping automation beyond minting.
- Fiat on-ramp or custody of user funds beyond gas/mint value in vault wallets.
- Guaranteed bypass of anti-bot systems, captchas, or platform rate limits.
- A public marketplace of strategies or copy-trading.
- Mobile native apps (responsive web + chat covers v1).
- Custom launchpad SDKs on demand (handled through the generic adapter, then promoted by demand).

---

## 7. Guiding principles

1. **Safety is a feature, not a setting.** Simulation, price caps, and balance checks are defaults. Risky modes are opt-in, labelled, and visually distinct.
2. **Progressive disclosure.** A beginner sees link → price → mint. A power user can expand stages, gas, wallet selection, and protection.
3. **Transparency.** Show estimated total cost (mint + gas + platform fees) before confirmation. No hidden spread.
4. **One engine, three surfaces.** Channels never reimplement business logic. If a capability exists on the web, it is an API call for the bots.
5. **Reversible by default.** Users can export keys, cancel jobs, and delete accounts. Vault keys are never hostage.
6. **Graceful degradation.** A missing OpenSea API key, a rate-limited resolver, or a stale GraphQL hash should downgrade to on-chain data or a clear "try again", never a blank screen.
7. **Explain the chain, don't hide it.** Show the chain, contract, function, and explorer link. Users should learn, not just click.

---

## 8. Surface parity

Legend: **●** full support · **◐** supported with a link-out or reduced UI · **—** not in v1

| Capability | Web | Discord | Telegram |
| --- | :--: | :-----: | :------: |
| Sign in | ● SIWE | ● account link code | ● account link code |
| Create / import vault wallet | ● | ◐ secure link | ◐ secure link |
| Connect external wallet (mint-now) | ● WalletConnect | — | — |
| Resolve drop + stages | ● | ● embed | ● message |
| Per-wallet eligibility | ● | ● | ● |
| Mint now | ● | ● | ● |
| Schedule at time | ● | ● modal | ● guided args |
| Mint when open | ● | ● | ● |
| Multi-wallet selection | ● | ● select menu | ● inline keyboard |
| Job list / cancel | ● | ● | ● |
| Live progress | ● WebSocket | ● edited message | ● edited message |
| Receipts + explorer links | ● | ● | ● |
| Balance overview | ● | ● | ● |
| Disperse / collect | ● | — | — |
| Wallet export | ● re-auth | ◐ secure link | ◐ secure link |
| Notifications | ● in-app/email | ● DM | ● DM |
| Shareable drop card | ● link | ● embed | ● forwarded message |

---

## 9. Glossary

| Term | Meaning |
| --- | --- |
| **Target** | User input describing what to mint: URL, slug, or contract address plus optional chain/quantity. |
| **Collection** | The NFT project (name, media, socials, contract, chain). |
| **Drop** | A mint campaign for a collection on a platform. |
| **Stage** | A phase of a drop with its own price, window, and access rule (public, allowlist, signed/GTD, token-gated). |
| **Platform adapter** | Code that knows how to resolve and mint for one launchpad or contract family. |
| **Quote** | A priced, simulated plan for a mint: stage, quantity, price, gas estimate, total, protection status. |
| **Vault wallet** | A wallet whose key is generated or imported and encrypted at rest by Mintiny. |
| **External wallet** | A wallet the user controls in their own wallet app; Mintiny never holds the key. |
| **Job** | A scheduled or watch-mode mint task persisted in the database. |
| **Mint attempt** | One wallet's execution of a job; may retry internally and produces at most one on-chain tx. |
| **Mint-on-open** | A job mode that waits for the contract/stage to become mintable by polling a passing simulation. |
| **Price protection** | A cap (auto-locked baseline or user-defined) that aborts a mint if the price rises. |
| **Preflight** | Balance, gas, eligibility, and approval checks run before a job is accepted. |
| **Pre-warm** | Authenticating/refreshing platform sessions before the critical mint moment. |
