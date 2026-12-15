# 07 — UX Flows and Wireframes

> The product should feel obvious to a first-time collector and fast for someone minting from nine wallets while a drop counts down.

---

## 1. UX principles

1. **Link first.** The primary action is always "paste a link". Everything else is secondary.
2. **Show the money.** Price, gas, and total are visible before any confirm button.
3. **Explain eligibility.** Never leave the user with a bare "not eligible".
4. **One primary action per screen.** On a drop page, it's **Mint** (or **Schedule** if the stage is upcoming).
5. **No dead ends.** Every error includes a next step (top up, switch wallet, try the public stage, contact support).
6. **Chat is not a terminal.** Buttons, selects, and modals replace argument memorization.
7. **Reversible until broadcast.** Cancel is always visible before the transaction is sent.

---

## 2. Web sitemap

```
/                         Landing
/connect                  Wallet connect
/onboarding               Create wallet → Preferences → First drop
/app                      Dashboard
/app/drop/[ref]           Drop detail
/app/jobs                 Jobs
/app/jobs/[id]            Job detail
/app/wallets              Wallets
/app/activity             Mint history
/app/settings             Settings
/share/drop/[ref]         Public share card
/link/[code]              Consume chat link
/import/[token]           Secure key import
```

---

## 3. Web wireframes

### 3.1 Landing (`/`)

```
┌──────────────────────────────────────────────────────────────┐
│  Mintiny                          Docs  Pricing  [Sign in] │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│   Mint anything. From one link.                              │
│   Paste a drop, see every stage, mint now or schedule.       │
│   Web · Discord · Telegram — one account, one queue.         │
│                                                              │
│   ┌──────────────────────────────────────────────────┐       │
│   │ https://opensea.io/collection/…          [Check] │       │
│   └──────────────────────────────────────────────────┘       │
│                                                              │
│   Try: toadlings · 0x… on base · scatter.art/c/…             │
│                                                              │
│   [ See a live drop card ↓ ]                                 │
├──────────────────────────────────────────────────────────────┤
│   Drop card preview (real data, read-only)                   │
│   ┌────────┐  Toadlings                         ✔ verified  │
│   │ image  │  Base · 0xabc… · 4,210 / 10,000                 │
│   └────────┘  GTD   FREE    opens in 02:14:08               │
│               Public 0.0003 ETH · max 20 · opens 18:00       │
│               [ Mint ]  [ Schedule ]                         │
└──────────────────────────────────────────────────────────────┘
```

### 3.2 Onboarding (`/onboarding`)

```
Step 1 of 3 ── Create your mint wallet

  ● Vault wallet (recommended)
    Generated for you, encrypted, exportable anytime.
    Works with scheduled mints and bots.

  ○ Connect an external wallet
    You keep the key. Mint-now only; scheduled mints
    require the browser to be open.

  [ Create vault wallet ]        [ I already have one ]

  ─────────────────────────────────────────────
  Step 2: timezone + defaults
  Step 3: paste your first drop
```

### 3.3 Dashboard (`/app`)

```
┌───────────────┬──────────────────────────────────────────────┐
│ Mintiny     │  Good evening, Ada              [0x5e4b…]    │
│               │                                              │
│ ▸ Dashboard   │  ┌────────────┐ ┌────────────┐ ┌───────────┐ │
│   Drops       │  │ Active jobs│ │ Wallets    │ │ Minted    │ │
│   Jobs        │  │     2      │ │     3      │ │   14      │ │
│   Wallets     │  └────────────┘ └────────────┘ └───────────┘ │
│   Activity    │                                              │
│   Settings    │  Active jobs                                 │
│               │  ┌────────────────────────────────────────┐  │
│               │  │ 👀 Toadlings · public · opens 18:00    │  │
│               │  │    2 wallets · 0.0003 ETH · 02:14:08   │  │
│               │  └────────────────────────────────────────┘  │
│               │                                              │
│               │  Upcoming drops you checked                  │
│               │  [ card ] [ card ] [ card ]                  │
└───────────────┴──────────────────────────────────────────────┘
```

### 3.4 Drop detail (`/app/drop/[ref]`)

```
┌──────────────────────────────────────────────────────────────┐
│  ← Back                                        [Refresh]    │
│                                                              │
│  ┌──────────────┐   Toadlings                       ✔        │
│  │              │   Base · 0xabc…def · OpenSea              │
│  │    image     │   Website · X · Discord · Explorer         │
│  │              │   4,210 / 10,000 minted · deployer 0xc7…  │
│  └──────────────┘                                            │
│                                                              │
│  ┌───────────────────────────┐  ┌─────────────────────────┐  │
│  │ STAGES                    │  │ YOUR WALLETS            │  │
│  │                           │  │                         │  │
│  │ ● GTD c00l      FREE      │  │ ✅ 0x5e4b…  eligible     │  │
│  │   max 2 · opens 17:30     │  │    GTD · free · max 2    │  │
│  │                           │  │                         │  │
│  │ ○ Public   0.0003 ETH     │  │ ⚪ 0x91aa…  not eligible │  │
│  │   max 20 · opens 18:00    │  │    not in allowlist      │  │
│  │                           │  │                         │  │
│  │   Stage selector          │  │ [ Check all wallets ]    │  │
│  └───────────────────────────┘  └─────────────────────────┘  │
│                                                              │
│  Quantity  [−] 2 [+]     Max/wallet 2                        │
│  Protection: Auto-lock at 0.0003 ETH  ▾                      │
│  Gas: Standard ▾                                             │
│                                                              │
│  Estimated total: 0.00062 ETH   (mint 0.0006 + gas ~0.00002) │
│  Simulation: ✅ passes                                       │
│                                                              │
│  [        Mint now — 0.00062 ETH        ]  [ Schedule ]      │
└──────────────────────────────────────────────────────────────┘
```

Rules:
- If the selected stage is upcoming, the primary button becomes **Schedule for open** (watch) and the countdown is prominent.
- If the wallet is ineligible, the button is disabled with an explanation and a link to the next eligible stage.
- If the platform adapter is degraded, show a yellow banner and a "best-effort" label.
- The mobile layout collapses stages and wallets into tabs, with a sticky bottom action bar.

### 3.5 Schedule sheet

```
┌─────────────────────────────────────────────┐
│  Schedule mint                          ✕   │
│                                             │
│  Toadlings · Public                         │
│  Opens 3 Dec 2026, 18:00 GMT+1              │
│                                             │
│  When                                       │
│  ( ) At a specific time  [ 03/12 18:00 ]    │
│  (•) The moment it opens                    │
│                                             │
│  Wallets                                    │
│  [✓] 0x5e4b…  [✓] 0x91aa…  [ ] 0x77c…       │
│                                             │
│  Quantity per wallet   [ 1 ]                │
│  Max price             [ 0.0003 ] ETH  (auto)│
│  Gas                   [ Fast ▾ ]           │
│                                             │
│  ⚠ Scheduled mints sign server-side using   │
│    your vault wallet.                       │
│  ⚠ Jobs run only while Mintiny is online.   │
│    Current host: [Always on / Best effort]  │
│                                             │
│  [        Create job        ]               │
└─────────────────────────────────────────────┘
```

> **Implemented (web, 2026-12-13).** The drop page exposes this sheet as a
> **Schedule / watch** tab beside **Mint now**. It defaults to watch-on-open for
> upcoming stages and a set time otherwise, offers vault wallets on the drop's
> chain (external wallets are mint-now only), and supports quantity, gas preset,
> auto/free/off protection plus an optional max unit price, a run time within 30
> days, and a 1–60 minute watch window. The created-job summary links to the
> detail page, which shows the watch deadline.

### 3.6 Jobs (`/app/jobs`)

```
┌──────────────────────────────────────────────────────────────┐
│  Jobs                                      [ Active ] [ All ]│
│                                                              │
│  👀 job_8f2  Toadlings · watch · base                        │
│     2 wallets · 0.0003 ETH · opens in 02:14:08               │
│     [ View ] [ Cancel ]                                      │
│                                                              │
│  ✅ job_8e1  Another Drop · at · ethereum                     │
│     1 wallet · 0.05 ETH · finished 14:02                     │
│     [ Receipt ]                                              │
└──────────────────────────────────────────────────────────────┘
```

### 3.7 Job detail (`/app/jobs/[id]`)

```
job_8f2 · Toadlings · WATCH · base                  🟡 WAITING
──────────────────────────────────────────────────────────────
Target     0xabc…def       Stage  Public
Wallets    2               Qty    1 each
Price      max 0.0003 ETH  Gas    Fast
Opens      3 Dec, 18:00 GMT+1   (in 02:14:08)

Timeline
  17:59:02  warming   OpenSea session pre-warmed
  17:59:04  waiting   stage confirmed, price locked
  18:00:00  hot       entered hot window
  18:00:00  firing    simulation passed
  18:00:01  sent      0x5e4b… 0x9f1…
  18:00:04  done      2/2 success

Wallets
  ✅ 0x5e4b…  success  block 21884102  [explorer]
  ✅ 0x91aa…  success  block 21884102  [explorer]

[ Cancel ]  (disabled after firing)
```

> **Implemented (web, 2026-12-13).** The list merges live `job.updated` frames
> in place, offers Active/All filters, and shows a Live/Polling indicator with a
> fifteen-second fallback. Active open jobs show the watch deadline and countdown;
> cancel is optimistic. The detail page merges status frames, debounces a timeline
> refresh, replays missed events after `lastEventId`, and sends a retry to the new
> job's detail page.

### 3.8 Wallets (`/app/wallets`)

```
┌──────────────────────────────────────────────────────────────┐
│  Wallets                              [ + Generate ] [Import]│
│                                                              │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 0x5e4b…d635   main            vault · generated        │  │
│  │ Base 0.014 ETH · Ethereum 0.002 ETH · Polygon 0 POL    │  │
│  │ [ Export key ] [ Rename ] [ Delete ]                   │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 0x91aa…44c1   burner-2        vault · imported         │  │
│  │ Base 0.000 ETH  ⚠ needs gas                            │  │
│  │ [ Fund ] [ Export key ]                                │  │
│  └────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

Vault wallet cards expose **Export key** and **Rotate**. Export asks for a fresh
SIWE signature bound to that wallet, then opens `/export/<token>`: the key is shown
once, the response is `no-store`, and the page clears after 60 seconds or on
navigation. Rotate re-encrypts the same key under the next AAD version and asks for
confirmation; it does not change the wallet address or private key.

### 3.9 Activity (`/app/activity`)

A filterable table: date, drop, chain, wallet, quantity, price, status, tx. Export CSV.

---

## 4. Discord flows

### 4.1 First contact — `/start`

```
┌─ Mintiny ──────────────────────────────────────────┐
│  Welcome to Mintiny                                │
│                                                      │
│  Mint from Discord with one account across web,      │
│  Discord, and Telegram.                              │
│                                                      │
│  1. Link your account (takes 20 seconds)             │
│  2. Create or import a vault wallet                  │
│  3. Paste any drop link                              │
│                                                      │
│  [ Link account ] [ Open web ] [ Create wallet ]     │
│                                                      │
│  🔒 We never ask for a private key in chat.          │
└──────────────────────────────────────────────────────┘
```

### 4.2 Drop lookup — `/drop`

```
┌─ Toadlings  ✔ verified ──────────────────────────────┐
│  Base · 0xabc…def · OpenSea                          │
│  [image]  4,210 / 10,000 minted                      │
│  Website · X · Discord · Explorer                    │
│                                                      │
│  Stages                                              │
│  🎫 GTD c00l      FREE       max 2   opens 17:30     │
│  🌐 Public        0.0003 ETH max 20  opens 18:00     │
│                                                      │
│  Your wallets (1)                                    │
│  ✅ 0x5e4b…  eligible · GTD · free                    │
│                                                      │
│  [ Mint now ] [ Schedule ] [ Check eligibility ]     │
└──────────────────────────────────────────────────────┘
```

### 4.3 Mint confirmation (ephemeral)

```
┌─ Confirm mint ───────────────────────────────────────┐
│  Toadlings · Public · Base                           │
│  Wallet   0x5e4b…                                    │
│  Quantity 1                                          │
│  Price    0.0003 ETH                                 │
│  Est. gas 0.00002 ETH                                │
│  Total    0.00032 ETH                                │
│  Protection  auto-lock                               │
│  Simulation  ✅ passes                               │
│                                                      │
│  [ Confirm mint ]  [ Cancel ]        expires in 60s  │
└──────────────────────────────────────────────────────┘
```

### 4.4 Schedule modal

Fields: **When** (date/time or "at open"), **Quantity**, **Max price**, **Wallets** (multi-select). On submit:

```
┌─ Job scheduled ──────────────────────────────────────┐
│  🗓 job_8f2 · Toadlings · Public                     │
│  Base · 2 wallets · 1 each · max 0.0003 ETH          │
│  Opens in 02:14:08                                   │
│  ⚠ Runs while Mintiny is online. Host: best effort.  │
│                                                      │
│  [ View job ] [ Cancel job ] [ Add to calendar ]     │
└──────────────────────────────────────────────────────┘
```

### 4.5 Live progress

Edit the job message at most once per second:

```
👀 job_8f2 — waiting for open…
   18:00:00  simulation passed
   18:00:01  sent  0x5e4b… 0x9f1…
   18:00:04  done  2/2 success
```

On terminal state, send a separate receipt (so the edit history stays clean).

### 4.6 Key import refusal

If a message looks like a private key or a seed phrase:

```
⚠️ That looks like a private key or seed phrase. I deleted the message.
   Never share keys or seed phrases in chat. Use /wallet import for a secure link.
```

Delete the message if the bot has `Manage Messages`; otherwise warn visibly without echoing the content.

---

## 5. Telegram flows

### 5.1 `/start`

```
Mintiny

Mint anything from one link.
Choose an option below, or paste a drop link.

[ Open web ]   [ Create wallet ]
[ Link account ]  [ Help ]
```

### 5.2 Drop card

```
🖼 *Toadlings* ✔
Base · `0xabc…def` · OpenSea

📦 4,210 / 10,000 minted
🔗 Website · X · Discord

*Stages*
🎫 GTD c00l — FREE — max 2 — opens 17:30
🌐 Public — 0.0003 ETH — max 20 — opens 18:00

👛 Your wallets
✅ `0x5e4b…` eligible · GTD · free

[ Mint now ] [ Schedule ] [ Eligibility ]
```

### 5.3 Schedule via guided args

`/schedule in 30m | https://opensea.io/collection/toadlings`

Bot replies with a wallet selection keyboard, then a quantity keyboard, then a confirmation card. No need to memorize flags; flags remain supported for power users.

### 5.4 Notifications

- Job created → ephemeral confirmation.
- 5 minutes before → optional reminder.
- On fire → edit the job message.
- Terminal → DM + original chat receipt.
- Failure → DM with the reason and a **Retry** button when retry-safe.

---

## 6. Notification copy

| Event | Channel | Copy |
| --- | --- | --- |
| Job created | Origin | `🗓 Scheduled: Toadlings · Public · 2 wallets · opens in 2h 14m.` |
| Reminder | DM | `⏳ Toadlings opens in 5 minutes. 2 wallets ready, max 0.0003 ETH.` |
| Firing | Origin (edit) | `⚡ Toadlings is open — sending 2 transactions…` |
| Success | Origin + DM | `🎉 Minted 2/2 · Toadlings · 0.0006 ETH · [receipt]` |
| Partial | Origin + DM | `📊 1/2 minted · 1 wallet failed: insufficient funds · [details]` |
| Failure | Origin + DM | `❌ Mint failed: price raised to 0.001 ETH (your cap: 0.0003). No gas spent.` |
| Stage ended | DM | `⌛ Toadlings public stage ended before your job ran. [Find next drop]` |
| Wallet needs gas | In-app + DM | `⛽ 0x91aa… has 0.00001 ETH on Base — not enough for gas. [Fund wallet]` |

Tone: direct, specific, no hype. Always include the amount and the next action.

---

## 7. States and microcopy

| State | UI |
| --- | --- |
| Loading resolve | Skeleton card + "Reading drop…" |
| Cached/degraded | Yellow banner: "Showing cached data. OpenSea is slow right now." |
| Unsupported | "We can't read this launchpad yet. Paste the contract address or request support." |
| Wallet not connected | "Sign in to mint. Your keys stay yours." |
| Wrong chain | "This drop is on Base. Switch your wallet to Base to mint." |
| Simulation revert | "Simulation failed: this stage isn't open for your wallet yet. Try scheduling for open." |
| Insufficient funds | "You need about 0.00032 ETH on Base. Your wallet has 0.00001." |
| Price protection abort | "Price changed from 0.0003 to 0.001 ETH. We stopped before sending." |
| Rate limited | "OpenSea is rate-limiting us. Retrying in 8s…" |
| Job expired | "The watch window ended without a successful simulation. Last error: …" |
| Worker offline | "We couldn't run this job because Mintiny's worker was offline. No transaction was sent. Reschedule?" |

---

## 8. Accessibility and internationalization

- WCAG 2.1 AA: 4.5:1 contrast, focus rings, semantic landmarks, labels on every input.
- Drop cards use real `<img>` alt text from metadata; fall back to a generated gradient + collection initial.
- Progress is announced with `aria-live="polite"`; avoid announcing every polling tick.
- Reduced motion respected for countdown animations.
- All strings externalized (i18next) with ICU plurals; dates via `Intl.DateTimeFormat` using the user's IANA timezone.
- Keyboard: schedule modal traps focus, `Esc` closes, all buttons reachable.
- Chat: never rely on color alone; use emoji + text labels.

---

## 9. Empty states

| Screen | Empty state |
| --- | --- |
| Dashboard jobs | "No active jobs. Paste a drop link to get started." + input |
| Wallets | "No wallets yet. Generate one in 2 seconds." + **Generate** |
| Activity | "Your mints will appear here, with explorer links." |
| Eligibility | "No wallets selected. Pick at least one." |
| Notifications | "You're all caught up." |

---

## 10. Share card (`/share/drop/[ref]`)

Public, read-only, OG-image friendly:

```
Toadlings  ✔
Base · 4,210 / 10,000
GTD  FREE      opens 17:30
Public  0.0003 ETH · max 20 · opens 18:00
[ Mint on Mintiny → ]
```

- No wallet data is exposed.
- Includes `og:title`, `og:image` (collection image composited with price/stage), `og:description`.
- Bot `/drop` embeds reuse the same copy and image.
