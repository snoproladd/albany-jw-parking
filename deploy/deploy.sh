#!/usr/bin/env bash
# deploy/deploy.sh - deploy one image tag on the self-hosted server.
#
# Install: copy to /opt/albanyjwparking/deploy.sh (chmod 755). compose.yaml
# must use `image: ${APP_IMAGE}` for the app service; APP_IMAGE lives in
# /opt/albanyjwparking/.env next to VALKEY_PASSWORD.
#
# Usage:  deploy.sh prod-<sha>       deploy that tag
#         deploy.sh --list           show the deploy history
#
# Pulls the image, recreates only the `app` service, waits for /health to
# answer 200, and redeploys the previous tag automatically if it does not.

set -euo pipefail

DIR=/opt/albanyjwparking
REPO=ghcr.io/snoproladd/albanyjwparking
LOG="$DIR/deploy.log"
HEALTH_TIMEOUT=120   # seconds

cd "$DIR"

if [[ "${1:-}" == "--list" ]]; then
  [[ -f "$LOG" ]] && tail -n 20 "$LOG" || echo "No deploys yet."
  exit 0
fi

TAG="${1:?Usage: deploy.sh <tag>   e.g. deploy.sh prod-<sha>}"
if [[ ! "$TAG" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Bad tag: $TAG" >&2; exit 2
fi

current_image() { grep -E '^APP_IMAGE=' .env | cut -d= -f2- || true; }

set_image() {
  if grep -qE '^APP_IMAGE=' .env; then
    sed -i "s|^APP_IMAGE=.*|APP_IMAGE=$1|" .env
  else
    echo "APP_IMAGE=$1" >> .env
  fi
}

healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  while (( SECONDS < deadline )); do
    if docker compose exec -T app node -e \
      "fetch('http://localhost:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
      >/dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# up <image> [nopull] - pull first (so a failed pull changes nothing), then
# point .env at the image and recreate only the app. Rollback passes nopull:
# the previous image is already on this machine, and its registry may need a
# login the server no longer has.
up() {
  if [[ "${2:-}" != nopull ]]; then
    docker pull "$1"
  fi
  set_image "$1"
  docker compose up -d --no-deps app
}

PREV="$(current_image)"
NEW="$REPO:$TAG"

echo "Current: ${PREV:-<none>}"
echo "Deploy:  $NEW"

up "$NEW"
if healthy; then
  echo "$(date -Is) OK       $NEW (was ${PREV:-none})" >> "$LOG"
  echo "Healthy."
  docker compose logs --tail 20 app
  exit 0
fi

echo "Health check failed for $NEW." >&2
docker compose logs --tail 40 app >&2
echo "$(date -Is) FAILED   $NEW" >> "$LOG"

if [[ -n "$PREV" && "$PREV" != "$NEW" ]]; then
  echo "Rolling back to $PREV" >&2
  up "$PREV" nopull
  if healthy; then
    echo "$(date -Is) ROLLBACK $PREV" >> "$LOG"
    echo "Rolled back; previous version is healthy." >&2
  else
    echo "$(date -Is) ROLLBACK $PREV (unhealthy)" >> "$LOG"
    echo "Rollback is ALSO unhealthy. Check: docker compose logs app" >&2
  fi
fi
exit 1
