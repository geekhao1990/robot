#!/usr/bin/env bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)/public/images/course-cover"
TARGET="$APP/public/images/course-cover"
BACKUP="$(mktemp -d /tmp/course-covers-20261127-XXXXXXXX)"
BASE_URL="${PUBLIC_BASE_URL:-https://app.nankaitechschool.com}"
FILES=(
  zhulaoshi.jpg
  sunlaoshi.jpg
  wanglaoshi.jpg
  xulaoshi.jpg
  yanglaoshi.jpg
  zhulaoshi-strategy.jpg
  shenlaoshi.jpg
  zhanglaoshi.jpg
  shengdonglaoshi.jpg
  shenghuilaoshi.jpg
  guilaoshi.jpg
  yaweilaoshi.jpg
  qingguolaoshi.jpg
  zhonghaolaoshi.jpg
)

for file in "${FILES[@]}"; do
  test -s "$SOURCE/$file" || { echo "部署包缺少图片：$file" >&2; exit 1; }
done

mkdir -p "$TARGET"
for file in "${FILES[@]}"; do
  if [[ -f "$TARGET/$file" ]]; then
    cp -p "$TARGET/$file" "$BACKUP/$file"
  fi
done

restore() {
  for file in "${FILES[@]}"; do
    if [[ -f "$BACKUP/$file" ]]; then
      cp -p "$BACKUP/$file" "$TARGET/$file"
    fi
  done
}
trap 'status=$?; if [[ $status -ne 0 ]]; then restore; echo "部署失败，已恢复：$BACKUP" >&2; fi; exit $status' EXIT

for file in "${FILES[@]}"; do
  install -m 644 "$SOURCE/$file" "$TARGET/$file"
done

for file in "${FILES[@]}"; do
  curl -fsS "$BASE_URL/images/course-cover/$file" >/dev/null
done

trap - EXIT
echo "14 张直播课头图已恢复"
echo "备份目录：$BACKUP"
