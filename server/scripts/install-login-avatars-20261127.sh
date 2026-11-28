#!/usr/bin/env bash
set -euo pipefail

INPUT_APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$INPUT_APP"
BACKUP="$(mktemp -d /tmp/login-avatars-20261127-XXXXXXXX)"

JAVASCRIPT_FILES=(
  src/default-avatars.js
  src/db.js
  src/routes/app.js
  src/web-wechat-login.js
  src/util.js
  public/web/app.js
  public/saas/app.js
)
ASSETS=()
for index in $(seq -w 1 10); do
  ASSETS+=("public/assets/avatars/login-day-$index.jpg")
done
ALL_FILES=(
  src/default-avatars.js
  src/db.js
  src/routes/app.js
  src/web-wechat-login.js
  src/util.js
  public/admin/index.html
  public/web/app.js
  public/saas/app.js
  "${ASSETS[@]}"
)
REQUIRED_SOURCE_FILES=(
  src/default-avatars.js
  scripts/patch-login-avatars-20261127.cjs
  "${ASSETS[@]}"
)

if [[ ! -f "$APP/src/index.js" ]]; then
  echo "服务目录不正确：$APP" >&2
  exit 1
fi
for file in "${REQUIRED_SOURCE_FILES[@]}"; do
  test -s "$SOURCE/$file" || { echo "部署包缺少文件：$file" >&2; exit 1; }
done

for file in "${ALL_FILES[@]}"; do
  if [[ -f "$APP/$file" ]]; then
    mkdir -p "$BACKUP/$(dirname "$file")"
    cp -p "$APP/$file" "$BACKUP/$file"
  fi
done

restore() {
  for file in "${ALL_FILES[@]}"; do
    if [[ -f "$BACKUP/$file" ]]; then
      cp -p "$BACKUP/$file" "$APP/$file"
    else
      rm -f "$APP/$file"
    fi
  done
  systemctl restart robot-api || true
}
trap 'status=$?; if [[ $status -ne 0 ]]; then restore; echo "部署失败，已恢复：$BACKUP" >&2; fi; exit $status' EXIT

install -m 644 "$SOURCE/src/default-avatars.js" "$APP/src/default-avatars.js"
for file in "${ASSETS[@]}"; do
  mkdir -p "$APP/public/assets/avatars"
  install -m 644 "$SOURCE/$file" "$APP/$file"
done

APP="$APP" node "$SOURCE/scripts/patch-login-avatars-20261127.cjs"
rm -f "$APP/public/assets/avatars/author-68.jpg"
for index in $(seq 11 14); do
  rm -f "$APP/public/assets/avatars/login-day-$index.jpg"
done

for file in "${JAVASCRIPT_FILES[@]}"; do
  node --check "$APP/$file"
done
grep -q 'onPickUserAvatar' "$APP/public/admin/index.html"

systemctl restart robot-api
healthy=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS https://app.nankaitechschool.com/api/settings >/dev/null \
    && curl -fsS https://app.nankaitechschool.com/assets/avatars/login-day-01.jpg >/dev/null; then
    healthy=1
    break
  fi
  sleep 2
done
[[ "$healthy" == 1 ]] || exit 1

trap - EXIT
echo "连续登录头像已部署"
echo "备份目录：$BACKUP"
