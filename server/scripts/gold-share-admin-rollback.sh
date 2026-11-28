#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
BACKUP=$(find /tmp -maxdepth 1 -type d -name 'gold-share-admin-*' -printf '%T@ %p\n' | sort -nr | head -n 1 | cut -d' ' -f2-)

test -n "$BACKUP" || { echo "未找到 /tmp/gold-share-admin-* 备份"; exit 1; }
test -f "$BACKUP/src/routes/admin.js" || { echo "备份不完整：$BACKUP"; exit 1; }
test -f "$BACKUP/src/routes/public.js" || { echo "备份不完整：$BACKUP"; exit 1; }
test -f "$BACKUP/public/admin/index.html" || { echo "备份不完整：$BACKUP"; exit 1; }

cp -a "$BACKUP/src/routes/admin.js" "$APP/src/routes/admin.js"
cp -a "$BACKUP/src/routes/public.js" "$APP/src/routes/public.js"
cp -a "$BACKUP/public/admin/index.html" "$APP/public/admin/index.html"

node --check "$APP/src/routes/admin.js"
node --check "$APP/src/routes/public.js"
echo "已恢复：$BACKUP"

if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
  pm2 restart robot-api --update-env
else
  systemctl restart robot-api
  systemctl is-active robot-api
fi
