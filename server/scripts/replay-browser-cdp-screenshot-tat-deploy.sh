#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
TARGET="$APP/src/replay-browser.js"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="/tmp/replay-browser-cdp-$STAMP"
TMP_JS="/tmp/replay-browser-cdp-$$.js"
TMP_GZ="/tmp/replay-browser-cdp-$$.gz"
SMOKE_DIR="/tmp/replay-browser-cdp-smoke-$$"
EXPECTED_SHA="2a5e0a1f7df0c12d31ac9d6a4db1fadc2abb56a1b3a338b10f06aafebd4f80f3"
RESTARTED=0

test -f "$TARGET" || { echo "缺少文件：$TARGET"; exit 1; }
mkdir -p "$BACKUP" "$SMOKE_DIR"
cp -a "$TARGET" "$BACKUP/replay-browser.js"

restore_files() {
  cp -a "$BACKUP/replay-browser.js" "$TARGET"
}

cleanup() {
  rm -f "$TMP_JS" "$TMP_GZ"
  rm -rf "$SMOKE_DIR"
}

restart_service() {
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    systemctl restart robot-api
  fi
}

trap 'status=$?; if [ "$status" -ne 0 ]; then restore_files; if [ "$RESTARTED" = "1" ]; then restart_service || true; fi; echo "部署失败，已恢复：$BACKUP" >&2; fi; cleanup; exit "$status"' EXIT

base64 -d > "$TMP_GZ" <<'REPLAY_BROWSER_CDP_BASE64'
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
REPLAY_BROWSER_CDP_BASE64

gzip -t "$TMP_GZ"
gzip -dc "$TMP_GZ" > "$TMP_JS"
printf '%s  %s\n' "$EXPECTED_SHA" "$TMP_JS" | sha256sum -c -
node --check "$TMP_JS"
install -m 0644 "$TMP_JS" "$TARGET"

cd "$APP"
GOLD_SHARE_UPLOAD_DIR="$SMOKE_DIR" node <<'NODE_SMOKE'
const fs = require('node:fs');
const { generatePoster } = require('./src/gold-share');
(async () => {
  const record = {
    date: '2026-11-24',
    yang: 63,
    finger: 'gold',
    trend: 'up',
    position: 38,
    updatedAt: Date.now(),
  };
  const result = await generatePoster({
    data: { goldFingerRecords: [record] },
    record,
    records: [record],
  });
  const bytes = fs.readFileSync(result.file);
  if (bytes.length < 20000 ||
      bytes.subarray(1, 4).toString('ascii') !== 'PNG' ||
      bytes.readUInt32BE(16) !== 1080 ||
      bytes.readUInt32BE(20) !== 1250) {
    throw new Error('金手指分享图预检未生成有效图片');
  }
  console.log(`分享图预检通过：${bytes.length} bytes`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
NODE_SMOKE

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  echo "文件和分享图预检通过，未重启服务"
  exit 0
fi

PORT_NUMBER=3000
if [ -f "$APP/.env" ]; then
  SAVED_PORT="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null || true)"
  if [ -n "$SAVED_PORT" ]; then PORT_NUMBER="$SAVED_PORT"; fi
fi

RESTARTED=1
restart_service
HEALTHY=0
for _ in $(seq 1 30); do
  if PORT_NUMBER="$PORT_NUMBER" node -e "fetch('http://127.0.0.1:' + process.env.PORT_NUMBER + '/api/settings').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    HEALTHY=1
    break
  fi
  sleep 1
done
if [ "$HEALTHY" != "1" ]; then
  echo "健康检查失败"
  exit 1
fi

trap - EXIT
cleanup
echo "部署成功：分享图已改为 CDP 截屏"
echo "备份：$BACKUP"
