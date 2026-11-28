#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
TARGET="$APP/src/gold-share.js"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="/tmp/gold-share-resend-record-$STAMP"
RESTARTED=0

test -f "$TARGET" || { echo "缺少文件：$TARGET"; exit 1; }
mkdir -p "$BACKUP"
cp -a "$TARGET" "$BACKUP/gold-share.js"

restore_files() {
  cp -a "$BACKUP/gold-share.js" "$TARGET"
}

trap 'status=$?; if [ "$status" -ne 0 ]; then restore_files; if [ "$RESTARTED" = "1" ]; then restart_service || true; fi; echo "部署失败，已恢复：$BACKUP" >&2; fi; exit "$status"' EXIT

APP_DIR="$APP" node <<'PATCH_GOLD_SHARE'
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.APP_DIR, 'src/gold-share.js');
let source = fs.readFileSync(file, 'utf8');

if (!source.includes('record: current.record, posterUrl: current.url')) {
  const skippedBefore = `    if (!manual && automaticAlreadySent) return { ...delivery, skipped: true };`;
  const skippedAfter = `    if (!manual && automaticAlreadySent) {
      return {
        ...delivery,
        record: current.record,
        posterUrl: current.url,
        generatedAt: current.generatedAt,
        skipped: true,
      };
    }`;
  const resultBefore = `    return { ...delivery, posterUrl: current.url, generatedAt: current.generatedAt };`;
  const resultAfter = `    return {
      ...delivery,
      record: current.record,
      posterUrl: current.url,
      generatedAt: current.generatedAt,
    };`;
  if (source.split(skippedBefore).length !== 2 || source.split(resultBefore).length !== 2) {
    throw new Error('src/gold-share.js 与当前线上版本不匹配');
  }
  source = source.replace(skippedBefore, skippedAfter).replace(resultBefore, resultAfter);
  fs.writeFileSync(file, source);
}
PATCH_GOLD_SHARE

cd "$APP"
node --check src/gold-share.js
node <<'VERIFY_GOLD_SHARE'
const { createService } = require('./src/gold-share');
const date = '2026-11-24';
const data = {
  goldFingerRecords: [{ date, yang: 63, yin: 37, finger: 'gold', trend: 'up', position: 38, updatedAt: 1 }],
  settings: { replayRobotToken: 'preflight-ding', replayFeishuToken: 'preflight-feishu' },
  goldShareBotDeliveries: {},
};
const store = { get: () => data, save: async () => {} };
const generator = async ({ record, now }) => ({
  record,
  rows: [],
  file: '',
  url: `https://app.nankaitechschool.com/uploads/gold-share-${record.date}.png`,
  generatedAt: now,
});
const request = async url => new Response(JSON.stringify(
  String(url).includes('dingtalk') ? { errcode: 0 } : { code: 0 },
), { status: 200, headers: { 'Content-Type': 'application/json' } });
createService({ store, request, generator, now: () => 123 })
  .send({ manual: true })
  .then(result => {
    if (result.record?.date !== date || result.state !== 'sent') {
      throw new Error('金手指补发返回值预检失败');
    }
    console.log(`补发返回值预检通过：${result.record.date}`);
  })
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
VERIFY_GOLD_SHARE

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  echo "语法和补发返回值预检通过，未重启服务"
  exit 0
fi

detect_port() {
  local saved pid cwd cmd
  if [ -f "$APP/.env" ]; then
    saved="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
    if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
      printf '%s\n' "$saved"
      return
    fi
  fi
  for pid in $(pgrep -x node 2>/dev/null || true); do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    if [ "$cwd" = "$APP" ] || printf '%s' "$cmd" | grep -Fq "$APP/src/index.js"; then
      saved="$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | awk -F= '$1=="PORT"{print $2;exit}' | tr -d '\r\"' || true)"
      if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
        printf '%s\n' "$saved"
        return
      fi
      if command -v ss >/dev/null 2>&1; then
        saved="$(ss -ltnp 2>/dev/null | awk -v p="pid=$pid," '$0 ~ p {print $4}' | sed 's/.*://' | head -1)"
        if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
          printf '%s\n' "$saved"
          return
        fi
      fi
    fi
  done
  printf '3000\n'
}

restart_service() {
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    systemctl restart robot-api
  fi
}

PORT_NUMBER="$(detect_port)"
RESTARTED=1
restart_service
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
    trap - EXIT
    echo "部署完成，服务端口：$PORT_NUMBER。备份：$BACKUP"
    exit 0
  fi
  sleep 1
done

echo "健康检查失败"
exit 1
