#!/usr/bin/env bash
set -euo pipefail

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="/tmp/sentiment-summary-20261211-$STAMP"
RESTARTED=0
CHANGED=0

fail() {
  echo "$*" >&2
  exit 1
}

FILES=(
  src/live-replay.js
  src/routes/admin.js
  src/routes/ladder.js
  src/sentiment-summary.js
  public/admin/index.html
  public/admin/ladder.js
  public/admin/sentiment-summary.js
  public/admin/sentiment-summary-layout.js
)

AVATARS=(
  dacengzi.jpg
  dahuihui.jpg
  dahuzi.jpg
  fulltime-xiaohai.jpg
  gjie-benzon.jpg
  jiepan-ge.jpg
  jiucaixiajie.jpg
  laoxu.jpg
  miduosong.jpg
  niudi.jpg
  sundaxin.jpg
  tudouge.jpg
  tuge.jpg
  wangxiaoyu-u.jpg
  xiaoreba.jpg
  xiaozhang-chifanyonggang.jpg
  yangdi.jpg
  yeren-ge.jpg
)

[[ -f "$SOURCE/src/index.js" && -d "$SOURCE/public/admin" ]] ||
  fail "部署包目录不正确：$SOURCE"
[[ -f "$APP/src/index.js" && -d "$APP/public/admin" ]] ||
  fail "线上服务目录不正确：$APP"

for file in "${FILES[@]}"; do
  [[ -f "$SOURCE/$file" ]] || fail "部署包缺少文件：$file"
  if [[ "$file" == *.js ]]; then
    node --check "$SOURCE/$file" >/dev/null || fail "语法检查失败：$file"
  fi
done
for avatar in "${AVATARS[@]}"; do
  [[ -s "$SOURCE/public/admin/assets/emotion-avatars/$avatar" ]] ||
    fail "部署包缺少头像：$avatar"
done

mkdir -p "$BACKUP"
while IFS= read -r -d '' file; do
  mkdir -p "$BACKUP/$(dirname "$file")"
  if [[ -e "$APP/$file" ]]; then
    cp -a "$APP/$file" "$BACKUP/$file"
  else
    printf '%s\n' "$file" >> "$BACKUP/.missing"
  fi
done < <({ printf '%s\0' "${FILES[@]}"; for avatar in "${AVATARS[@]}"; do printf '%s\0' "public/admin/assets/emotion-avatars/$avatar"; done; })

restore() {
  local status=$?
  if [[ "$status" -ne 0 && "$CHANGED" == "1" ]]; then
    while IFS= read -r file; do
      rm -f "$APP/$file"
    done < <(cat "$BACKUP/.missing" 2>/dev/null || true)
    while IFS= read -r -d '' backup_file; do
      relative="${backup_file#"$BACKUP"/}"
      mkdir -p "$APP/$(dirname "$relative")"
      cp -a "$backup_file" "$APP/$relative"
    done < <(find "$BACKUP" -type f ! -name '.missing' -print0)
    if [[ "$RESTARTED" == "1" ]]; then
      restart_service >/dev/null 2>&1 || true
    fi
    echo "部署失败，线上代码已恢复。备份：$BACKUP" >&2
  fi
  exit "$status"
}
trap restore EXIT

restart_service() {
  if command -v systemctl >/dev/null 2>&1 &&
     systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl restart robot-api
  elif command -v pm2 >/dev/null 2>&1 &&
       pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env >/dev/null
  else
    fail "未找到 robot-api 服务"
  fi
  RESTARTED=1
}

install -d -m 755 "$APP/public/admin/assets/emotion-avatars"
for file in "${FILES[@]}"; do
  install -d -m 755 "$APP/$(dirname "$file")"
  install -m 644 "$SOURCE/$file" "$APP/$file"
done
for avatar in "${AVATARS[@]}"; do
  install -m 644 "$SOURCE/public/admin/assets/emotion-avatars/$avatar" \
    "$APP/public/admin/assets/emotion-avatars/$avatar"
done
CHANGED=1

restart_service

PORT_NUMBER=3000
if [[ -f "$APP/.env" ]]; then
  SAVED_PORT="$(awk -F= '$1=="PORT"{gsub(/\r/,"",$2);print $2;exit}' "$APP/.env" 2>/dev/null || true)"
  [[ -z "$SAVED_PORT" ]] || PORT_NUMBER="$SAVED_PORT"
fi
HEALTHY=0
for _ in $(seq 1 30); do
  if PORT_NUMBER="$PORT_NUMBER" node -e '
    fetch("http://127.0.0.1:" + process.env.PORT_NUMBER + "/admin/sentiment-summary.js")
      .then(async response => {
        const text = await response.text();
        process.exit(response.ok && text.includes("现有实力") ? 0 : 1);
      })
      .catch(() => process.exit(1));
  '; then
    HEALTHY=1
    break
  fi
  sleep 1
done
[[ "$HEALTHY" == "1" ]] || fail "robot-api 重启后未通过情绪汇总页面健康检查"

trap - EXIT
echo "情绪汇总图功能和当前手工回填审计代码已更新。"
echo "robot-api 已重启并通过健康检查。"
echo "备份：$BACKUP"
