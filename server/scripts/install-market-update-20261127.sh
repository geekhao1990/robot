#!/usr/bin/env bash
set -euo pipefail

INPUT_APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"

if [[ -f "$INPUT_APP/src/index.js" && -d "$INPUT_APP/public" ]]; then
  APP="$INPUT_APP"
elif [[ -f "$INPUT_APP/server/src/index.js" && -d "$INPUT_APP/server/public" ]]; then
  APP="$INPUT_APP/server"
else
  echo "服务目录不正确：$INPUT_APP" >&2
  exit 1
fi

FILES=(
  src/course-policy.js
  src/util.js
  src/routes/public.js
  src/routes/payment.js
  src/routes/dark-fund-payment.js
  src/payment-orders.js
  src/secret-store.js
  src/gold-share.js
  src/gold-finger-source.js
  src/gold-finger-sync.js
  src/live-table-sync.js
  src/live-course-cover.js
  public/web/dark-funds.js
  public/images/course-cover/zhulaoshi.jpg
  public/images/course-cover/sunlaoshi.jpg
  public/images/course-cover/wanglaoshi.jpg
  public/images/course-cover/xulaoshi.jpg
  public/images/course-cover/yanglaoshi.jpg
  public/images/course-cover/zhulaoshi-strategy.jpg
  public/images/course-cover/shenlaoshi.jpg
  public/images/course-cover/zhanglaoshi.jpg
  public/images/course-cover/shengdonglaoshi.jpg
  public/images/course-cover/shenghuilaoshi.jpg
  public/images/course-cover/guilaoshi.jpg
  public/images/course-cover/yaweilaoshi.jpg
  public/images/course-cover/qingguolaoshi.jpg
  public/images/course-cover/zhonghaolaoshi.jpg
)

for file in "${FILES[@]}"; do
  test -s "$SOURCE/$file" || { echo "部署包缺少文件：$file" >&2; exit 1; }
  if [[ "$file" == *.js ]]; then node --check "$SOURCE/$file"; fi
done

BACKUP="$(mktemp -d /tmp/market-update-20261127-XXXXXXXX)"
for file in "${FILES[@]}"; do
  if [[ -f "$APP/$file" ]]; then
    mkdir -p "$BACKUP/$(dirname "$file")"
    cp -p "$APP/$file" "$BACKUP/$file"
  fi
done

restored=0
restore() {
  [[ "$restored" == "1" ]] && return
  restored=1
  for file in "${FILES[@]}"; do
    if [[ -f "$BACKUP/$file" ]]; then
      cp -p "$BACKUP/$file" "$APP/$file"
    else
      rm -f "$APP/$file"
    fi
  done
}

trap 'status=$?; if [[ $status -ne 0 ]]; then restore; echo "部署失败，已恢复：$BACKUP" >&2; fi; exit $status' EXIT

for file in "${FILES[@]}"; do
  mkdir -p "$APP/$(dirname "$file")"
  cp "$SOURCE/$file" "$APP/$file"
  if [[ "$file" == *.js ]]; then node --check "$APP/$file"; fi
done

if systemctl cat robot-api.service >/dev/null 2>&1; then
  systemctl restart robot-api
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    systemctl is-active --quiet robot-api && healthy=1 && break
    sleep 2
  done
elif pm2 describe robot-api >/dev/null 2>&1; then
  pm2 restart robot-api --update-env >/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pm2 jlist | grep -q '"name":"robot-api".*"status":"online"' && healthy=1 && break
    sleep 2
  done
else
  echo "未找到 robot-api 服务" >&2
  exit 1
fi

[[ "${healthy:-0}" == "1" ]] || { echo "robot-api 未启动" >&2; exit 1; }
trap - EXIT
echo "服务端部署完成"
echo "备份目录：$BACKUP"
