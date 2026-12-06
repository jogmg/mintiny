# 11 — CI/CD and Instabox deployment

> Push to `main` → CI passes → GitHub Actions deploys the new commit to the Instabox machine.

This document covers the automated deployment pipeline. It assumes the hosting model in [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md): one Instabox machine, one published HTTPS port, Caddy routing `/`, `/api`, and `/ws`, and cloud MongoDB through `MONGODB_URI`.

**Status:** deployed and verified. The workflow, deploy script, unified Docker build, and production Compose file are implemented. Mintiny runs on the shared `agent-browser-1` machine at `https://8090-agqvtg5gwokf3k7e5easq4hd5e.instabox.tech`; `/data/mintiny/.env` and the `INSTABOX_API_KEY` GitHub secret are in place, and both a CI-triggered deploy and a manual `workflow_dispatch` deploy have succeeded.

Related: [`08-ROADMAP.md`](08-ROADMAP.md) · [`09-IMPLEMENTATION-PLAN.md`](09-IMPLEMENTATION-PLAN.md) · [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md)

---

## 1. How a deploy works

```text
git push origin main
        │
        ▼
.github/workflows/ci.yml            lint · typecheck · test · build
        │ success on main
        ▼
.github/workflows/deploy.yml        wake machine · run deploy.sh over `instabox exec`
        │
        ▼
/data/mintiny/infra/scripts/deploy.sh
        │  validate .env → git fetch/checkout → docker compose build (sequentially)
        │  → docker compose up -d → wait for /api/health → prune
        ▼
Caddy :8080  →  web :3000 · api :4000 · worker · discord · telegram · redis
```

Two files do the work:

| File | Responsibility |
| --- | --- |
| [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) | Runs on the GitHub runner. Wakes the machine, bootstraps the checkout, starts the deploy as a background Instabox job, and follows its logs. |
| [`infra/scripts/deploy.sh`](../infra/scripts/deploy.sh) | Runs on the Instabox machine. Validates production env, checks out the exact commit, builds and starts the Compose stack, and waits for health. |

The build is defined once in [`infra/docker/Dockerfile`](../infra/docker/Dockerfile). Every service target (`api`, `web`, `worker`, `discord`, `telegram`) reuses the same install and build layers, so the monorepo is not built five times.

---

## 2. One-time setup

Do these once. Steps 1–4 happen on the machine; steps 5–6 happen in GitHub.

### 2.1 Create the machine and publish the port

```bash
npx instabox@latest login

# Dedicated machine (skip if you already have one, e.g. agent-browser-1):
instabox create --name mintiny

# Publish the Mintiny port on whichever machine you use:
instabox port publish agent-browser-1 8090 --name mintiny-web
```

The last command prints the public origin:

```text
https://8090-<machine-id>.instabox.tech/
```

Record it. It becomes `PUBLIC_ORIGIN`, `SIWE_DOMAIN`, and the `NEXT_PUBLIC_*` values. The URL is stable while the port stays published; deleting and recreating the machine changes it.

If the machine already hosts another stack on `8080`, keep it and publish `8090` for Mintiny. Add `MINTINY_HTTP_PORT=8090` to `.env`; Compose maps host `8090` to Caddy's internal `8080`. The deploy workflow defaults to the shared `agent-browser-1` machine; override it with the `INSTABOX_MACHINE` repository variable if needed.

### 2.2 Clone the repository

```bash
instabox exec agent-browser-1 -- bash -lc 'mkdir -p /data/mintiny && git clone https://github.com/jogmg/mintiny.git /data/mintiny'
```

The workflow can bootstrap an empty directory, but cloning first lets you create `.env` without a non-empty-directory conflict. The repository is public, so no clone credentials are needed. If it becomes private, add a deploy key or a token and change the clone URL in the workflow.

### 2.3 Create the production environment

Create `/data/mintiny/.env` with the values from [`10-HOSTING-AND-URLS.md` §3.2](10-HOSTING-AND-URLS.md#32-configure-the-environment), then lock it down:

```bash
chmod 600 /data/mintiny/.env
```

The deploy script refuses to continue unless these keys are present and non-empty:

```text
NODE_ENV PUBLIC_ORIGIN APP_URL API_URL SIWE_DOMAIN SIWE_URI CORS_ORIGIN
MONGODB_URI REDIS_URL JWT_SECRET JWT_REFRESH_SECRET MASTER_KEY
NEXT_PUBLIC_ORIGIN NEXT_PUBLIC_API_URL NEXT_PUBLIC_WS_URL
```

It also requires `NODE_ENV=production`, `COOKIE_SECURE=true`, and an `https://` `PUBLIC_ORIGIN`.

`OPENSEA_API_KEY` is optional. When set, the OpenSea adapter calls the v2 `/drops/{slug}` endpoint with `X-API-KEY` and returns the OS2 stage timeline (capability `best-effort`). Without a key the adapter skips the drop call and falls back to the SeaDrop and generic probes; resolution still works but stage detail is reduced.

`API_INTERNAL_URL` is not part of `.env`. Compose sets it to `http://api:4000` for the web service so server-rendered pages call the API over the private network.

Never commit this file. It is already in `.gitignore` and `.dockerignore`.

### 2.4 Check Docker on the machine

```bash
instabox exec agent-browser-1 -- bash -lc 'docker version && docker compose version'
```

The deploy script uses Docker Compose v2 and `curl`. Both are present on a standard Instabox Ubuntu machine.

### 2.5 Create the deploy API key

```bash
instabox keys create --name mintiny-deploy
```

Copy the printed `ibk_...` secret. It is shown once. The default scopes include `machines:read`, `machines:write`, and `machines:delete`, which is enough for `wake`, `start`, `exec`, and `jobs logs`.

### 2.6 Add the GitHub secret and optional variables

In **Settings → Secrets and variables → Actions**:

| Name | Kind | Required | Value |
| --- | --- | --- | --- |
| `INSTABOX_API_KEY` | Secret | Yes | The `ibk_...` key from §2.5. |
| `INSTABOX_MACHINE` | Variable | No | Machine name. Defaults to `agent-browser-1`. |
| `INSTABOX_DEPLOY_DIR` | Variable | No | Checkout path. Defaults to `/data/mintiny`. |

With `gh`:

```bash
gh secret set INSTABOX_API_KEY          # paste the ibk_... value
gh variable set INSTABOX_MACHINE --body agent-browser-1
```

If `INSTABOX_API_KEY` is missing, the deploy workflow exits successfully with a notice instead of failing every push. It is set for this repository; rotate it with `instabox keys create` + `gh secret set INSTABOX_API_KEY` (or the GitHub API) and revoke the old key.

### 2.7 First deploy

Run **Actions → deploy → Run workflow** on `main`. The first build is the slowest because there is no Docker layer cache; later deploys reuse the install and build layers.

Watch the same job locally if you prefer. `instabox exec` has a 60-second default and a 600-second maximum, so run the deploy as a background job on a cold machine:

```bash
instabox exec --background --json agent-browser-1 -- bash -lc 'cd /data/mintiny && DEPLOY_REF=origin/main bash infra/scripts/deploy.sh'
# prints {"jobId":"...","pid":...}
instabox jobs logs agent-browser-1 <job-id> -f
```

Then verify the public origin from §2.1:

```bash
curl -fsS https://8090-<machine-id>.instabox.tech/api/health
curl -I https://8090-<machine-id>.instabox.tech/
```

---

## 3. What the workflow does

`.github/workflows/deploy.yml`:

1. Triggers on `workflow_run` when the `ci` workflow completes on `main`, or on manual `workflow_dispatch`.
2. Skips non-successful CI runs.
3. Checks for `INSTABOX_API_KEY`. If missing, emits an `::notice::` and stops without failing.
4. Installs the Instabox CLI.
5. Resolves the commit to deploy: `workflow_run.head_sha` for automatic runs, `github.sha` for manual runs.
6. Brings the machine up: `wake` for a self-paused machine, `resume` for one paused by hand, and `start` for a stopped one, then verifies with a cheap `exec`. A max-run cooldown makes these fail with `409 machine_cooldown`; the deploy then stops with that error instead of starting a job.
7. Bootstraps the checkout if needed. It clones with `--no-checkout` into a temporary directory and moves `.git` into `DEPLOY_DIR`, so an existing `.env` does not block the clone.
8. Starts `deploy.sh` as an Instabox background job, then follows `instabox jobs logs -f` so the GitHub log contains the full build and exits with the job's status.

The background job matters: `instabox exec` has a default 60-second and maximum 600-second timeout, while a cold image build can take longer. `jobs logs -f` has no such limit.

### 3.1 What `deploy.sh` does

1. Checks `git`, `docker`, `docker compose`, and `curl`.
2. Validates `/data/mintiny/.env` (required keys, `NODE_ENV=production`, `COOKIE_SECURE=true`, MongoDB URI scheme, HTTPS origin).
3. Fetches `origin` and checks out `DEPLOY_REF` in detached HEAD. Tracked files are reset; untracked files such as `.env` are left alone.
4. Validates the Compose file with `docker compose config`.
5. Builds `api`, `web`, `worker`, `discord`, and `telegram` one at a time. Sequential builds avoid memory pressure on the 4 vCPU / 8 GiB Free machine and still share layers through the unified Dockerfile.
6. Runs `docker compose up -d --remove-orphans`.
7. Polls `http://127.0.0.1:8090/api/health` for up to 300 seconds. On failure it prints `compose ps` and the last 200 log lines, then exits non-zero.
8. Prunes dangling images and caps the build cache at 4 GB so the next deploy stays fast without filling the 20 GiB disk.

It deliberately does **not** run database migrations. Run them as a separate, deliberate step when a release includes one.

---

## 4. Manual deploys, rollbacks, and operations

### 4.1 Deploy a specific commit or branch

```bash
instabox exec --background --json agent-browser-1 -- bash -lc 'cd /data/mintiny && DEPLOY_REF=<sha-or-origin/main> bash infra/scripts/deploy.sh'
instabox jobs logs agent-browser-1 <job-id> -f
```

The script always checks out exactly `DEPLOY_REF`, so a rollback is the same command with an older commit SHA.

### 4.2 Follow logs

```bash
instabox exec agent-browser-1 -- bash -lc 'cd /data/mintiny && docker compose --env-file .env -f infra/docker/docker-compose.prod.yml logs -f --tail=100 api'
```

### 4.3 Restart without rebuilding

```bash
instabox exec agent-browser-1 -- bash -lc 'cd /data/mintiny && docker compose --env-file .env -f infra/docker/docker-compose.prod.yml restart api worker'
```

### 4.4 Change a public URL or `NEXT_PUBLIC_*` value

1. Edit `/data/mintiny/.env`.
2. Re-run the deploy. `NEXT_PUBLIC_*` values are baked into the web bundle at build time, so a restart is not enough.

### 4.5 Database migrations

Migrations are not automatic. From a machine that can reach the cloud MongoDB:

```bash
MONGODB_URI='...' pnpm db:migrate
```

Take a backup first. See [`10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md#9-security-on-a-public-port).

---

## 5. Free-plan caveats

The deploy pipeline does not change the Instabox Free lifecycle limits:

- The machine pauses after 30 idle minutes. The deploy workflow brings it back before deploying, which adds up to ~45 seconds to a deploy.
- A max-run pause enters a cooldown that `wake` cannot bypass. A deploy can fail with `409 machine_cooldown`; wait for `cooldownUntil`.
- The first build on a cold machine is slow. Later builds reuse layers and are much faster.
- A scheduled mint still does not fire while the machine is paused or in cooldown. Deployment reliability is not scheduling reliability. See [`10-HOSTING-AND-URLS.md` §8](10-HOSTING-AND-URLS.md#8-instabox-lifecycle-the-scheduling-caveat).

---

## 6. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Deploy workflow says `INSTABOX_API_KEY is not set` | Secret missing | Add the secret (§2.6). |
| `machine not found` | Wrong machine name | Set the `INSTABOX_MACHINE` variable, or create a machine with that name. |
| `missing /data/mintiny/.env` | Production env not created | Create it from §3.2 of the hosting doc. |
| `KEY is missing or empty in /data/mintiny/.env` | Incomplete env | Fill the key and re-run. |
| `COOKIE_SECURE must be true` | Local `.env` copied to production | Set `COOKIE_SECURE=true`. |
| `PUBLIC_ORIGIN must use https://` | Localhost value left in production | Use the published Instabox origin. |
| `git clone` fails because the directory is not empty | An older workflow cloned straight into a directory that already had `.env` | The workflow now clones into a temporary directory and moves `.git` in, so this no longer blocks it. |
| Build runs out of memory | Compose built services in parallel | The script already builds sequentially; do not run two deploys at once. |
| `health check did not pass` | API cannot reach MongoDB/Redis, or Caddy is down | Read the dumped logs; check `MONGODB_URI`, the Atlas access list, and `docker compose ps`. |
| `409 machine_cooldown` | Free-plan max-run cooldown | Wait for `cooldownUntil`, or use a paid plan. |
| Web shows old `NEXT_PUBLIC_*` values | Only restarted, not rebuilt | Re-run the deploy so the web image is rebuilt. |

---

## 7. Related files

| Path | Purpose |
| --- | --- |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Quality gate that triggers the deploy. |
| [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) | Automatic deploy after CI on `main`. |
| [`infra/docker/Dockerfile`](../infra/docker/Dockerfile) | Unified multi-target image build. |
| [`infra/docker/docker-compose.prod.yml`](../infra/docker/docker-compose.prod.yml) | Production stack, healthchecks, and logging limits. |
| [`infra/scripts/deploy.sh`](../infra/scripts/deploy.sh) | On-machine deploy and health check. |
| [`infra/caddy/Caddyfile`](../infra/caddy/Caddyfile) | Single-origin routing. |
| [`docs/10-HOSTING-AND-URLS.md`](10-HOSTING-AND-URLS.md) | Hosting contract and production env values. |
