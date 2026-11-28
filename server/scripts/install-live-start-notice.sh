#!/bin/bash
set -euo pipefail

APP="${1:-/www/wwwroot/app.nankaitechschool.com}"
SERVER="$APP"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP="/tmp/live-start-notice-$STAMP"

for file in src/course-policy.js src/replay-dingtalk.js src/index.js public/admin/index.html; do
  test -f "$SERVER/$file" || { echo "缺少文件：$SERVER/$file"; exit 1; }
done

mkdir -p "$BACKUP/src" "$BACKUP/public/admin"
cp "$SERVER/src/course-policy.js" "$BACKUP/src/course-policy.js"
cp "$SERVER/src/replay-dingtalk.js" "$BACKUP/src/replay-dingtalk.js"
cp "$SERVER/src/index.js" "$BACKUP/src/index.js"
cp "$SERVER/public/admin/index.html" "$BACKUP/public/admin/index.html"
if test -f "$SERVER/src/live-start-notice.js"; then
  cp "$SERVER/src/live-start-notice.js" "$BACKUP/src/live-start-notice.js"
  echo "1" > "$BACKUP/had-live-start-notice"
fi

cat > "$SERVER/src/live-start-notice.js" <<'LIVE_START_NOTICE_JS'
const db = require('./db');
const { liveTableConfig } = require('./gold-finger-sync');
const { isLiveCourse, courseTitle } = require('./live-course');
const { CHANNELS, postText } = require('./replay-dingtalk');

const CHECK_INTERVAL_MS = 30 * 1000;
const LEAD_TIME_MS = 10 * 60 * 1000;
const DELIVERY_KEY = 'liveStartNoticeDeliveries';

function startTimestamp(note, room) {
  const value = String(note?.liveStartTime || room?.startTime || '');
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})$/);
  if (!match) return NaN;
  return Date.parse(`${match[1]}T${match[2]}:${match[3]}:00+08:00`);
}

function liveUrl(room, baseUrl) {
  try {
    const base = new URL(baseUrl);
    const target = new URL(String(room?.play || ''), base.origin);
    if (target.origin !== base.origin ||
        target.pathname !== '/livetable/play' ||
        target.searchParams.get('room') !== String(room?.room || '')) {
      return '';
    }
    return target.href;
  } catch {
    return '';
  }
}

function teachersFor(note, room) {
  const fromNote = Array.isArray(note?.liveAnchors) ? note.liveAnchors : [];
  const fromRoom = Array.isArray(room?.anchors) ? room.anchors : [];
  return [...new Set([...fromNote, ...fromRoom]
    .map(value => String(value || '').trim())
    .filter(Boolean))].join('、') || '老师';
}

function noticeText(note, room, url) {
  const title = courseTitle(note?.title, note?.liveStartTime || room?.startTime) || '直播课';
  return `${title}\n老师：${teachersFor(note, room)}\n直播地址：${url}\n错过直播会发送网盘地址，请耐心等待`;
}

function createService({
  store = db,
  request = fetch,
  now = Date.now,
  sourceBaseUrl = '',
  timers = { setInterval, clearInterval },
  logger = console,
} = {}) {
  let timer;
  let running;

  async function deliver(note, room, baseUrl, timestamp) {
    const data = store.get();
    if (data.settings?.reviewModeEnabled === true) return;
    const url = liveUrl(room, baseUrl);
    if (!url) return;
    const settings = data.settings || {};
    const configured = Object.entries(CHANNELS)
      .filter(([, channel]) => Boolean(settings[channel.setting]));
    if (!configured.length) return;

    const startTime = String(note.liveStartTime || room.startTime);
    const key = `${note.id}:${startTime}`;
    const deliveries = data[DELIVERY_KEY] || (data[DELIVERY_KEY] = {});
    const record = deliveries[key] || (deliveries[key] = {
      noteId: note.id,
      room: String(room.room || ''),
      startTime,
      liveUrl: url,
      channels: {},
      createdAt: timestamp,
    });
    if (record.liveUrl !== url || record.startTime !== startTime) return;

    const content = noticeText(note, room, url);
    let changed = false;
    await Promise.all(configured.map(async ([name, channel]) => {
      const current = record.channels[name];
      if (current?.state === 'sent' || current?.state === 'unknown') return;
      try {
        const error = await postText(name, settings[channel.setting], content, request);
        record.channels[name] = error
          ? { state: 'failed', error, updatedAt: timestamp }
          : { state: 'sent', error: '', updatedAt: timestamp };
      } catch {
        record.channels[name] = {
          state: 'unknown',
          error: `发送结果未确认，请先查看${channel.label}群`,
          updatedAt: timestamp,
        };
      }
      changed = true;
    }));
    record.updatedAt = timestamp;
    if (changed) await store.save();
  }

  async function run(timestamp) {
    const data = store.get();
    if (data.settings?.reviewModeEnabled === true) return;
    const baseUrl = sourceBaseUrl || liveTableConfig().baseUrl;
    if (!baseUrl) return;
    const rooms = new Map(Object.values(data.liveTableRooms || {})
      .filter(room => room?.noteId)
      .map(room => [room.noteId, room]));
    for (const note of data.notes || []) {
      if (!isLiveCourse(note)) continue;
      const room = rooms.get(note.id);
      if (!room) continue;
      const startsAt = startTimestamp(note, room);
      if (!Number.isFinite(startsAt) || timestamp < startsAt - LEAD_TIME_MS || timestamp >= startsAt) continue;
      await deliver(note, room, baseUrl, timestamp);
    }
  }

  function tick(timestamp = now()) {
    if (running) return running;
    running = run(timestamp)
      .catch(error => logger.error?.('[直播开课通知] 发送失败', error))
      .finally(() => {
        running = null;
      });
    return running;
  }

  function start() {
    if (timer) return;
    tick();
    timer = timers.setInterval(() => tick(), CHECK_INTERVAL_MS);
    timer?.unref?.();
  }

  async function stop() {
    if (timer) timers.clearInterval(timer);
    timer = null;
    await running;
  }

  return { tick, start, stop };
}

module.exports = Object.assign(createService(), {
  createService,
  startTimestamp,
  liveUrl,
  noticeText,
  LEAD_TIME_MS,
  CHECK_INTERVAL_MS,
  DELIVERY_KEY,
});
LIVE_START_NOTICE_JS

SERVER_DIR="$SERVER" node <<'PATCH_NODE'
const fs = require('fs');
const path = require('path');
const root = process.env.SERVER_DIR;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, value) => fs.writeFileSync(path.join(root, file), value);
const replaceOnce = (file, before, after, marker) => {
  let source = read(file);
  if (marker && source.includes(marker)) return;
  if (!source.includes(before)) throw new Error(`${file} 与当前版本不匹配`);
  source = source.replace(before, after);
  write(file, source);
};

{
  const file = 'src/course-policy.js';
  let source = read(file);
  if (!source.includes('const roomNames=Object.values(data.liveTableRooms||{})')) {
    const start = source.indexOf('function candidates(data, date){');
    const end = source.indexOf('\nfunction ensureRotation', start);
    if (start < 0 || end < 0) throw new Error(`${file} 与当前版本不匹配`);
    source = source.slice(0, start) + `function candidates(data, date){
  const live=require('./live-course');
  const noteNames=(data.notes||[])
    .filter(n=>live.isLiveCourse(n)&&n.visible!==false&&courseDate(n)===date)
    .flatMap(n=>Array.isArray(n.liveAnchors)?n.liveAnchors:[])
    .map(n=>String(n).trim()).filter(Boolean);
  // The synced room list is authoritative for the current timetable. Keep its
  // teachers selectable even when the matching note is hidden by review mode.
  const roomNames=Object.values(data.liveTableRooms||{})
    .filter(room=>String(room?.startTime||'').slice(0,10)===date)
    .flatMap(room=>Array.isArray(room?.anchors)?room.anchors:[])
    .map(n=>String(n).trim()).filter(Boolean);
  return [...new Set([...noteNames,...roomNames])].sort();
}
` + source.slice(end);
    write(file, source);
  }
}

replaceOnce(
  'src/replay-dingtalk.js',
  'module.exports = { CHANNELS, createRobot };',
  'module.exports = { CHANNELS, createRobot, postText };',
  'module.exports = { CHANNELS, createRobot, postText };'
);

{
  const file = 'src/index.js';
  let source = read(file);
  if (!source.includes("const liveStartNotice = require('./live-start-notice');")) {
    const anchor = "const liveReplay = require('./live-replay');";
    if (!source.includes(anchor)) throw new Error(`${file} 与当前版本不匹配`);
    source = source.replace(anchor, `${anchor}\nconst liveStartNotice = require('./live-start-notice');`);
  }
  if (!source.includes('liveStartNotice.start();')) {
    if (!source.includes('      liveReplay.start();')) throw new Error(`${file} 缺少回放启动入口`);
    source = source.replace('      liveReplay.start();', '      liveReplay.start();\n      liveStartNotice.start();');
  }
  if (!source.includes('await liveStartNotice.stop();')) {
    if (!source.includes('  await liveReplay.stop();')) throw new Error(`${file} 缺少回放停止入口`);
    source = source.replace('  await liveReplay.stop();', '  await liveReplay.stop();\n  await liveStartNotice.stop();');
  }
  write(file, source);
}

{
  const file = 'public/admin/index.html';
  let source = read(file);
  if (!source.includes('const teacherOptions = Array.isArray(_dailyFreeTeacher.options)')) {
    const start = source.indexOf('  const teacherControl = _dailyFreeTeacher.options && _dailyFreeTeacher.options.length');
    const end = source.indexOf('  const rows = pageItems.map', start);
    if (start < 0 || end < 0) throw new Error(`${file} 与当前版本不匹配`);
    source = source.slice(0, start) + `  const teacherOptions = Array.isArray(_dailyFreeTeacher.options) ? _dailyFreeTeacher.options : [];
  const teacherControl = \`<div class="card" style="margin-bottom:16px;padding:16px;border-left:4px solid #ff2442">
        <strong>今日免费老师：\${esc(_dailyFreeTeacher.selected || '未设置')}</strong>
        \${_dailyFreeTeacher.allFreeActive ? '<span class="tag" style="margin-left:10px">直播课限时全免费中</span>' : ''}
        <div class="toolbar" style="margin-top:12px">
          <select id="dailyFreeTeacherSelect" \${teacherOptions.length ? '' : 'disabled'}>\${teacherOptions.length
            ? teacherOptions.map(value => \`<option value="\${esc(value)}" \${value === _dailyFreeTeacher.selected ? 'selected' : ''}>\${esc(value)}</option>\`).join('')
            : '<option value="">当前课表暂无老师</option>'}</select>
          <button class="btn-primary" onclick="changeDailyFreeTeacher(this)" \${teacherOptions.length ? '' : 'disabled'}>更换今日免费老师</button>
        </div>
      </div>\`;
` + source.slice(end);
    write(file, source);
  }
}
PATCH_NODE

cd "$SERVER"
node --check src/course-policy.js
node --check src/replay-dingtalk.js
node --check src/live-start-notice.js
node --check src/index.js
node -e "require('./src/live-start-notice'); require('./src/course-policy'); require('./src/replay-dingtalk')"

detect_port() {
  local saved pid cwd cmd
  if [ -f "$SERVER/.env" ]; then
    saved="$(awk -F= '$1=="PORT"{print $2;exit}' "$SERVER/.env" 2>/dev/null | tr -d '\r\"' || true)"
    if printf '%s' "$saved" | grep -Eq '^[0-9]+$'; then
      printf '%s\n' "$saved"
      return
    fi
  fi
  for pid in $(pgrep -x node 2>/dev/null || true); do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    if [ "$cwd" = "$SERVER" ] || printf '%s' "$cmd" | grep -Fq "$SERVER/src/index.js"; then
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

PORT_NUMBER="$(detect_port)"

restart_service() {
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 restart robot-api --update-env
  else
    systemctl restart robot-api
  fi
}

if test "${SKIP_RESTART:-0}" != "1"; then
  restart_service
  for _ in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:$PORT_NUMBER/api/settings" >/dev/null 2>&1; then
      echo "部署完成，服务端口：$PORT_NUMBER。备份：$BACKUP"
      exit 0
    fi
    sleep 1
  done
  cp "$BACKUP/src/course-policy.js" "$SERVER/src/course-policy.js"
  cp "$BACKUP/src/replay-dingtalk.js" "$SERVER/src/replay-dingtalk.js"
  cp "$BACKUP/src/index.js" "$SERVER/src/index.js"
  cp "$BACKUP/public/admin/index.html" "$SERVER/public/admin/index.html"
  if test -f "$BACKUP/had-live-start-notice"; then
    cp "$BACKUP/src/live-start-notice.js" "$SERVER/src/live-start-notice.js"
  else
    rm -f "$SERVER/src/live-start-notice.js"
  fi
  restart_service
  if command -v pm2 >/dev/null 2>&1 && pm2 describe robot-api >/dev/null 2>&1; then
    pm2 logs robot-api --lines 40 --nostream || true
  else
    journalctl -u robot-api -n 40 --no-pager || true
  fi
  echo "健康检查失败，已回滚：$BACKUP" >&2
  exit 1
fi

echo "文件和语法检查通过，未重启服务。检测端口：$PORT_NUMBER，备份：$BACKUP"
