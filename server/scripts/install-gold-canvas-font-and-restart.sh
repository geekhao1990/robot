#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SMOKE_DIR="/tmp/gold-canvas-font-smoke-$$"

restart_service() {
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    systemctl restart robot-api
  fi
}

if ! command -v fc-list >/dev/null 2>&1 || ! fc-list :lang=zh 2>/dev/null | grep -q .; then
  if command -v dnf >/dev/null 2>&1; then
    installed=0
    for package in wqy-zenhei-fonts wqy-microhei-fonts google-noto-sans-cjk-ttc-fonts adobe-source-han-sans-cn-fonts; do
      if dnf install -y "$package"; then installed=1; break; fi
    done
    if [ "$installed" != "1" ]; then
      dnf install -y epel-release || true
      dnf install -y wqy-zenhei-fonts
    fi
  elif command -v yum >/dev/null 2>&1; then
    installed=0
    for package in wqy-zenhei-fonts wqy-microhei-fonts google-noto-sans-cjk-ttc-fonts adobe-source-han-sans-cn-fonts; do
      if yum install -y "$package"; then installed=1; break; fi
    done
    if [ "$installed" != "1" ]; then
      yum install -y epel-release || true
      yum install -y wqy-zenhei-fonts
    fi
  elif command -v tdnf >/dev/null 2>&1; then
    tdnf install -y wqy-zenhei-fonts
  elif command -v microdnf >/dev/null 2>&1; then
    microdnf install -y wqy-zenhei-fonts
  elif command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y fonts-wqy-zenhei
  else
    echo "未找到可用的系统包管理器，无法安装中文字体" >&2
    exit 1
  fi
  fc-cache -f
fi

fc-list :lang=zh | grep -q . || { echo "中文字体安装失败" >&2; exit 1; }

mkdir -p "$SMOKE_DIR"
cd "$APP"
node --check src/gold-share.js
GOLD_SHARE_UPLOAD_DIR="$SMOKE_DIR" node <<'CANVAS_SMOKE'
const fs = require('node:fs');
const { generatePoster } = require('./src/gold-share');
(async () => {
  const record = { date: '2026-11-24', yang: 63, finger: 'gold', trend: 'up', position: 38, updatedAt: Date.now() };
  const result = await generatePoster({ data: { goldFingerRecords: [record] }, record, records: [record] });
  const bytes = fs.readFileSync(result.file);
  if (bytes.length < 20000 || bytes.subarray(1, 4).toString('ascii') !== 'PNG' ||
      bytes.readUInt32BE(16) !== 1080 || bytes.readUInt32BE(20) !== 1250) {
    throw new Error('金手指 Canvas 中文字体预检失败');
  }
  console.log(`中文字体与Canvas预检通过：${bytes.length} bytes`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
CANVAS_SMOKE

rm -rf "$SMOKE_DIR"
restart_service

PORT_NUMBER=3000
if [ -f "$APP/.env" ]; then
  SAVED_PORT="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
  if [ -n "$SAVED_PORT" ]; then PORT_NUMBER="$SAVED_PORT"; fi
fi
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
    echo "字体安装完成，服务端口：$PORT_NUMBER"
    exit 0
  fi
  sleep 1
done
echo "字体安装完成，但服务健康检查失败" >&2
exit 1
