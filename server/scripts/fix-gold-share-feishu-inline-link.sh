#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
TARGET="$APP/src/gold-share.js"
BACKUP="/tmp/gold-share-feishu-inline-link-$(date +%Y%m%d%H%M%S)"
mkdir -p "$BACKUP"
cp -a "$TARGET" "$BACKUP/gold-share.js"

restore_files() {
  cp -a "$BACKUP/gold-share.js" "$TARGET"
}

restart_service() {
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    systemctl restart robot-api
  fi
}

RESTARTED=0
trap 'status=$?; if [ "$status" -ne 0 ]; then restore_files; if [ "$RESTARTED" = "1" ]; then restart_service || true; fi; echo "部署失败，已恢复：$BACKUP" >&2; fi; exit "$status"' EXIT

APP_DIR="$APP" node <<'PATCH_NODE'
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.APP_DIR, 'src/gold-share.js');
let source = fs.readFileSync(file, 'utf8');

const replacement = `body: JSON.stringify({ msg_type: 'post', content: { post: { zh_cn: { title: '金手指分享图', content: [
      [{ tag: 'a', text: \`查看\${poster.record.date}今日金手指\`, href: poster.url }],
    ] } } } }),`;

const matched = source.replace(
  /body: JSON\.stringify\(\{ msg_type: 'post',[\s\S]*?\),\n  \}\);/,
  `${replacement}\n  });`,
);
if (matched === source && !source.includes("      [{ tag: 'a', text: `查看${poster.record.date}今日金手指`, href: poster.url }],\n    ] } } } }),")) {
  throw new Error('飞书消息代码与当前版本不匹配');
}
source = matched;

source = source.replace(
  "[{ tag: 'a', text: '查看金手指分享图', href: poster.url }]",
  "[{ tag: 'a', text: `查看${poster.record.date}今日金手指`, href: poster.url }]",
);

fs.writeFileSync(file, source);
PATCH_NODE

cd "$APP"
node --check src/gold-share.js
grep -q '查看${poster.record.date}今日金手指' src/gold-share.js
if grep -q "text: poster.url" src/gold-share.js; then
  echo "仍存在单独发送的图片地址" >&2
  exit 1
fi

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  echo "文字内嵌链接代码检查通过，未重启服务"
  exit 0
fi

RESTARTED=1
restart_service

PORT_NUMBER=3000
if [ -f "$APP/.env" ]; then
  SAVED_PORT="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
  if [ -n "$SAVED_PORT" ]; then PORT_NUMBER="$SAVED_PORT"; fi
fi
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
    trap - EXIT
    echo "飞书文字内嵌链接消息已启用，服务端口：$PORT_NUMBER"
    echo "备份：$BACKUP"
    exit 0
  fi
  sleep 1
done
echo "健康检查失败"
exit 1
