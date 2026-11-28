#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="/tmp/gold-share-link-$STAMP"
mkdir -p "$BACKUP/src/routes" "$BACKUP/public/admin"
cp -a "$APP/src/gold-share.js" "$BACKUP/src/gold-share.js"
cp -a "$APP/src/routes/admin.js" "$BACKUP/src/routes/admin.js"
cp -a "$APP/public/admin/index.html" "$BACKUP/public/admin/index.html"

restore_files() {
  cp -a "$BACKUP/src/gold-share.js" "$APP/src/gold-share.js"
  cp -a "$BACKUP/src/routes/admin.js" "$APP/src/routes/admin.js"
  cp -a "$BACKUP/public/admin/index.html" "$APP/public/admin/index.html"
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

APP_DIR="$APP" node <<'PATCH_LINK'
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.APP_DIR;
const file = path.join(root, 'src/gold-share.js');
let source = fs.readFileSync(file, 'utf8');

if (source.includes('const feishuTokenCache = new Map();')) {
  const start = source.indexOf('const feishuTokenCache = new Map();');
  const end = source.indexOf('async function sendPosterToChannel', start);
  if (start < 0 || end < 0) throw new Error('gold-share.js 飞书图片逻辑版本不匹配');
  source = source.slice(0, start) + source.slice(end);
}

const uploadBlock = `  const hasFeishuUpload = Boolean(
    String(settings.replayFeishuAppId || process.env.FEISHU_APP_ID || '').trim()
    && String(settings.replayFeishuAppSecret || process.env.FEISHU_APP_SECRET || '').trim(),
  );
  const imageKey = hasFeishuUpload ? await uploadFeishuImage({ settings, poster, request }) : '';
`;
source = source.replace(uploadBlock, '');

const imageParagraph = `      imageKey
        ? [{ tag: 'img', image_key: imageKey }]
        : [{ tag: 'a', text: \`查看\${poster.record.date}今日金手指\`, href: poster.url }],`;
source = source.replace(imageParagraph, `      [{ tag: 'a', text: \`查看\${poster.record.date}今日金手指\`, href: poster.url }],`);

source = source.replace(
  `[{ tag: 'a', text: '查看金手指分享图', href: poster.url }]`,
  `[{ tag: 'a', text: \`查看\${poster.record.date}今日金手指\`, href: poster.url }]`,
);

fs.writeFileSync(file, source);
PATCH_LINK

APP_DIR="$APP" node <<'REMOVE_FEISHU_APP_FIELDS'
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.APP_DIR;
const edit = (file, fn) => {
  const target = path.join(root, file);
  fs.writeFileSync(target, fn(fs.readFileSync(target, 'utf8')));
};

edit('src/routes/admin.js', source => source
  .replace(`      replayFeishuAppId: String(settings.replayFeishuAppId || process.env.FEISHU_APP_ID || '').trim(),
      replayFeishuAppSecretConfigured: !!(settings.replayFeishuAppSecret || process.env.FEISHU_APP_SECRET),
`, '')
  .replace(/    const savedSettings = d\.settings \|\| \{\};\n    const feishuAppId[\s\S]*?const urlSupplied = Object\.prototype\.hasOwnProperty\.call\(b, 'darkFundCloseApiUrl'\);/, `    const urlSupplied = Object.prototype.hasOwnProperty.call(b, 'darkFundCloseApiUrl');`)
  .replace(`      replayFeishuAppId: feishuAppId,
      replayFeishuAppSecret: feishuAppSecretFinal,
`, ''));

edit('public/admin/index.html', source => source
  .replace(/        <div class="field">\n          <label for="settingReplayFeishuAppId">[\s\S]*?<\/div>\n        <div class="field">\n          <label for="settingReplayFeishuAppSecret">[\s\S]*?<\/div>\n/, '')
  .replace(`    replayFeishuAppId: document.getElementById('settingReplayFeishuAppId').value.trim(),
    replayFeishuAppSecret: document.getElementById('settingReplayFeishuAppSecret').value,
`, '')
  .replace(`      const feishuSecretField = document.getElementById('settingReplayFeishuAppSecret');
      if (feishuSecretField && saved.replayFeishuAppSecretConfigured && feishuSecretField.value === body.replayFeishuAppSecret) {
        feishuSecretField.value = '';
        feishuSecretField.placeholder = '已配置，留空保留';
      }
`, ''));
REMOVE_FEISHU_APP_FIELDS

cd "$APP"
node --check src/gold-share.js
node --check src/routes/admin.js
grep -q '查看${poster.record.date}今日金手指' src/gold-share.js

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  echo "链接消息代码检查通过，未重启服务"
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
    echo "已回滚为链接消息，服务端口：$PORT_NUMBER"
    echo "备份：$BACKUP"
    exit 0
  fi
  sleep 1
done
echo "健康检查失败"
exit 1
