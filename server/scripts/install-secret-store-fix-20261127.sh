#!/usr/bin/env bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_FILE="$SOURCE/src/secret-store.js"
TARGET_FILE="$APP/src/secret-store.js"
BACKUP_DIR="$(mktemp -d /tmp/secret-store-fix-20261127-XXXXXXXX)"

test -s "$SOURCE_FILE"
node --check "$SOURCE_FILE"

if [[ -f "$TARGET_FILE" ]]; then
  cp -p "$TARGET_FILE" "$BACKUP_DIR/secret-store.js"
fi

restore() {
  if [[ -f "$BACKUP_DIR/secret-store.js" ]]; then
    cp -p "$BACKUP_DIR/secret-store.js" "$TARGET_FILE"
  else
    rm -f "$TARGET_FILE"
  fi
  if systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl restart robot-api || true
  elif command -v pm2 >/dev/null 2>&1; then
    pm2 restart robot-api --update-env || true
  fi
}

trap 'status=$?; if [[ $status -ne 0 ]]; then restore; echo "部署失败，已恢复：$BACKUP_DIR" >&2; fi; exit $status' EXIT

cp "$SOURCE_FILE" "$TARGET_FILE"
chmod 644 "$TARGET_FILE"
node --check "$TARGET_FILE"

if systemctl cat robot-api.service >/dev/null 2>&1; then
  systemctl restart robot-api
else
  pm2 restart robot-api --update-env
fi

healthy=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS https://app.nankaitechschool.com/api/settings >/dev/null; then
    healthy=1
    break
  fi
  sleep 2
done

[[ "$healthy" == 1 ]] || {
  if systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl status robot-api --no-pager -l >&2 || true
    journalctl -u robot-api -n 100 --no-pager >&2 || true
  else
    pm2 status >&2 || true
    pm2 logs robot-api --lines 100 --nostream >&2 || true
  fi
  exit 1
}

trap - EXIT
echo "secret-store.js 已补齐，生产服务恢复"
echo "备份目录：$BACKUP_DIR"
