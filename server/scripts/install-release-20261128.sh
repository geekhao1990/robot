#!/usr/bin/env bash
set -euo pipefail

SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="$(mktemp -d "/tmp/robot-release-20261128-$STAMP-XXXXXXXX")"
SWAPPED=0
RESTARTED=0

fail() {
  echo "$*" >&2
  exit 1
}

[[ -f "$SOURCE/src/index.js" && -d "$SOURCE/public/admin" ]] ||
  fail "发行包目录不正确：$SOURCE"
[[ -f "$APP/src/index.js" && -d "$APP/public/admin" ]] ||
  fail "线上服务目录不正确：$APP"

NODE_BIN=""
for candidate in \
  "$(command -v node 2>/dev/null || true)" \
  /opt/node-v22.18.0-linux-x64-glibc-217/bin/node \
  /www/server/nodejs/v22*/bin/node \
  /usr/local/bin/node \
  /usr/bin/node
do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    NODE_BIN="$candidate"
    break
  fi
done
[[ -n "$NODE_BIN" ]] || fail "未找到可执行的 Node.js，未修改任何线上文件"

NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
[[ "$NODE_MAJOR" -ge 20 ]] ||
  fail "需要 Node.js 20 或更新版本，当前：$("$NODE_BIN" -v)"

while IFS= read -r -d '' file; do
  "$NODE_BIN" --check "$file" >/dev/null
done < <(find "$SOURCE/src" "$SOURCE/public" -type f -name '*.js' -print0)

mkdir -p "$BACKUP/app"
mv "$APP/src" "$BACKUP/app/src"
mv "$APP/public" "$BACKUP/app/public"
SWAPPED=1

restore_files() {
  [[ "$SWAPPED" == "1" ]] || return 0
  rm -rf "$APP/src" "$APP/public"
  cp -a "$BACKUP/app/src" "$APP/src"
  cp -a "$BACKUP/app/public" "$APP/public"
  SWAPPED=0
}

on_exit() {
  status=$?
  if [[ "$status" -ne 0 ]]; then
    restore_files
    if [[ "$RESTARTED" == "1" ]]; then
      restart_service >/dev/null 2>&1 || true
    fi
    echo "部署失败，线上代码已恢复。备份：$BACKUP" >&2
  fi
  exit "$status"
}

restart_service() {
  if command -v systemctl >/dev/null 2>&1 &&
     systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl restart robot-api
  elif command -v pm2 >/dev/null 2>&1 &&
       pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env >/dev/null
  else
    echo "未找到 robot-api 服务，请在宝塔面板手动重启 Node 服务" >&2
    return 1
  fi
  RESTARTED=1
}

detect_port() {
  local saved
  if [[ -f "$APP/.env" ]]; then
    saved="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
    if [[ "$saved" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$saved"
      return
    fi
  fi
  printf '3000\n'
}

trap on_exit EXIT

cp -a "$SOURCE/src" "$APP/src"
cp -a "$SOURCE/public" "$APP/public"

if [[ -d "$BACKUP/app/public/uploads" ]]; then
  mkdir -p "$APP/public/uploads"
  cp -a "$BACKUP/app/public/uploads/." "$APP/public/uploads/"
fi

# 当前 /web 是独立半成品，本次发行不覆盖线上现有版本。
if [[ -d "$BACKUP/app/public/web" ]]; then
  if [[ -e "$APP/public/web" ]]; then
    mv "$APP/public/web" "$BACKUP/release-public-web"
  fi
  cp -a "$BACKUP/app/public/web" "$APP/public/web"
fi

for file in package.json package-lock.json; do
  if [[ -f "$SOURCE/$file" ]]; then
    cp -a "$SOURCE/$file" "$APP/$file"
  fi
done

mkdir -p "$APP/scripts"
cp -a "$SOURCE/scripts/." "$APP/scripts/"

[[ -f "$APP/.env" ]] || echo "警告：$APP/.env 不存在，服务可能无法连接数据库。"
[[ -d "$APP/node_modules" ]] || echo "警告：$APP/node_modules 不存在；依赖未变化时请确认服务仍可启动。"

if [[ "${SKIP_RESTART:-0}" == "1" ]]; then
  trap - EXIT
  echo "代码已替换，按 SKIP_RESTART=1 要求未重启服务。"
  echo "备份：$BACKUP"
  exit 0
fi

restart_service
PORT_NUMBER="$(detect_port)"
healthy=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done
[[ "$healthy" == "1" ]] || fail "robot-api 健康检查失败，请查看 systemctl 状态或 pm2 日志"

trap - EXIT
SWAPPED=0
echo "11 月 28 日服务端发行版部署完成"
echo "保留：.env、data、public/uploads、证书、public/web"
echo "服务端口：$PORT_NUMBER"
echo "回滚备份：$BACKUP"
