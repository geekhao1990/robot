#!/usr/bin/env bash
set -euo pipefail

SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="$(mktemp -d "/tmp/robot-release-20261128-$STAMP-XXXXXXXX")"
SWAPPED=0
RESTARTED=0
SERVICE_USER=""
SERVICE_GROUP=""
SERVICE_UID=""
SERVICE_GID=""
RELEASE_TAG="20261128-stockmap-src-v5"

echo "发行版：$RELEASE_TAG"

fail() {
  echo "$*" >&2
  exit 1
}

[[ -f "$SOURCE/src/index.js" && -d "$SOURCE/public/admin" ]] ||
  fail "发行包目录不正确：$SOURCE"
[[ -s "$SOURCE/src/data/stock-map.json" ]] ||
  fail "发行包缺少 src/data/stock-map.json，未修改任何线上文件"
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
      print_service_logs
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

print_service_logs() {
  echo "robot-api 最近日志：" >&2
  if command -v systemctl >/dev/null 2>&1 &&
     systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl status robot-api --no-pager -l >&2 || true
    journalctl -u robot-api -n 80 --no-pager >&2 || true
  elif command -v pm2 >/dev/null 2>&1 &&
       pm2 describe robot-api >/dev/null 2>&1; then
    pm2 status >&2 || true
    pm2 logs robot-api --lines 80 --nostream >&2 || true
  fi
}

detect_service_identity() {
  local main_pid=""

  if command -v systemctl >/dev/null 2>&1 &&
     systemctl cat robot-api.service >/dev/null 2>&1; then
    main_pid="$(systemctl show robot-api --property MainPID --value 2>/dev/null || true)"
    SERVICE_USER="$(systemctl show robot-api.service --property User --value 2>/dev/null || true)"
    SERVICE_GROUP="$(systemctl show robot-api.service --property Group --value 2>/dev/null || true)"
  elif command -v pm2 >/dev/null 2>&1 &&
       pm2 describe robot-api >/dev/null 2>&1; then
    main_pid="$(pm2 pid robot-api 2>/dev/null | awk 'NF{print $1;exit}')"
  fi

  # 以当前实际运行的进程为准，兼容 DynamicUser 和单元中的隐藏用户配置。
  if [[ "$main_pid" =~ ^[0-9]+$ && -r "/proc/$main_pid/status" ]]; then
    SERVICE_UID="$(awk '/^Uid:/{print $2;exit}' "/proc/$main_pid/status" 2>/dev/null || true)"
    SERVICE_GID="$(awk '/^Gid:/{print $2;exit}' "/proc/$main_pid/status" 2>/dev/null || true)"
  fi

  if [[ -n "$SERVICE_UID" && -n "$SERVICE_GID" ]]; then
    SERVICE_USER="$(getent passwd "$SERVICE_UID" 2>/dev/null | cut -d: -f1 || true)"
    SERVICE_GROUP="$(getent group "$SERVICE_GID" 2>/dev/null | cut -d: -f1 || true)"
  elif [[ -z "$SERVICE_USER" ]]; then
    SERVICE_USER="$(stat -c '%U' "$APP/data" 2>/dev/null || true)"
  fi
  [[ -n "$SERVICE_UID" || -n "$SERVICE_USER" ]] || SERVICE_USER="root"
  if [[ -z "$SERVICE_GROUP" ]]; then
    SERVICE_GROUP="$(id -gn "$SERVICE_USER" 2>/dev/null || true)"
  fi
  [[ -n "$SERVICE_GROUP" ]] || SERVICE_GROUP="$SERVICE_USER"
  SERVICE_UID="${SERVICE_UID:-$(id -u "$SERVICE_USER" 2>/dev/null || true)}"
  SERVICE_GID="${SERVICE_GID:-$(id -g "$SERVICE_USER" 2>/dev/null || true)}"
  [[ -n "$SERVICE_UID" && -n "$SERVICE_GID" ]] ||
    fail "无法识别 robot-api 运行用户"
  echo "robot-api 运行身份：${SERVICE_USER:-UID $SERVICE_UID} ($SERVICE_UID:$SERVICE_GID)"
}

clear_immutable_flags() {
  local data_root path attrs
  command -v lsattr >/dev/null 2>&1 &&
    command -v chattr >/dev/null 2>&1 || return 0
  data_root="$(readlink -f -- "$APP/data" 2>/dev/null || true)"
  [[ -n "$data_root" && -d "$data_root" ]] || return 0
  while IFS= read -r -d '' path; do
    attrs="$(lsattr -d "$path" 2>/dev/null | awk '{print $1}' || true)"
    if [[ "$attrs" == *i* || "$attrs" == *a* ]]; then
      chattr -ia "$path" ||
        fail "无法解除数据文件不可变属性：$path"
    fi
  done < <(find "$data_root" -print0)
}

ensure_runtime_data_access() {
  local data_root target real_target=""
  data_root="$(readlink -f -- "$APP/data" 2>/dev/null || true)"
  [[ -n "$data_root" && -d "$data_root" ]] ||
    fail "无法解析线上 data 目录，停止服务启动并回滚"
  target="$data_root/db.json"
  if [[ -L "$target" ]]; then
    real_target="$(readlink -f -- "$target" 2>/dev/null || true)"
    [[ -n "$real_target" && -e "$real_target" ]] ||
      fail "data/db.json 是无效符号链接，停止服务启动并回滚"
    chown "$SERVICE_UID:$SERVICE_GID" "$real_target"
    chmod 600 "$real_target"
    chown "$SERVICE_UID:$SERVICE_GID" "$(dirname "$real_target")"
    chmod 700 "$(dirname "$real_target")"
    command -v setfacl >/dev/null 2>&1 &&
      setfacl -b "$real_target" "$(dirname "$real_target")" 2>/dev/null || true
    command -v restorecon >/dev/null 2>&1 &&
      restorecon -F "$real_target" "$(dirname "$real_target")" >/dev/null 2>&1 || true
  fi

  if command -v restorecon >/dev/null 2>&1; then
    restorecon -RF "$data_root" >/dev/null 2>&1 || true
  fi

  local check_script
  check_script='const fs=require("fs"),path=require("path");const target=process.argv[1];const dir=path.dirname(target);const probe=path.join(dir,".robot-api-write-test-"+process.pid);if(fs.existsSync(target)){const fd=fs.openSync(target,"r+");fs.closeSync(fd);}fs.writeFileSync(probe,"",{flag:"wx",mode:0o600});fs.unlinkSync(probe);'
  if [[ "$SERVICE_UID" == "$(id -u)" ]]; then
    "$NODE_BIN" -e "$check_script" "$target"
  elif [[ -n "$SERVICE_USER" ]] && command -v runuser >/dev/null 2>&1; then
    runuser -u "$SERVICE_USER" -- "$NODE_BIN" -e "$check_script" "$target"
  elif command -v setpriv >/dev/null 2>&1; then
    setpriv --reuid="$SERVICE_UID" --regid="$SERVICE_GID" --clear-groups \
      "$NODE_BIN" -e "$check_script" "$target"
  else
    fail "缺少 runuser/setpriv，无法验证 robot-api 数据目录写权限"
  fi || fail "robot-api 运行用户仍无法写入 data/db.json，未重启服务"
}

ensure_runtime_permissions() {
  local data_root
  id -u >/dev/null 2>&1 || return
  [[ "$(id -u)" == "0" ]] ||
    fail "需要 root 权限修复 robot-api 运行文件权限"

  clear_immutable_flags
  mkdir -p "$APP/data" "$APP/public/uploads"
  data_root="$(readlink -f -- "$APP/data" 2>/dev/null || true)"
  [[ -n "$data_root" && -d "$data_root" ]] ||
    fail "无法解析线上 data 目录"
  if command -v setfacl >/dev/null 2>&1; then
    setfacl -bR "$data_root" 2>/dev/null || true
  fi
  chown -h "$SERVICE_UID:$SERVICE_GID" "$APP/data"
  chown "$SERVICE_UID:$SERVICE_GID" "$data_root" "$APP/public/uploads"
  find "$data_root" -exec chown -h "$SERVICE_UID:$SERVICE_GID" {} +
  find "$data_root" -type d -exec chmod 700 {} +
  find "$data_root" -type f -exec chmod 600 {} +
  chown -R "$SERVICE_UID:$SERVICE_GID" "$APP/public/uploads"
  chown -R "$SERVICE_UID:$SERVICE_GID" "$APP/src" "$APP/public/admin"
  ensure_runtime_data_access
}

configure_service_write_access() {
  command -v systemctl >/dev/null 2>&1 &&
    systemctl cat robot-api.service >/dev/null 2>&1 || return 0

  local dropin_dir="/etc/systemd/system/robot-api.service.d"
  local dropin="$dropin_dir/zz-robot-runtime-write.conf"
  local data_root upload_root protect_system read_only_paths paths
  data_root="$(readlink -f -- "$APP/data" 2>/dev/null || true)"
  upload_root="$(readlink -f -- "$APP/public/uploads" 2>/dev/null || true)"
  protect_system="$(systemctl show robot-api --property ProtectSystem --value 2>/dev/null || true)"
  read_only_paths="$(systemctl show robot-api --property ReadOnlyPaths --value 2>/dev/null || true)"
  echo "systemd 文件系统保护：ProtectSystem=${protect_system:-unknown} ReadOnlyPaths=${read_only_paths:-none}"

  paths="$(printf '%s\n' "$APP/data" "$data_root" "$APP/public/uploads" "$upload_root" |
    awk 'NF && !seen[$0]++' | paste -sd' ' -)"
  [[ -n "$paths" ]] || fail "无法生成 robot-api 可写目录配置"

  mkdir -p "$dropin_dir"
  if [[ -f "$dropin" ]]; then
    cp -a "$dropin" "$BACKUP/systemd-zz-robot-runtime-write.conf"
  fi
  printf '%s\n' \
    '[Service]' \
    "# Maintained by the 2026-11-28 release installer." \
    "ReadWritePaths=$paths" > "$dropin"
  systemctl daemon-reload
  echo "已放行 robot-api 写入：$paths"
}

detect_port() {
  local saved pid cwd command_line main_pid
  if [[ -f "$APP/.env" ]]; then
    saved="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
    if [[ "$saved" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$saved"
      return
    fi
  fi

  if command -v systemctl >/dev/null 2>&1 &&
     systemctl cat robot-api.service >/dev/null 2>&1; then
    main_pid="$(systemctl show robot-api --property MainPID --value 2>/dev/null || true)"
  elif command -v pm2 >/dev/null 2>&1 &&
       pm2 describe robot-api >/dev/null 2>&1; then
    main_pid="$(pm2 pid robot-api 2>/dev/null | awk 'NF{print $1;exit}')"
  fi

  for pid in "$main_pid" $(pgrep -f "$APP/src/index.js" 2>/dev/null || true) $(pgrep -x node 2>/dev/null || true); do
    [[ "$pid" =~ ^[0-9]+$ ]] || continue
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    command_line="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    if [[ "$cwd" != "$APP" && "$command_line" != *"$APP/src/index.js"* && "$pid" != "$main_pid" ]]; then
      continue
    fi
    saved="$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | awk -F= '$1=="PORT"{print $2;exit}' | tr -d '\r\"' || true)"
    if [[ "$saved" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$saved"
      return
    fi
    if command -v ss >/dev/null 2>&1; then
      saved="$(ss -ltnp 2>/dev/null | awk -v p="pid=$pid," '$0 ~ p {print $4}' | sed 's/.*://' | head -1)"
      if [[ "$saved" =~ ^[0-9]+$ ]]; then
        printf '%s\n' "$saved"
        return
      fi
    fi
  done
  printf '3000\n'
}

health_check() {
  local port="$1"
  curl -fsS --max-time 5 https://app.nankaitechschool.com/api/settings >/dev/null 2>&1 && return 0
  curl -kfsS --max-time 5 --resolve app.nankaitechschool.com:443:127.0.0.1 \
    https://app.nankaitechschool.com/api/settings >/dev/null 2>&1 && return 0
  curl -fsS --max-time 3 "http://127.0.0.1:$port/api/settings" >/dev/null 2>&1 && return 0
  return 1
}

trap on_exit EXIT

cp -a "$SOURCE/src" "$APP/src"
cp -a "$SOURCE/public" "$APP/public"

[[ -s "$APP/src/data/stock-map.json" ]] ||
  fail "替换后缺少 src/data/stock-map.json，停止服务启动并回滚"
"$NODE_BIN" -e "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))" \
  "$APP/src/data/stock-map.json" ||
  fail "股票映射 JSON 无效，停止服务启动并回滚"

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

mkdir -p "$APP/data"
install -m 600 "$SOURCE/src/data/stock-map.json" "$APP/data/stock-map.json"

[[ -f "$APP/.env" ]] || echo "警告：$APP/.env 不存在，服务可能无法连接数据库。"
[[ -d "$APP/node_modules" ]] || echo "警告：$APP/node_modules 不存在；依赖未变化时请确认服务仍可启动。"
detect_service_identity
ensure_runtime_permissions
configure_service_write_access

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
  if health_check "$PORT_NUMBER"; then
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
