#!/usr/bin/env bash
set -euo pipefail

INPUT_APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$INPUT_APP"
TARGET="$APP/public/images/course-cover"
BACKUP="$(mktemp -d /tmp/teacher-covers-20261127-XXXXXXXX)"
FILES=(xulaoshi.jpg yanglaoshi.jpg)

for file in "${FILES[@]}"; do
  test -s "$SOURCE/public/images/course-cover/$file"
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
  install -m 644 "$SOURCE/public/images/course-cover/$file" "$TARGET/$file"
done
for file in "${FILES[@]}"; do
  curl -fsS "https://app.nankaitechschool.com/images/course-cover/$file" >/dev/null
done

trap - EXIT
echo "徐老师和杨老师新课头图已更新"
echo "备份目录：$BACKUP"
