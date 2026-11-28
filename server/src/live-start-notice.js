const db = require('./db');
const { liveTableConfig } = require('./gold-finger-sync');
const { isLiveCourse, courseTitle } = require('./live-course');
const { CHANNELS, postText } = require('./replay-dingtalk');
const { parseReplayLink } = require('./live-table-link');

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
    const link = parseReplayLink(target.href);
    if (target.origin !== base.origin ||
        !link ||
        (link.room && link.room !== String(room?.roomId || room?.room || '')) ||
        (link.rid && room?.rid && link.rid !== room.rid)) {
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
