#!/usr/bin/env bash
set -e

APP_DIR="${APP_DIR:-$HOME/apps/aremcreative}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/aremcreative}"

cd "$APP_DIR"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
if [ -f "data/videos.json" ]; then
  cp "data/videos.json" "$BACKUP_DIR/videos.json.$STAMP"
fi
if [ -f ".env" ]; then
  cp ".env" "$BACKUP_DIR/.env.$STAMP"
  chmod 600 "$BACKUP_DIR/.env.$STAMP"
fi

if [ "${SKIP_GIT:-0}" != "1" ]; then
  git fetch origin main
  git reset --hard origin/main
fi

NODE_ACTIVATE="$HOME/nodevenv/apps/aremcreative/20/bin/activate"
if [ -f "$NODE_ACTIVATE" ]; then
  # shellcheck disable=SC1090
  source "$NODE_ACTIVATE"
elif [ -d "/opt/alt/alt-nodejs20/root/usr/bin" ]; then
  export PATH="/opt/alt/alt-nodejs20/root/usr/bin:$PATH"
fi

if [ "${SKIP_BUILD:-0}" = "1" ]; then
  npm ci --omit=dev
else
  npm ci --include=dev && npm run build && npm prune --omit=dev
fi

mkdir -p tmp && touch tmp/restart.txt
