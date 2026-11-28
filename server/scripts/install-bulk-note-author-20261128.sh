#!/usr/bin/env bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
ADMIN_ROUTE="$APP/src/routes/admin.js"
ADMIN_INDEX="$APP/public/admin/index.html"
BULK_PAGE="$APP/public/admin/bulk-author.html"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="$(mktemp -d "/tmp/bulk-note-author-$STAMP-XXXXXXXX")"
RESTARTED=0
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOCAL_HTML="${BULK_AUTHOR_HTML_SOURCE:-$SCRIPT_DIR/../public/admin/bulk-author.html}"
HTML_URL="https://raw.githubusercontent.com/geekhao1990/robot/codex/simplified-miniapp/server/public/admin/bulk-author.html"

test -f "$ADMIN_ROUTE" || { echo "缺少文件：$ADMIN_ROUTE" >&2; exit 1; }
test -f "$ADMIN_INDEX" || { echo "缺少文件：$ADMIN_INDEX" >&2; exit 1; }

NODE_BIN=""
for candidate in \
  "$(command -v node 2>/dev/null || true)" \
  /opt/node-v22.18.0-linux-x64-glibc-217/bin/node \
  /www/server/nodejs/v22*/bin/node \
  /usr/local/bin/node \
  /usr/bin/node
do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    NODE_BIN="$candidate"
    break
  fi
done
if [ -z "$NODE_BIN" ]; then
  echo "未找到可执行的 Node.js，未修改任何文件" >&2
  exit 1
fi

mkdir -p "$BACKUP/files/src/routes" "$BACKUP/files/public/admin"
cp -a "$ADMIN_ROUTE" "$BACKUP/files/src/routes/admin.js"
cp -a "$ADMIN_INDEX" "$BACKUP/files/public/admin/index.html"
if [ -f "$BULK_PAGE" ]; then
  cp -a "$BULK_PAGE" "$BACKUP/files/public/admin/bulk-author.html"
fi
if [ -f "$LOCAL_HTML" ] && [ -s "$LOCAL_HTML" ]; then
  cp -a "$LOCAL_HTML" "$BACKUP/bulk-author.html"
else
  curl -fsSL --max-time 30 "$HTML_URL" -o "$BACKUP/bulk-author.html" || true
fi
test -s "$BACKUP/bulk-author.html" || {
  echo "缺少批量换作者页面：$LOCAL_HTML；也无法从 GitHub 下载" >&2
  exit 1
}

detect_port() {
  local saved pid cwd command_line
  if [ -f "$APP/.env" ]; then
    saved="$(awk -F= '$1=="PORT"{print $2;exit}' "$APP/.env" 2>/dev/null | tr -d '\r\"' || true)"
    if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
      printf '%s\n' "$saved"
      return
    fi
  fi
  for pid in $(pgrep -x node 2>/dev/null || true); do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    command_line="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    if [ "$cwd" = "$APP" ] || printf '%s' "$command_line" | grep -Fq "$APP/src/index.js"; then
      saved="$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | awk -F= '$1=="PORT"{print $2;exit}' | tr -d '\r\"' || true)"
      if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
        printf '%s\n' "$saved"
        return
      fi
      if command -v ss >/dev/null 2>&1; then
        saved="$(ss -ltnp 2>/dev/null | awk -v p="pid=$pid," '$0 ~ p {print $4}' | sed 's/.*://' | head -1)"
        if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
          printf '%s\n' "$saved"
          return
        fi
      fi
    fi
  done
  printf '3000\n'
}

restart_service() {
  if command -v systemctl >/dev/null 2>&1 && systemctl cat robot-api.service >/dev/null 2>&1; then
    systemctl restart robot-api
  elif command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    echo "未找到 robot-api 服务，请在宝塔中手动重启 Node 服务" >&2
    return 1
  fi
  RESTARTED=1
}

restore_files() {
  mkdir -p "$APP/src/routes" "$APP/public/admin"
  cp -a "$BACKUP/files/src/routes/admin.js" "$ADMIN_ROUTE"
  cp -a "$BACKUP/files/public/admin/index.html" "$ADMIN_INDEX"
  if [ -f "$BACKUP/files/public/admin/bulk-author.html" ]; then
    cp -a "$BACKUP/files/public/admin/bulk-author.html" "$BULK_PAGE"
  else
    rm -f "$BULK_PAGE"
  fi
}

on_exit() {
  status=$?
  if [ "$status" -ne 0 ]; then
    restore_files
    if [ "$RESTARTED" = "1" ]; then
      restart_service >/dev/null 2>&1 || true
    fi
    echo "安装失败，原文件已恢复。备份：$BACKUP" >&2
  fi
  exit "$status"
}
trap on_exit EXIT

APP_DIR="$APP" BULK_HTML_FILE="$BACKUP/bulk-author.html" "$NODE_BIN" <<'PATCH_BULK_AUTHOR'
const fs = require('node:fs');
const path = require('node:path');

const app = path.resolve(process.env.APP_DIR || '');
const routeFile = path.join(app, 'src/routes/admin.js');
const indexFile = path.join(app, 'public/admin/index.html');
const bulkFile = path.join(app, 'public/admin/bulk-author.html');

function atomicWrite(file, content) {
  const stat = fs.statSync(file);
  const temporary = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, content, { mode: stat.mode });
    try { fs.chownSync(temporary, stat.uid, stat.gid); } catch (_) {}
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

let routeSource = fs.readFileSync(routeFile, 'utf8');
const routeMarker = "router.put('/api/admin/notes/bulk-author'";
if (!routeSource.includes(routeMarker)) {
  const dynamicRoute = /(\r?\n)(  router\.put\('\/api\/admin\/notes\/:id',)/;
  const match = routeSource.match(dynamicRoute);
  if (!match) throw new Error('线上 routes/admin.js 结构不匹配，未安装');
  const index = routeSource.indexOf(match[2], match.index);
  const eol = routeSource.includes('\r\n') ? '\r\n' : '\n';
  const route = [
    "  router.put('/api/admin/notes/bulk-author', async (ctx) => {",
    '    requireAuth(ctx);',
    '    const d = db.get();',
    '    const b = ctx.body || {};',
    '    const noteIds = Array.isArray(b.noteIds)',
    '      ? [...new Set(b.noteIds.map((id) => String(id || \'\').trim()).filter(Boolean))]',
    '      : [];',
    "    if (!noteIds.length) throw new HttpError(400, '请至少选择一篇笔记');",
    "    if (noteIds.length > 5000) throw new HttpError(400, '单次最多修改5000篇笔记');",
    '    const author = d.users.find((user) => user.id === b.authorId && user.official === true);',
    "    if (!author) throw new HttpError(400, '请选择有效的官方作者账号');",
    '    const selected = new Set(noteIds);',
    '    const updatedIds = new Set();',
    '    for (const note of d.notes) {',
    '      if (!selected.has(note.id)) continue;',
    '      note.authorId = author.id;',
    '      note.author = { id: author.id, name: author.name, avatar: author.avatar };',
    '      updatedIds.add(note.id);',
    '    }',
    "    if (!updatedIds.size) throw new HttpError(404, '所选笔记不存在');",
    '    await db.save();',
    '    return {',
    '      updated: updatedIds.size,',
    '      missingIds: noteIds.filter((id) => !updatedIds.has(id)),',
    '      author: { id: author.id, name: author.name, avatar: author.avatar },',
    '    };',
    '  });',
    '',
  ].join(eol);
  routeSource = routeSource.slice(0, index) + route + routeSource.slice(index);
  atomicWrite(routeFile, routeSource);
}

let indexSource = fs.readFileSync(indexFile, 'utf8');
if (!indexSource.includes('/admin/bulk-author.html')) {
  const notesNav = /([ \t]*)<div class="nav-item" data-view="notes"[^>]*>[^\r\n]*<\/div>/;
  const match = indexSource.match(notesNav);
  if (!match) throw new Error('线上 admin/index.html 结构不匹配，未安装');
  const itemIndex = match.index + match[0].length;
  const lineBreak = indexSource.slice(itemIndex, itemIndex + 2) === '\r\n' ? '\r\n' : '\n';
  const navItem = `${lineBreak}${match[1]}<div class="nav-item" onclick="location.href='/admin/bulk-author.html'">🔁 批量换作者</div>`;
  indexSource = indexSource.slice(0, itemIndex) + navItem + indexSource.slice(itemIndex);
  atomicWrite(indexFile, indexSource);
}

const html = fs.readFileSync(process.env.BULK_HTML_FILE, 'utf8');
for (const marker of ['批量换作者', '全选当前筛选', 'bulk-author', 'authorSelect']) {
  if (!html.includes(marker)) throw new Error(`内置页面不完整：缺少 ${marker}`);
}
const indexPath = path.dirname(indexFile);
const indexStat = fs.statSync(indexFile);
const temporary = `${bulkFile}.tmp-${process.pid}`;
try {
  fs.writeFileSync(temporary, html, { mode: 0o644 });
  try { fs.chownSync(temporary, indexStat.uid, indexStat.gid); } catch (_) {}
  fs.renameSync(temporary, bulkFile);
} finally {
  if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
}

console.log(`批量换作者接口和后台页面已写入：${indexPath}`);
PATCH_BULK_AUTHOR

"$NODE_BIN" --check "$ADMIN_ROUTE"
grep -Fq "router.put('/api/admin/notes/bulk-author'" "$ADMIN_ROUTE"
grep -Fq "/admin/bulk-author.html" "$ADMIN_INDEX"
test -s "$BULK_PAGE"

if [ "${SKIP_RESTART:-0}" = "1" ]; then
  trap - EXIT
  echo "补丁和语法检查通过，未重启服务。备份：$BACKUP"
  exit 0
fi

restart_service
PORT_NUMBER="$(detect_port)"
healthy=0
for _ in $(seq 1 20); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done
if [ "$healthy" -ne 1 ]; then
  echo "robot-api 健康检查失败" >&2
  exit 1
fi

trap - EXIT
echo "部署完成：后台左侧已增加“批量换作者”，也可直接打开 /admin/bulk-author.html"
echo "服务端口：$PORT_NUMBER；备份：$BACKUP"
