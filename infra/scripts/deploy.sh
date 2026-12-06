#!/usr/bin/env bash
#
# Deploy Mintiny on the Instabox machine.
#
# This script is run by .github/workflows/deploy.yml over `instabox exec`, but it
# is also safe to run by hand:
#
#   DEPLOY_REF=origin/main bash infra/scripts/deploy.sh
#
# It assumes:
#   - the repository is already cloned at $DEPLOY_DIR (the workflow bootstraps it)
#   - $DEPLOY_DIR/.env exists with production values (never committed)
#   - Docker Engine + Compose v2 are installed
#
# It does not run database migrations. Run `pnpm db:migrate` deliberately when a
# migration is part of the release.

set -euo pipefail

# Fail instead of hanging if the checkout ever needs credentials.
export GIT_TERMINAL_PROMPT=0

DEPLOY_DIR="${DEPLOY_DIR:-/data/mintiny}"
DEPLOY_REF="${DEPLOY_REF:-origin/main}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/docker/docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env}"
HEALTH_URL="${HEALTH_URL:-}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-300}"

# Build order matters: the first build produces the shared dependency/build
# layers; the remaining targets reuse them.
SERVICES=(api web worker discord telegram)

log() {
  printf '\n[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"
}

die() {
  printf '\nERROR: %s\n' "$*" >&2
  exit 1
}

command -v git >/dev/null 2>&1 || die "git is required"
command -v docker >/dev/null 2>&1 || die "docker is required"
command -v curl >/dev/null 2>&1 || die "curl is required"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required"

[ -d "$DEPLOY_DIR/.git" ] || die "no git checkout at $DEPLOY_DIR"
[ -f "$ENV_FILE" ] || die "missing $ENV_FILE; create it from .env.example and fill in production values"

chmod 600 "$ENV_FILE" 2>/dev/null || true

# Read one key without sourcing .env (values may contain spaces, `#`, or `$`).
env_value() {
  local key="$1"
  grep -E "^[[:space:]]*${key}=" "$ENV_FILE" \
    | tail -n 1 \
    | cut -d= -f2- \
    | tr -d '\r' \
    | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}

if [ -z "$HEALTH_URL" ]; then
  HEALTH_PORT="$(env_value MINTINY_HTTP_PORT || true)"
  HEALTH_URL="http://127.0.0.1:${HEALTH_PORT:-8090}/api/health"
fi

required_keys=(
  NODE_ENV
  PUBLIC_ORIGIN
  APP_URL
  API_URL
  SIWE_DOMAIN
  SIWE_URI
  CORS_ORIGIN
  MONGODB_URI
  REDIS_URL
  JWT_SECRET
  JWT_REFRESH_SECRET
  MASTER_KEY
  NEXT_PUBLIC_ORIGIN
  NEXT_PUBLIC_API_URL
  NEXT_PUBLIC_WS_URL
)

for key in "${required_keys[@]}"; do
  [ -n "$(env_value "$key")" ] || die "$key is missing or empty in $ENV_FILE"
done

[ "$(env_value COOKIE_SECURE)" = "true" ] || die "COOKIE_SECURE must be true in $ENV_FILE"
[ "$(env_value NODE_ENV)" = "production" ] || die "NODE_ENV must be production in $ENV_FILE"

case "$(env_value MONGODB_URI)" in
  mongodb://* | mongodb+srv://*) ;;
  *) die "MONGODB_URI must start with mongodb:// or mongodb+srv://" ;;
esac

case "$(env_value PUBLIC_ORIGIN)" in
  https://*) ;;
  *) die "PUBLIC_ORIGIN must use https:// on the Instabox host" ;;
esac

cd "$DEPLOY_DIR"

log "Fetching $DEPLOY_REF"
git fetch --prune origin
if ! git rev-parse --verify --quiet "$DEPLOY_REF^{commit}" >/dev/null; then
  git fetch origin "$DEPLOY_REF"
fi
git checkout --force --detach "$DEPLOY_REF"

# Compose interpolation must read the production .env at the repo root. Without
# --env-file it looks for infra/docker/.env and silently builds empty
# NEXT_PUBLIC_* values.
compose=(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE")

log "Validating the Compose configuration"
"${compose[@]}" config --quiet

log "Building images sequentially"
for service in "${SERVICES[@]}"; do
  log "Building $service"
  "${compose[@]}" build "$service"
done

log "Starting the stack"
"${compose[@]}" up -d --remove-orphans

log "Waiting for $HEALTH_URL (up to ${HEALTH_TIMEOUT_SEC}s)"
deadline=$(( $(date +%s) + HEALTH_TIMEOUT_SEC ))
while :; do
  if curl -fsS --max-time 10 "$HEALTH_URL" >/dev/null 2>&1; then
    log "Health check passed"
    break
  fi

  if [ "$(date +%s)" -ge "$deadline" ]; then
    "${compose[@]}" ps || true
    "${compose[@]}" logs --tail=200 --no-color || true
    die "health check did not pass within ${HEALTH_TIMEOUT_SEC}s"
  fi

  sleep 5
done

log "Running containers"
"${compose[@]}" ps

log "Pruning dangling images and trimming the build cache"
docker image prune -f >/dev/null 2>&1 || true
# Keep recent layers so the next deploy is fast; cap the cache to protect the
# 20 GiB Free-plan disk. Older Docker versions ignore the flag and keep it all.
docker builder prune -f --keep-storage 4GB >/dev/null 2>&1 || true

log "Deployed $DEPLOY_REF"
