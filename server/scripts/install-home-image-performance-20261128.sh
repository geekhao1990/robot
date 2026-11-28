#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$SCRIPT_DIR/server/src/index.js" ]]; then
  SOURCE="$SCRIPT_DIR/server"
elif [[ -f "$SCRIPT_DIR/../src/index.js" ]]; then
  SOURCE="$(cd "$SCRIPT_DIR/.." && pwd)"
else
  echo "部署包结构不正确：找不到 server/src/index.js" >&2
  exit 1
fi

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-https://app.nankaitechschool.com}"
if [[ ! -f "$APP/src/index.js" || ! -d "$APP/public" ]]; then
  echo "服务目录不正确：$APP" >&2
  exit 1
fi

resolve_node() {
  local candidate
  candidate="$(command -v node 2>/dev/null || true)"
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    readlink -f "$candidate"
    return
  fi
  candidate="$(bash -lc 'command -v node 2>/dev/null || true' | tail -n 1)"
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    readlink -f "$candidate"
    return
  fi
  for candidate in \
    /www/server/nodejs/*/bin/node \
    /root/.nvm/versions/node/*/bin/node \
    /usr/local/bin/node \
    /usr/bin/node \
    /usr/bin/nodejs; do
    if [[ -x "$candidate" ]]; then
      readlink -f "$candidate"
      return
    fi
  done
  ps -eo args= | awk '$1 ~ /(^|\/)node$/ && /robot-api/ { print $1; exit }'
}

NODE_BIN="${NODE_BIN:-$(resolve_node)}"
if [[ -z "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
  echo "找不到 Node.js。请通过 NODE_BIN=/实际/node/路径 重新执行安装脚本。" >&2
  exit 1
fi
export PATH="$(dirname "$NODE_BIN"):$PATH"
echo "使用 Node.js：$NODE_BIN ($("$NODE_BIN" --version))"

FILES=(
  src/index.js
  src/upload.js
  src/image-thumbnail.js
  scripts/build-image-thumbnails.cjs
)
for file in "${FILES[@]}"; do
  test -s "$SOURCE/$file" || { echo "部署包缺少文件：$file" >&2; exit 1; }
done

BACKUP="$(mktemp -d /tmp/home-image-performance-20261128-XXXXXXXX)"
for file in "${FILES[@]}"; do
  if [[ -f "$APP/$file" ]]; then
    mkdir -p "$BACKUP/$(dirname "$file")"
    cp -p "$APP/$file" "$BACKUP/$file"
  fi
done

SERVICE_KIND=""
RESTARTED=0
restart_service() {
  if [[ "$SERVICE_KIND" == "systemd" ]]; then
    systemctl restart robot-api
  elif [[ "$SERVICE_KIND" == "pm2" ]]; then
    pm2 restart robot-api --update-env >/dev/null
  fi
}

restore() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    for file in "${FILES[@]}"; do
      if [[ -f "$BACKUP/$file" ]]; then
        cp -p "$BACKUP/$file" "$APP/$file"
      else
        rm -f "$APP/$file"
      fi
    done
    if [[ "$RESTARTED" == "1" ]]; then restart_service || true; fi
    echo "安装失败，代码已恢复。备份：$BACKUP" >&2
  fi
  exit "$status"
}
trap restore EXIT

for file in "${FILES[@]}"; do
  mkdir -p "$APP/$(dirname "$file")"
  install -m 644 "$SOURCE/$file" "$APP/$file"
  if [[ "$file" == *.js ]]; then node --check "$APP/$file"; fi
done
node --check "$APP/scripts/build-image-thumbnails.cjs"

if command -v ffmpeg >/dev/null 2>&1; then
  UPLOAD_DIR="$APP/public/uploads" \
  COURSE_COVER_DIR="$APP/public/images/course-cover" \
  IMAGE_THUMB_DIR="$APP/data/image-thumbnails" \
  FFMPEG_PATH="$(command -v ffmpeg)" \
  node "$APP/scripts/build-image-thumbnails.cjs" --limit=500
else
  echo "警告：服务器没有 ffmpeg，首页暂时回退原图；安装继续，现有功能不受影响。" >&2
fi

if systemctl list-unit-files robot-api.service >/dev/null 2>&1 \
  && systemctl cat robot-api.service >/dev/null 2>&1; then
  SERVICE_KIND="systemd"
elif command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
  SERVICE_KIND="pm2"
else
  echo "未找到 robot-api 的 systemd 或 PM2 服务" >&2
  exit 1
fi

restart_service
RESTARTED=1
healthy=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 8 "$PUBLIC_BASE_URL/api/settings" >/dev/null; then
    healthy=1
    break
  fi
  sleep 2
done
[[ "$healthy" == "1" ]] || { echo "robot-api 健康检查失败" >&2; exit 1; }

trap - EXIT
echo "首页封面性能更新已部署：单图懒加载 + 480px JPEG 缩略图。"
echo "原图、数据库、.env、证书和上传目录均未覆盖。"
echo "代码备份：$BACKUP"
