#!/usr/bin/env bash
set -euo pipefail
APP=/www/wwwroot/app.nankaitechschool.com
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
PY=/opt/live-replay-quarkpan-test/venv/bin/python
test -f "$APP/scripts/quarkpan-replay.py"
test -s "$SOURCE/scripts/quarkpan_hash.py"
test -s "$SOURCE/scripts/quarkpan_resume.py"
test -s "$SOURCE/scripts/quarkpan-replay.py"
"$PY" -c 'from importlib.metadata import version; assert version("quarkpan") == "1.0.5", "QuarkPan 版本不匹配"'
"$PY" "$SOURCE/scripts/quarkpan_hash.py"
"$PY" -c 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' "$SOURCE/scripts/quarkpan-replay.py"
BACKUP=$(mktemp -d "$APP/backup-quarkpan-hash.XXXXXXXX")
cp -p "$APP/scripts/quarkpan-replay.py" "$BACKUP/"
if [[ -f "$APP/scripts/quarkpan_hash.py" ]]; then cp -p "$APP/scripts/quarkpan_hash.py" "$BACKUP/"; fi
install -m 644 "$SOURCE/scripts/quarkpan_hash.py" "$APP/scripts/quarkpan_hash.py.new"
mv "$APP/scripts/quarkpan_hash.py.new" "$APP/scripts/quarkpan_hash.py"
runuser -u www -- "$PY" "$APP/scripts/quarkpan_hash.py"
install -m 644 "$SOURCE/scripts/quarkpan_resume.py" "$APP/scripts/quarkpan_resume.py"
install -m 644 "$SOURCE/scripts/quarkpan-replay.py" "$APP/scripts/quarkpan-replay.py.new"
mv "$APP/scripts/quarkpan-replay.py.new" "$APP/scripts/quarkpan-replay.py"
echo "优化安装完成，备份：$BACKUP"
echo '无需重启服务；当前上传不受影响，新启动的上传会使用优化版。'
echo '未修改笔记、授权信息、上传记录，也未开启批量任务。'
