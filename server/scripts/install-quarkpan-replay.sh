#!/usr/bin/env bash
set -euo pipefail
APP=/www/wwwroot/app.nankaitechschool.com
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
PY=/opt/live-replay-quarkpan-test/venv/bin/python
test -f "$APP/src/live-replay.js"
test -x "$PY"
test -s "$SOURCE/src/replay-quark.js"
test -s "$SOURCE/scripts/quarkpan-replay.py"
test -s "$SOURCE/scripts/quarkpan_hash.py"
test -s "$SOURCE/scripts/quarkpan_resume.py"
"$PY" "$SOURCE/scripts/quarkpan_hash.py"
node --check "$SOURCE/src/replay-quark.js"
"$PY" -c 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' "$SOURCE/scripts/quarkpan-replay.py"
BACKUP=$(mktemp -d "$APP/backup-quarkpan-adapter-XXXXXXXX")
cp -p "$APP/src/replay-quark.js" "$BACKUP/replay-quark.js"
if [[ -f "$APP/.env" ]]; then cp -p "$APP/.env" "$BACKUP/env"; fi
chmod 700 "$BACKUP"
mkdir -p "$APP/scripts"
if [[ -f "$APP/scripts/quarkpan-replay.py" ]]; then cp -p "$APP/scripts/quarkpan-replay.py" "$BACKUP/quarkpan-replay.py"; fi
cp "$SOURCE/src/replay-quark.js" "$APP/src/replay-quark.js"
cp "$SOURCE/scripts/quarkpan-replay.py" "$APP/scripts/quarkpan-replay.py"
install -m 644 "$SOURCE/scripts/quarkpan_hash.py" "$APP/scripts/quarkpan_hash.py"
install -m 644 "$SOURCE/scripts/quarkpan_resume.py" "$APP/scripts/quarkpan_resume.py"
chmod 644 "$APP/scripts/quarkpan-replay.py" "$APP/src/replay-quark.js"
runuser -u www -- "$PY" "$APP/scripts/quarkpan-replay.py" get-user-info
node - "$APP/.env" <<'NODE'
const fs = require('fs'), file = process.argv[2];
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
for (const [key, value] of Object.entries({QUARK_PROVIDER:'quarkpan', QUARKPAN_PYTHON:'/opt/live-replay-quarkpan-test/venv/bin/python', QUARKPAN_STATE_DIR:'/var/lib/live-replay-quarkpan'})) {
  const pattern = new RegExp('^\\s*(?:export\\s+)?' + key + '\\s*=.*$', 'gm');
  text = text.replace(pattern, '').trimEnd() + '\n' + key + '=' + value + '\n';
}
fs.writeFileSync(file, text, {mode:0o600});
NODE
chown www:www "$APP/.env"
chmod 600 "$APP/.env"
echo "安装与授权检查通过。备份：$BACKUP"
echo '已设置 QuarkPan 上传；未修改笔记、未启用批量任务。'
echo '请执行 systemctl restart robot-api，然后后台检查回放接入，只处理选定的一节课。'
