# 10 — Hosting and URLs

> How Mintiny runs today without owning a domain: one Instabox machine, one published HTTPS port, one public origin.

This document is the deployment contract for the current phase. It covers the Instabox machine, the single-origin reverse proxy, every URL-bearing environment variable, auth/cookie implications, bot connection modes, and the free-plan limits that affect scheduled mints.

Related: [`03-ARCHITECTURE.md`](03-ARCHITECTURE.md) · [`05-WALLETS-AND-SECURITY.md`](05-WALLETS-AND-SECURITY.md) · [`09-IMPLEMENTATION-PLAN.md`](09-IMPLEMENTATION-PLAN.md) · [`11-CI-CD.md`](11-CI-CD.md)

---

## 1. Constraints and decisions

| Constraint | Decision |
| --- | --- |
| No custom domain yet | Use Instabox's published-port HTTPS URL. |
| Multiple services, one public entry | Run Caddy on the published port and route by path. |
| Cookie/SIWE/WebSocket safety | Serve web, API, and WebSocket from **one origin**. |
| Discord/Telegram without inbound webhooks | Discord gateway + Telegram long polling. |
| Database | MongoDB via `MONGODB_URI`; prefer Atlas so data survives machine recreation. |
| No hardcoded production host | Every absolute URL derives from `PUBLIC_ORIGIN`. |
| Free-plan sleeping | Treat long-lead scheduling as **best effort** on Free; use a paid always-on machine for real jobs. |

**Non-negotiable:** the browser must only ever talk to one hostname. Do not publish separate ports for web and API. Separate ports create different origins, which breaks `HttpOnly` cookies, SIWE domain checks, CORS, and WebSocket auth.

### 1.1 Current deployment

| Item | Value |
| --- | --- |
| Instabox machine | `agent-browser-1` (`m_agqvtg5gwokf3k7e5easq4hd5e`), shared with the existing agent-treasury stack |
| Mintiny host port | `8090` → Caddy `:8080` in the container |
| Public origin | `https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech` |
| Existing agent-treasury origin | `https://8080-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech` (unchanged) |
| Checkout | `/data/mintiny` |
| Production env | `/data/mintiny/.env` (mode `600`) |
| Deploy secret | `INSTABOX_API_KEY` GitHub Actions secret |
| Plan | Free: 4 vCPU / 8 GiB / 20 GiB, auto-suspends after 1800 idle seconds |
| Keepalive | External Cloudflare Worker wakes `agent-browser-1` every 30 minutes |

The first deploy and a GitHub Actions `workflow_dispatch` deploy both succeeded. `/`, `/app/drop`, `/api/health`, `/api/v1/collections/resolve`, and the full SIWE nonce → sign → verify → `/auth/me` flow were verified through the public origin. The auth cookies are `HttpOnly`, `Secure`, `SameSite=Lax`, and host-only. Health is `ok`: MongoDB, Redis, and every chain registered at verification time (ten) responded. Robinhood Chain was added on 2026-12-08 and Arc on 2026-12-16; both are health-checked on deploy. The machine's `.env` overrides the broken public defaults with `RPC_ETHEREUM=https://rpc.flashbots.net` and `RPC_POLYGON=https://polygon.drpc.org`. The `/ws` path reaches the authenticated WebSocket gateway: a valid access-cookie session receives a `ready` frame and answers `ping` with `pong`, while missing or invalid sessions close with `1008`. Production resolution of `koi-no-yokan` returned the OpenSea OS2 timeline with four stages, confirming `OPENSEA_API_KEY` is active.

---

## 2. Current topology

```
Browser / Discord / Telegram
        │
        │ HTTPS  https://<port>-<machine-id>.instabox.tech
        ▼
Instabox TLS proxy
        │  HTTP to the one published port
        ▼
┌──────────────────────────── Instabox machine ────────────────────────────┐
│                                                                          │
│  Caddy :8080  ← published as host :8090 on a shared machine              │
│    ├── /api/*       → api    :4000   (NestJS REST)                       │
│    ├── /ws*         → api    :4000   (WebSocket)                         │
│    ├── /webhooks/*  → api    :4000   (optional, once a stable host exists)│
│    └── /*           → web    :3000   (Next.js)                           │
│                                                                          │
│  worker (BullMQ) · Discord gateway · Telegram long-poll                  │
│  Redis (container)                                                       │
│  MongoDB → Atlas through MONGODB_URI (recommended)                       │
└──────────────────────────────────────────────────────────────────────────┘
```

Why one port:

- The session cookie is host-only and sent to the API without CORS.
- SIWE's `domain` and `uri` match what the user sees.
- The WebSocket upgrade goes through the same host and cookie policy.
- A future custom domain is an env change, not an application rewrite.

---

## 3. First deploy

Instabox's published-port URL is stable until the port is unpublished. The URL is **not** a secret and does not require DNS.

### 3.1 Create the machine and reserve the URL

```bash
# From the development machine
npx instabox@latest
instabox create --name mintiny
instabox ssh mintiny
```

Inside the machine:

```bash
# Persistent working directory
mkdir -p /data/mintiny
cd /data/mintiny
git clone <repository-url> .

# Publish the single entry point before the app is built.
# This only creates the URL; it does not start a server.
exit
instabox port publish mintiny 8090 --name mintiny-web
```

The command prints the public origin:

```text
https://8090-<machine-id>.instabox.tech/
```

Copy that hostname. It becomes `PUBLIC_ORIGIN` and `SIWE_DOMAIN` in the next step. If you unpublish and republish, the URL is normally retained; if the machine is deleted and recreated, the hostname changes.

On a machine that already hosts another stack on `8080`, leave that stack alone and publish `8090` for Mintiny. Set `MINTINY_HTTP_PORT=8090` in `.env`; Compose maps host `8090` to Caddy's internal `8080`. Both public URLs can coexist.

The GitHub Actions pipeline can bootstrap the checkout on the machine and deploy every push to `main`. The one-time machine, secret, and `.env` setup is in [`11-CI-CD.md`](11-CI-CD.md).

### 3.2 Configure the environment

Create `/data/mintiny/.env` on the machine. Never commit it.

```bash
NODE_ENV=production
PUBLIC_ORIGIN=https://8090-<machine-id>.instabox.tech
APP_URL=https://8090-<machine-id>.instabox.tech
API_URL=https://8090-<machine-id>.instabox.tech/api
SIWE_DOMAIN=8090-<machine-id>.instabox.tech
SIWE_URI=https://8090-<machine-id>.instabox.tech
CORS_ORIGIN=https://8090-<machine-id>.instabox.tech

# Browser-visible values. Rebuild the web image when these change.
NEXT_PUBLIC_ORIGIN=https://8090-<machine-id>.instabox.tech
NEXT_PUBLIC_API_URL=https://8090-<machine-id>.instabox.tech/api
NEXT_PUBLIC_WS_URL=wss://8090-<machine-id>.instabox.tech/ws

# Database and queue
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<db>?retryWrites=true&w=majority
MONGODB_DB=mintiny
REDIS_URL=redis://redis:6379

# Auth
JWT_SECRET=<32+ random bytes>
JWT_REFRESH_SECRET=<32+ random bytes>
COOKIE_SECURE=true
TRUST_PROXY=1

# Wallets
KMS_PROVIDER=local
MASTER_KEY=<32-byte base64, production secret>
WALLETCONNECT_PROJECT_ID=<project id>

# Set best_effort on Free; always_on only after disabling idle pause and max run.
SCHEDULER_HOST_MODE=always_on   # always_on | best_effort

# Bots
DISCORD_TOKEN=<token>
DISCORD_CLIENT_ID=<application id>
TELEGRAM_BOT_TOKEN=<token>
TELEGRAM_WEBHOOK_URL=          # empty forces long polling
```

Rules:

- `PUBLIC_ORIGIN` has **no trailing slash** and includes the scheme.
- `SIWE_DOMAIN` is host only: no scheme, no path. Omit `:443` because Instabox terminates HTTPS on 443.
- `SIWE_URI` is the exact URI string the client puts in the SIWE message. It must match `PUBLIC_ORIGIN`.
- `API_URL` is the public API **prefix**, not the versioned base. Clients call `${API_URL}/v1/...`.
- Use a secret manager or Instabox secrets for production values. Do not bake secrets into images.
- `NEXT_PUBLIC_*` values are readable by every visitor. Never put a secret there.

### 3.3 Start the stack

The production stack is [`infra/docker/docker-compose.prod.yml`](../infra/docker/docker-compose.prod.yml). Only Caddy publishes a port. All five application services build from the unified [`infra/docker/Dockerfile`](../infra/docker/Dockerfile) and share the same install/build layers:

| Service | Docker target | Notes |
| --- | --- | --- |
| `web` | `web` | Next.js on `:3000`; `NEXT_PUBLIC_*` build args. |
| `api` | `api` | NestJS on `:4000`; `/health` healthcheck. |
| `worker` | `worker` | BullMQ workers. |
| `discord` | `discord` | Gateway bot; idles without a token. |
| `telegram` | `telegram` | Long-polling bot; idles without a token. |
| `redis` | image | Internal only; AOF persistence and a healthcheck. |
| `caddy` | image | Public host `:8090` (Caddy listens on `:8080` in the container); routes `/`, `/api`, `/ws`. |

MongoDB is intentionally absent from every Compose file: all environments use an external cloud MongoDB supplied through `MONGODB_URI`. The development Compose file in [`09-IMPLEMENTATION-PLAN.md`](09-IMPLEMENTATION-PLAN.md#22-infradockerdocker-composeyml) runs only Redis and an optional Anvil.

`restart: unless-stopped` is set on every long-running service so a Docker or process restart recovers the stack. That does **not** make the free-plan machine always on.

The supported way to start or update the stack is the deploy script, which validates `.env`, builds sequentially, starts the stack, and waits for health:

```bash
cd /data/mintiny
DEPLOY_REF=origin/main bash infra/scripts/deploy.sh
```

On a normal push to `main`, GitHub Actions runs the same script automatically after CI passes. See [`11-CI-CD.md`](11-CI-CD.md) for the one-time machine/secret setup, manual deploys, and rollbacks.

### 3.4 Verify before inviting users

```bash
# Web shell
curl -I https://8090-<machine-id>.instabox.tech/

# API through the proxy (Caddy strips /api; Nest serves /v1)
curl -fsS https://8090-<machine-id>.instabox.tech/api/health

# WebSocket upgrade should reach Nest, not Next
curl -i -N \
  -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  https://8090-<machine-id>.instabox.tech/ws
```

Then test SIWE in a browser: connect, sign, confirm the cookie is `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain` attribute, then refresh the page and confirm the session survives.

---

## 4. Caddy: one origin, path routing

`infra/caddy/Caddyfile`:

```caddyfile
{
  auto_https off
  admin off
}

:8080 {
  encode zstd gzip

  # REST: public /api/v1/* -> Nest /v1/*
  handle_path /api/* {
    reverse_proxy api:4000 {
      header_up X-Forwarded-Proto https
    }
  }

  # WebSocket: keep /ws
  handle /ws* {
    reverse_proxy api:4000 {
      header_up X-Forwarded-Proto https
    }
  }

  # Only needed after bot webhooks are enabled.
  handle /webhooks/* {
    reverse_proxy api:4000 {
      header_up X-Forwarded-Proto https
    }
  }

  # Everything else is the Next.js app.
  handle {
    reverse_proxy web:3000 {
      header_up X-Forwarded-Proto https
    }
  }
}
```

Notes:

- `auto_https off` is required because TLS ends at the Instabox proxy. Caddy must not try to obtain a certificate for the Instabox hostname.
- `handle_path /api/*` **strips** `/api`. A request to `/api/v1/mints` reaches Nest as `/v1/mints`. Nest's global prefix is `/v1`, with `/health` and `/metrics` excluded from the prefix.
- `X-Forwarded-Proto https` is set explicitly. Instabox terminates TLS, so without it the app may see plain HTTP and refuse to issue secure cookies or build `https://` redirects.
- Caddy passes WebSocket upgrades without extra configuration.
- Do not route `/api` to Next.js "for convenience." One path owner avoids confusing 404s.
- If bot webhooks are off, remove `/webhooks/*`; it is not needed for Discord gateway or Telegram long polling.

### 4.1 API path contract

| Public URL | Reaches | Notes |
| --- | --- | --- |
| `https://<host>/` | Next.js `:3000` | App shell, pages, static assets |
| `https://<host>/api/v1/auth/nonce` | Nest `:4000/v1/auth/nonce` | REST |
| `https://<host>/api/health` | Nest `:4000/health` | Liveness/readiness |
| `https://<host>/ws` | Nest `:4000/ws` | WebSocket |
| `https://<host>/webhooks/...` | Nest `:4000/webhooks/...` | Optional, future |

If the API returns 404 for every endpoint, check that Caddy is stripping exactly `/api` and that Nest's global prefix is `/v1`—not `/api/v1` and `/v1` at the same time.

---

## 5. URL and environment contract

### 5.1 Canonical values

| Variable | Local | Instabox | Used by |
| --- | --- | --- | --- |
| `PUBLIC_ORIGIN` | `http://localhost:3000` | `https://8090-<id>.instabox.tech` | Canonical origin, links, share cards |
| `APP_URL` | `http://localhost:3000` | Same as `PUBLIC_ORIGIN` | Web redirects, email/import links |
| `API_URL` | `http://localhost:4000` | `${PUBLIC_ORIGIN}/api` | Clients append `/v1` |
| `SIWE_DOMAIN` | `localhost:3000` | `8090-<id>.instabox.tech` | EIP-4361 domain |
| `SIWE_URI` | `http://localhost:3000` | `${PUBLIC_ORIGIN}` | EIP-4361 URI |
| `CORS_ORIGIN` | `http://localhost:3000` | `${PUBLIC_ORIGIN}` | Browser API clients |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | `${PUBLIC_ORIGIN}/api` | Browser |
| `NEXT_PUBLIC_WS_URL` | `ws://localhost:4000/ws` | `wss://8090-<id>.instabox.tech/ws` | Browser |

Inside Compose the web service also receives `API_INTERNAL_URL=http://api:4000` (set directly in `docker-compose.prod.yml`, not in `.env`). Server components and route handlers prefer it so server-side drop resolution stays on the private Compose network instead of hairpinning back through the public Caddy origin. Browser code still uses `NEXT_PUBLIC_API_URL`.

Local development may use two ports with CORS. If you want local/production parity, run Caddy in front of the dev servers on `:8080` and point the local values at `http://localhost:8080`; the production contract is one origin.

Absolute URLs are built with a URL join helper, not string concatenation. Never produce `https://host//api` or drop the version segment.

### 5.2 Where each URL appears

- **SIWE message:** `domain = SIWE_DOMAIN`, `uri = SIWE_URI`.
- **Session cookie:** host-only, no `Domain`; `Secure` in production.
- **WalletConnect metadata:** `url = PUBLIC_ORIGIN`, icon URLs under `PUBLIC_ORIGIN`.
- **Secure wallet import/export:** `${PUBLIC_ORIGIN}/import/<token>`, `${PUBLIC_ORIGIN}/export/<token>`.
- **Share cards:** `${PUBLIC_ORIGIN}/s/<ref>`; Open Graph URLs use the same origin.
- **Bot links:** channel messages use `${PUBLIC_ORIGIN}/...`; never hardcode a host.
- **OpenSea SIWE:** independent of Mintiny's domain. It always signs for `opensea.io`.
- **Explorer links:** chain-specific and unrelated to `PUBLIC_ORIGIN`.

### 5.3 What changes when the machine changes

Recreating the machine gives a new published hostname. Then:

1. Update `PUBLIC_ORIGIN`, `APP_URL`, `API_URL`, `SIWE_DOMAIN`, `SIWE_URI`, `CORS_ORIGIN`.
2. Update `NEXT_PUBLIC_*` and rebuild the web image.
3. Update WalletConnect allowed origins/metadata if configured.
4. Invalidate old sessions; users sign in again because SIWE messages are domain-bound.
5. Re-check bot links and any queued notification templates.

This is why no production host may be hardcoded in source, tests, fixtures, or bot copy.

---

## 6. Web app details

### 6.1 SIWE

The server must reject a SIWE message whose `domain` is not exactly `SIWE_DOMAIN`, whose `uri` is not exactly `SIWE_URI`, whose nonce is unknown/used, or whose expiry has passed.

- Local: `SIWE_DOMAIN=localhost:3000` (include the port when it is not 443).
- Instabox: `SIWE_DOMAIN=8090-<id>.instabox.tech` (no scheme, no port).
- `SIWE_URI` keeps the scheme and no trailing slash.

Do not derive `SIWE_DOMAIN` from the `Host` header without validating it against an allowlist. A forged `Host` must not create a valid login domain.

### 6.2 Cookies

- Access and refresh cookies are `HttpOnly`, `Secure` in production, `SameSite=Lax`, `Path=/`, and host-only.
- Use `__Host-` prefixes only when the cookie is secure, path `/`, and has no `Domain` attribute.
- The Instabox proxy strips any `Domain` attribute and adds `Secure`. Still set the correct attributes in the app; do not depend on the proxy.
- Local HTTP development uses non-prefixed cookie names or `COOKIE_SECURE=false`; never ship that setting to production.

### 6.3 CORS and CSRF

Same-origin means the web app does not need cross-origin access. Keep CORS strict anyway:

- Allow only `CORS_ORIGIN`; never `*` with credentials.
- Allow the methods and headers actually used (`Authorization`, `Content-Type`, `Idempotency-Key`).
- Reject state-changing requests whose `Origin` is present and not `CORS_ORIGIN`.
- Rely on `SameSite=Lax` plus an origin check, not on CORS as CSRF protection.

### 6.4 CSP and third parties

The Content Security Policy must include the current origin explicitly:

```text
connect-src 'self' https://8090-<id>.instabox.tech wss://8090-<id>.instabox.tech
```

Avoid `*` and broad `https:`. WalletConnect, RPC endpoints, and analytics domains are added only when used. Because the hostname can change, generate the CSP from `PUBLIC_ORIGIN` rather than maintaining a literal in a template.

### 6.5 WalletConnect

- Set the WalletConnect/Reown project ID and add the current Instabox hostname to allowed origins.
- The dApp metadata `url` must be `PUBLIC_ORIGIN`; wallets display it during pairing.
- Some mobile wallets handle unusual hostnames poorly. Keep an injected-wallet path as the desktop fallback and test the return deep link on iOS and Android.
- The WalletConnect relay is outbound WebSocket traffic; it works behind Instabox without an inbound port.

### 6.6 Next.js build-time values

`NEXT_PUBLIC_*` values are inlined at build time. Changing the published hostname requires a web rebuild, not just a container restart. Prefer runtime config for server-rendered URLs and keep the public values limited to the API/WS endpoints.

---

## 7. Bots without a stable domain

### 7.1 Discord: gateway mode

- Use `discord.js` with the gateway WebSocket. The bot makes outbound connections; no public endpoint is required.
- Register slash commands globally through the REST API at deploy time.
- Interactions arrive over the gateway; there is no Ed25519 webhook verification path in this mode.
- If the machine sleeps, the bot disconnects. Discord will not run scheduled mints for you; the worker must be awake.
- When a stable domain exists, the HTTP interactions endpoint can be enabled at `POST /webhooks/discord` with Ed25519 verification. Keep gateway mode as the default until then.

Required env: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`. `DISCORD_GUILD_ID` is for development command registration only.

### 7.2 Telegram: long polling

- Use `grammY` with long polling; no public endpoint is required.
- Ensure no webhook is registered, otherwise Telegram refuses `getUpdates`:

```bash
curl -fsS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/deleteWebhook?drop_pending_updates=false"
```

- Keep `TELEGRAM_WEBHOOK_URL` empty in this mode.
- Telegram may redeliver updates after a restart; handlers must be idempotent by `update_id`.
- When a stable domain exists, set the webhook to `${PUBLIC_ORIGIN}/webhooks/telegram` and configure `secret_token`; verify `X-Telegram-Bot-Api-Secret-Token`.

### 7.3 What still needs a stable host

- Discord HTTP interactions and Telegram webhooks.
- OAuth callbacks, if added later.
- Any third-party service that requires a fixed callback URL.
- Public API consumers who pin a base URL.

Gateway and long polling deliberately avoid all of these for now.

---

## 8. Instabox lifecycle: the scheduling caveat

This is the most important operational constraint in the current phase.

### 8.1 Free plan behavior

| Behavior | Free plan |
| --- | --- |
| Machines | 1 |
| Size | 4 vCPU / 8 GiB |
| Disk | 20 GiB fixed |
| Egress | 100 GiB/month |
| Idle pause | Fixed at 30 minutes |
| Max run | Starts at 120 minutes; can grow with use up to 480 minutes per run |
| Max-run cooldown | 5–20 min after the first, 60–75 min after the second, 120–135 min after the third consecutive max-run pause |
| Disable idle pause | Not available |
| Unlimited max run | Not available |

A visit to the public URL wakes a machine that paused itself, but the request waits for the resume and may return `503` while waking. A machine paused by max-run enters a cooldown and refuses every wake path until it ends.

### 8.2 What this means for Mintiny

- A scheduled mint hours away will **not** fire if the machine is paused or in cooldown. The BullMQ delayed job is durable, but the process that would execute it is not running.
- Long-running bots disconnect when the machine pauses. Gateway reconnect and Telegram polling resume after a wake, but missed time is still missed.
- This deployment uses an external Cloudflare Worker that wakes `agent-browser-1` every 30 minutes. It prevents most idle pauses and removes the manual-wake step, but it is **not** a guarantee for a specific mint time: a job due between the last activity and the next wake can still miss. It also does not fix max-run pauses or cooldowns.
- Activity leases prevent idle pause but **do not** extend a free-plan max run.
- Expose the mode through `/api/health` as `scheduler.hostMode` and show it in the schedule UI. A `best_effort` job must carry a visible warning; a job that misses its window is `expired`, not successful.

### 8.3 Acceptable uses on Free

- Demos where the mint is scheduled inside the current run window.
- Mint-now flows while the machine is awake.
- Development and staging checks.
- A clearly labelled "best effort" scheduling mode that warns the user.

Do **not** sell or imply reliable scheduling on Free.

### 8.4 Recommended path for real scheduling

Pick one:

1. **Instabox paid plan (recommended for beta).**
   ```bash
   instabox auto-suspend mintiny 0   # disable idle pause (paid)
   instabox max-run mintiny -1       # unlimited run (paid)
   ```
   The Pro plan is $20/month plus usage and keeps the stack and bots online.

2. **Split the scheduler to an always-on host.**
   Keep web/API/bots on Instabox for the demo, but run the worker + scheduler on a small always-on VPS or container host. The worker needs outbound access to MongoDB, a Redis both hosts can reach (use managed Redis; a container on the sleeping machine is not enough), RPCs, and platform APIs. It does not need a public port. This preserves the no-domain constraint.

3. **Accept best effort with an external keepalive.**
   Keep everything on Free, run a Cloudflare Worker or cron that wakes the machine every 30 minutes, show a scheduling warning, and constrain the schedule horizon to the current run window. This removes the manual-wake step and is suitable for a demo, but it is still not a hard guarantee for a specific mint second.

---

## 9. Security on a public port

A public Instabox URL is reachable by anyone who has it. The URL is not an access control.

- Keep authentication and authorization in the app; do not rely on an obscure hostname.
- Rate-limit `/api/v1/auth/*`, resolve, eligibility, quote, and job creation at the API (and at the proxy/edge if it supports it).
- Do not expose Redis ports. Redis stays inside the Compose network; MongoDB is external over TLS.
- Keep `/metrics` private. If Caddy exposes it, require a bearer token or bind it to localhost.
- The API never logs request bodies containing wallet envelopes, cookies, signatures, or private keys.
- Use a least-privilege MongoDB user. A database dump must not be enough to decrypt wallet keys because key material is enveloped by KMS.
- If Atlas restricts network access by IP, include the Instabox machine's egress address and update it if the machine is recreated. Prefer a private endpoint or a tightly scoped access list over `0.0.0.0/0`.
- For a private demo, `instabox port publish mintiny 8090 --private` adds a token gate. It is awkward for bots and for sharing links, so use public plus app auth for beta.
- Instabox strips `Domain` from cookies and adds `Secure`. Still validate `Origin` for state-changing requests.

Client IP caveat: requests pass through the Instabox proxy and Caddy. Configure `TRUST_PROXY` for the actual hop count and verify `req.ip`; do not trust arbitrary `X-Forwarded-For` values. Prefer per-user and per-account rate limits over IP-only limits.

---

## 10. Future custom domain

When a domain is available, prefer moving the stack to an always-on host with Caddy-managed TLS. If the app stays on Instabox, put a reverse proxy on the domain in front of the published port:

```caddyfile
app.mintiny.example {
  reverse_proxy https://8090-<id>.instabox.tech {
    header_up Host {upstream_hostport}
  }
}
```

Instabox's proxy requires the upstream `Host` to be the published hostname, and it terminates TLS itself. Its documented caveats apply: the visitor IP and original host are not passed through by default, and absolute redirects can leak the Instabox hostname unless the app's canonical URL is configured.

Migration checklist:

1. Point DNS at the new proxy/host and issue a certificate.
2. Update `PUBLIC_ORIGIN`, `APP_URL`, `API_URL`, `SIWE_DOMAIN`, `SIWE_URI`, `CORS_ORIGIN`.
3. Update `NEXT_PUBLIC_*`, WalletConnect origins, and CSP; rebuild web.
4. Register Discord/Telegram webhooks and set their secrets. Switch off gateway/long-poll only after verification.
5. Update OAuth callbacks and any pinned API base URLs.
6. Invalidate sessions; users sign in again under the new SIWE domain.
7. Keep the old Instabox URL redirecting for a short window, then unpublish it.
8. Run the full smoke test: web, SIWE, API, WebSocket, bot command, scheduled job.

No application code should change in this migration. If it does, a hostname was hardcoded.

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `404 This URL is not published` | Port unpublished or wrong hostname | `instabox port ls mintiny`, republish `8090` |
| `502` from Instabox | Nothing listening on `8090`, or Caddy/upstream down | `docker compose ps`, `docker compose logs caddy`, start the stack |
| `503` from Instabox | Machine paused, stopped, or waking | Wait for resume; `instabox get agent-browser-1`; start/resume if manually stopped |
| `409 machine_cooldown` | Free-plan max-run cooldown | Wait for `cooldownUntil`, or move to a paid plan |
| API returns 404 for all routes | Prefix mismatch | Caddy strips `/api`; Nest serves `/v1` |
| Login cookie not set | Wrong `SIWE_DOMAIN`, proxy reports HTTP, or cookie attributes invalid | Check `PUBLIC_ORIGIN`, `SIWE_URI`, `X-Forwarded-Proto`, and browser cookie rules |
| WebSocket fails | `/ws` routed to Next.js or proxy not upgrading | Verify Caddy `/ws*` block and test with `curl` upgrade headers |
| WalletConnect pairing fails | Host not in allowed origins, or mobile wallet rejects the hostname | Add the Instabox host; test an injected wallet as fallback |
| Discord bot offline | Machine paused or token invalid | Check `instabox get`, bot logs, and gateway reconnect errors |
| Telegram `409 Conflict: webhook is active` | Webhook still registered | Call `deleteWebhook`; keep `TELEGRAM_WEBHOOK_URL` empty |
| Scheduled job did not fire | Machine asleep/cooldown, worker down, or clock drift | Check job events, worker logs, `instabox get`, and NTP |

---

## 12. Deployment checklist

- [x] Instabox machine created; repository on `/data`. *(Shared `agent-browser-1`, checkout at `/data/mintiny`.)*
- [x] Port `8090` published; `PUBLIC_ORIGIN` recorded. *(Existing `8080` stack left untouched.)*
- [x] `.env` on the machine, mode `600`, secrets not committed.
- [x] `INSTABOX_API_KEY` GitHub secret set; the workflow defaults to `agent-browser-1`.
- [~] The `deploy` workflow has run successfully on `main`; a rollback to an older SHA has not been tested yet.
- [x] `MONGODB_URI` points at Atlas or another reachable MongoDB; `MONGODB_DB=mintiny`; network access list includes the host.
- [x] Redis is internal; no public port.
- [x] Caddy routes `/api`, `/ws`, optional `/webhooks`, and `/`.
- [x] Caddy forces `X-Forwarded-Proto https`.
- [x] Web rebuilt with the current `NEXT_PUBLIC_*` values.
- [x] `https://<host>/api/health` returns healthy dependencies. *(MongoDB, Redis, and every chain registered at verification time respond; Ethereum and Polygon use the overrides above. Robinhood Chain and Arc were added after this check and report on the next deploy.)*
- [x] SIWE login works; cookie is `Secure`, `HttpOnly`, host-only. *(Production nonce → sign → verify → `/auth/me` verified; both auth cookies are `HttpOnly`, `Secure`, `SameSite=Lax`, and have no `Domain` attribute.)*
- [x] WebSocket connects through `/ws`. *(Authenticated gateway live: the access cookie or bearer token is validated, a `ready` frame is sent, and missing/invalid/revoked sessions close with `1008`.)*
- [ ] WalletConnect allowed origin updated. *(Injected-wallet flow is live; WalletConnect is not enabled yet.)*
- [x] Discord uses gateway mode; Telegram has no webhook registered. *(Both idle cleanly without tokens.)*
- [x] Paid plan has idle pause disabled and unlimited max run, **or** scheduling is labelled best effort. *(Free plan pauses after 30 idle minutes; an external Cloudflare Worker wakes the machine every 30 minutes, and the scheduler remains `best_effort`.)*
- [ ] MongoDB backups and a restore drill are scheduled.
- [ ] Uptime/health alert is configured.
- [x] No hardcoded production host remains in code, bot copy, fixtures, or docs.
