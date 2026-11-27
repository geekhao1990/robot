#!/usr/bin/env bash
set -euo pipefail
APP=/www/wwwroot/app.nankaitechschool.com
BUNDLE=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
test -f "$APP/src/index.js"
test -f "$APP/src/gold-finger-sync.js"
"$NODE" --check "$BUNDLE/src/tonghua-hot.js"
"$NODE" --check "$BUNDLE/src/routes/tonghua-hot.js"
BACKUP=$(mktemp -d "$APP/backup-tonghua-hot.XXXXXXXX")
cp -p "$APP/src/index.js" "$BACKUP/index.js"
for item in src/tonghua-hot.js src/routes/tonghua-hot.js; do
  if [ -f "$APP/$item" ]; then mkdir -p "$BACKUP/$(dirname "$item")"; cp -p "$APP/$item" "$BACKUP/$item"; fi
done
rollback() {
  cp -p "$BACKUP/index.js" "$APP/src/index.js"
  for item in src/tonghua-hot.js src/routes/tonghua-hot.js; do
    if [ -f "$BACKUP/$item" ]; then cp -p "$BACKUP/$item" "$APP/$item"; fi
  done
  systemctl restart robot-api || true
  echo "安装失败，入口已恢复；备份：$BACKUP"
}
trap rollback ERR
install -m 644 "$BUNDLE/src/tonghua-hot.js" "$APP/src/tonghua-hot.js"
install -m 644 "$BUNDLE/src/routes/tonghua-hot.js" "$APP/src/routes/tonghua-hot.js"
"$NODE" - "$APP/src/index.js" <<'NODE'
const fs = require('fs');
const path = process.argv[2];
let source = fs.readFileSync(path, 'utf8');
const addition = "require('./routes/tonghua-hot')(router, HttpError);";
const anchor = "require('./routes/stocks')(router, HttpError);";
if (!source.includes(addition)) {
  if (!source.includes(anchor)) throw new Error('未找到接口注册位置，停止安装');
  source = source.replace(anchor, anchor + '\n' + addition);
  fs.writeFileSync(path, source);
}
NODE
"$NODE" --check "$APP/src/index.js"
systemctl restart robot-api
sleep 2
systemctl is-active robot-api
trap - ERR
echo "同花热点接口安装完成。备份：$BACKUP"
echo "未修改数据库和账号配置；小程序需要另行上传发布。"
