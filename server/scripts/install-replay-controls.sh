#!/usr/bin/env bash
set -euo pipefail
APP=/www/wwwroot/app.nankaitechschool.com
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
PY=/opt/live-replay-quarkpan-test/venv/bin/python
test -f "$APP/src/live-replay.js"
if pgrep -f '[q]uarkpan-replay.py upload' >/dev/null; then
  echo '当前正在上传，请等任务结束或失败后再安装，避免中断。'; exit 1
fi
FILES=(src/live-replay.js src/live-table-sync.js src/replay-schedule.js src/replay-quark.js public/admin/index.html scripts/quarkpan-replay.py scripts/quarkpan_hash.py scripts/quarkpan_resume.py)
for file in "${FILES[@]}"; do
  test -s "$SOURCE/$file"
  if [[ "$file" == *.js ]]; then node --check "$SOURCE/$file"; fi
  if [[ "$file" == *.py ]]; then "$PY" -c 'import ast,sys; ast.parse(open(sys.argv[1],encoding="utf-8").read())' "$SOURCE/$file"; fi
done
"$PY" "$SOURCE/scripts/quarkpan_hash.py"
"$PY" -c 'from importlib.metadata import version; assert version("quarkpan") == "1.0.5"'
STAGE=$(mktemp -d /tmp/replay-controls-route.XXXXXXXX)
node - "$APP/src/routes/admin.js" "$STAGE/admin.js" <<'NODE'
const fs = require('fs');
const [source, target] = process.argv.slice(2);
let text = fs.readFileSync(source, 'utf8');
if (!text.includes("router.post('/api/admin/live-replay/:id/reset'")) {
  const anchor = "  router.get('/api/admin/notes',";
  if (text.split(anchor).length !== 2) throw new Error('后台路由版本不匹配，未修改文件');
  const route = `  router.post('/api/admin/live-replay/:id/reset', async ctx => {
    requireAuth(ctx);
    if (ctx.body?.confirmed !== true) throw new HttpError(400, '请确认重置');
    try { return await liveReplay.reset(ctx.params.id); }
    catch (e) { throw new HttpError(400, e.message); }
  });
`;
  text = text.replace(anchor, route + anchor);
}
if (!text.includes("router.post('/api/admin/live-replay/:id/source'")) {
  const anchor = "  router.get('/api/admin/notes',";
  if (text.split(anchor).length !== 2) throw new Error('后台路由版本不匹配，未修改文件');
  const route = `  router.post('/api/admin/live-replay/:id/source', async ctx => {
    requireAuth(ctx);
    if (ctx.body?.confirmed !== true || typeof ctx.body?.url !== 'string' || ctx.body.url.length > 2048) throw new HttpError(400, '请确认并填写课程回放地址');
    try { return await liveReplay.supplementSource(ctx.params.id, ctx.body.url.trim()); }
    catch (e) { throw new HttpError(400, e.message); }
  });
`;
  text = text.replace(anchor, route + anchor);
}
fs.writeFileSync(target, text);
NODE
node --check "$STAGE/admin.js"
BACKUP=$(mktemp -d "$APP/backup-replay-controls.XXXXXXXX")
for file in "${FILES[@]}" src/routes/admin.js; do
  mkdir -p "$BACKUP/$(dirname "$file")"
  if [[ -f "$APP/$file" ]]; then cp -p "$APP/$file" "$BACKUP/$file"; fi
done
systemctl stop robot-api
rollback() {
  for file in "${FILES[@]}" src/routes/admin.js; do
    if [[ -f "$BACKUP/$file" ]]; then cp -p "$BACKUP/$file" "$APP/$file"; fi
  done
  systemctl start robot-api
}
trap rollback ERR
for file in "${FILES[@]}"; do
  mkdir -p "$APP/$(dirname "$file")"
  install -m 644 "$SOURCE/$file" "$APP/$file"
done
install -m 644 "$STAGE/admin.js" "$APP/src/routes/admin.js"
runuser -u www -- "$PY" "$APP/scripts/quarkpan_hash.py"
systemctl start robot-api
sleep 2
systemctl is-active --quiet robot-api
trap - ERR
echo "已安装处理／重试及重置按钮。备份：$BACKUP"
echo '未修改 .env、数据库、授权或上传记录；未开启批量任务。请强制刷新后台。'
echo '版本：replay-source-20261108。已增加补充回放源；自动窗口仍为每日15:00—次日09:30。'
