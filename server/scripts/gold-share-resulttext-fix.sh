#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
FILE="$APP/public/admin/index.html"
BACKUP="/tmp/gold-share-resulttext-$(date +%Y%m%d%H%M%S).html"

test -f "$FILE" || { echo "未找到 $FILE"; exit 1; }
cp -a "$FILE" "$BACKUP"

node - "$FILE" <<'NODE'
const fs = require('node:fs');
const vm = require('node:vm');
const file = process.argv[2];
let source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

if (source.includes('const resultText = syncState.lastSuccessAt')) {
  console.log('resultText 声明已存在');
} else {
  const marker = '    const syncResult = syncState.result || {};';
  const declaration = `    const resultText = syncState.lastSuccessAt
      ? \`\${syncResult.latestDate || '—'} · 新增\${Number(syncResult.created) || 0} / 更新\${Number(syncResult.updated) || 0} / 保留\${Number(syncResult.skipped) || 0}\`
      : '尚无成功记录';`;
  const index = source.indexOf(marker);
  if (index < 0) throw new Error('找不到 syncResult 声明位置');
  const insertAt = index + marker.length;
  source = `${source.slice(0, insertAt)}\n${declaration}${source.slice(insertAt)}`;
}

for (const script of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
  new vm.Script(script[1]);
}
const temporary = `${file}.tmp-${process.pid}`;
fs.writeFileSync(temporary, source);
fs.renameSync(temporary, file);
console.log('后台页面 resultText 声明已修复');
NODE

echo "已更新：$FILE"
echo "备份：$BACKUP"
