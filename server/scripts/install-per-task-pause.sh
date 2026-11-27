#!/usr/bin/env bash
set -euo pipefail

INPUT_APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"

if [[ -f "$INPUT_APP/src/index.js" && -d "$INPUT_APP/public/admin" ]]; then
  APP="$INPUT_APP"
elif [[ -f "$INPUT_APP/server/src/index.js" && -d "$INPUT_APP/server/public/admin" ]]; then
  APP="$INPUT_APP/server"
else
  echo "服务目录不正确：$INPUT_APP" >&2
  exit 1
fi

FILES=(
  public/admin/index.html
  src/index.js
  src/live-replay.js
  src/live-table-sync.js
  src/routes/admin.js
)

for file in "${FILES[@]}"; do
  test -s "$SOURCE/$file" || { echo "部署包缺少文件：$file" >&2; exit 1; }
  if [[ "$file" == *.js ]]; then
    node --check "$SOURCE/$file"
  fi
done

BACKUP="$(mktemp -d /tmp/per-task-pause-XXXXXXXX)"
restarted=0

restart_service() {
  if command -v systemctl >/dev/null 2>&1 &&
     systemctl list-unit-files robot-api.service >/dev/null 2>&1; then
    systemctl restart robot-api
  elif command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env >/dev/null
  else
    echo "未找到 robot-api 服务，请在宝塔中手动重启 Node 服务" >&2
    return 1
  fi
  restarted=1
}

restore_files() {
  for file in "${FILES[@]}"; do
    mkdir -p "$APP/$(dirname "$file")"
    if [[ -f "$BACKUP/$file" ]]; then
      cp -p "$BACKUP/$file" "$APP/$file"
    else
      rm -f "$APP/$file"
    fi
  done
  if [[ -f "$BACKUP/src/routes/replay-controls-extra.js" ]]; then
    mkdir -p "$APP/src/routes"
    cp -p "$BACKUP/src/routes/replay-controls-extra.js" "$APP/src/routes/replay-controls-extra.js"
  else
    rm -f "$APP/src/routes/replay-controls-extra.js"
  fi
  if [[ -f "$BACKUP/public/admin/replay-stop.js" ]]; then
    mkdir -p "$APP/public/admin"
    cp -p "$BACKUP/public/admin/replay-stop.js" "$APP/public/admin/replay-stop.js"
  else
    rm -f "$APP/public/admin/replay-stop.js"
  fi
}

on_exit() {
  status=$?
  if [[ $status -ne 0 ]]; then
    restore_files
    if [[ $restarted -eq 1 ]]; then
      restart_service >/dev/null 2>&1 || true
    fi
    echo "部署失败，已恢复：$BACKUP" >&2
  fi
  exit $status
}
trap on_exit EXIT

for file in "${FILES[@]}"; do
  mkdir -p "$BACKUP/$(dirname "$file")"
  if [[ -f "$APP/$file" ]]; then
    cp -p "$APP/$file" "$BACKUP/$file"
  fi
done
mkdir -p "$BACKUP/src/routes" "$BACKUP/public/admin"
if [[ -f "$APP/src/routes/replay-controls-extra.js" ]]; then
  cp -p "$APP/src/routes/replay-controls-extra.js" "$BACKUP/src/routes/replay-controls-extra.js"
fi
if [[ -f "$APP/public/admin/replay-stop.js" ]]; then
  cp -p "$APP/public/admin/replay-stop.js" "$BACKUP/public/admin/replay-stop.js"
fi

for file in "${FILES[@]}"; do
  mkdir -p "$APP/$(dirname "$file")"
  cp "$SOURCE/$file" "$APP/$file"
done

node - "$APP/src/index.js" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const original = fs.readFileSync(file, 'utf8');
const eol = original.includes('\r\n') ? '\r\n' : '\n';
const updated = original
  .replace(/\r\n/g, '\n')
  .split('\n')
  .filter(line => !line.includes("require('./routes/replay-controls-extra')"))
  .join(eol);
if (updated !== original) fs.writeFileSync(file, updated);
NODE

rm -f "$APP/src/routes/replay-controls-extra.js"
rm -f "$APP/public/admin/replay-stop.js"

node --check "$APP/src/index.js"
node --check "$APP/src/live-replay.js"
node --check "$APP/src/live-table-sync.js"
node --check "$APP/src/routes/admin.js"

restart_service

healthy=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 3 http://127.0.0.1:3000/admin >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 2
done

if [[ $healthy -ne 1 ]]; then
  echo "robot-api 健康检查失败" >&2
  exit 1
fi

trap - EXIT
echo "部署完成"
echo "备份目录：$BACKUP"
echo "已移除全局暂停门禁和旧 replay-stop.js"
echo "每节直播课现在通过任务行内“停止处理／恢复处理”独立控制"
