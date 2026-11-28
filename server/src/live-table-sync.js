const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { fetchAuthenticatedJson, fetchAuthenticatedResponse, friendlySourceError, isSourceSessionConflict, liveTableConfig } = require('./gold-finger-sync');
const { UPLOAD_DIR, detectedImageType, imageDimensions, normalizeImageBytes } = require('./upload');
const { isLiveCourse, courseTitle, courseContent, courseState, today } = require('./live-course');
const { inReplayWindow, coursePriority, listedReplay, replayFallback } = require('./replay-schedule');
const { parseReplayLink, validPoster } = require('./live-table-link');
const { applyTeacherCover } = require('./live-course-cover');
let timer, running = false;
let lastReplayCheck = 0;
const REPLAY_CHECK_MS = 3 * 60000;
const DEFAULT_HISTORY_LOOKBACK_DAYS = 7;
const DEFAULT_HISTORY_PAGE_LIMIT = 3;
const NEW_INTERFACE_START_DATE = '2026-11-24';
function syncEnabled(data, configured) {
  return data.settings?.goldLiveSourceSessionEnabled !== false
    && data.settings?.reviewModeEnabled !== true
    && (configured || data.liveReplayConfig?.enabled === true);
}
function config() {
  return {
    enabled: String(process.env.LIVETABLE_SYNC_ENABLED || process.env.GOLD_FINGER_SYNC_ENABLED || '').toLowerCase() === 'true',
    ...liveTableConfig(),
  };
}
function isNewInterfaceCourse(item) {
  return String(item?.startTime || '').slice(0, 10) >= NEW_INTERFACE_START_DATE;
}
function parseItems(payload) {
  const items = Array.isArray(payload) ? payload : payload?.items;
  if (!Array.isArray(items) || items.length > 500) throw new Error('直播课表数据格式错误');
  const seen = new Set();
  return items.map(item => {
    const roomId = String(item.room_id || '');
    if (roomId && !/^\d{1,16}$/.test(roomId)) throw new Error('直播课表房间标识无效');
    const play = String(item.play || '');
    const playLink = play ? parseReplayLink(play) : null;
    if (play && !playLink) throw new Error('课程回放页面地址无效');
    if (roomId && playLink?.room && roomId !== playLink.room) throw new Error('课程房间与回放地址不一致');
    const room = roomId || playLink?.rid || '';
    if (!room || seen.has(room)) throw new Error('直播课表房间标识无效或重复');
    seen.add(room);
    const startTime = String(item.start_time || '').replace('：', ':');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(startTime) || !Number.isFinite(Date.parse(startTime.replace(' ','T')+':00+08:00'))) throw new Error('课程开课时间无效');
    const anchors = Array.isArray(item.anchors) ? item.anchors.filter(a=>typeof a==='string').map(a=>a.trim()).filter(Boolean) : [];
    const poster = String(item.poster || '');
    if (!validPoster(poster, playLink)) throw new Error('课程海报地址无效');
    let title = String(item.title || '').trim();
    if (!title) {
      const date = String(item.start_time || '').match(/^\d{4}-(\d{2})-(\d{2})/);
      const anchors = Array.isArray(item.anchors) ? item.anchors.filter(a => typeof a === 'string').map(a => a.trim()).filter(Boolean) : [];
      if (!date || !anchors.length) throw new Error('空标题课程缺少日期或讲师');
      title = `${Number(date[1])}月${Number(date[2])}日${anchors.join('、')}课程`;
    }
    if (title.length > 300) throw new Error('直播课程标题过长');
    const status = item.status == null ? null : Number(item.status);
    const hasReplay = item.has_replay === 1 || item.has_replay === true;
    const future = item.is_future === 1 || item.is_future === true;
    const replayEligible = status === 3 && hasReplay && !future;
    const result = { room, roomId, rid: playLink?.rid || '', play: playLink?.play || play,
      title: courseTitle(title, startTime), startTime, anchors, poster, status, hasReplay, future, replayEligible };
    result.replayFallback = !replayEligible && replayFallback(result);
    return result;
  });
}
function parseReplayHistory(payload, fallbackAnchor = '') {
  const items = Array.isArray(payload?.items) ? payload.items : null;
  if (!items || items.length > 1000) throw new Error('直播课历史回放数据格式错误');
  const rows = items.map(item => {
    const rid = String(item.rid || '').toLowerCase();
    if (!/^[a-f0-9]{16}$/.test(rid)) throw new Error('直播课历史回放标识无效');
    return {
      play: `/livetable/play?rid=${rid}`,
      start_time: String(item.start || '').replace('T', ' ').slice(0, 16),
      title: item.title || '',
      anchors: [item.anchor || fallbackAnchor].filter(Boolean),
      status: 3,
      has_replay: 1,
      is_future: 0,
    };
  });
  return parseItems(rows);
}
function sourceDate(item) { return String(item?.startTime || '').slice(0, 10); }
function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function previousDate(value) { return shiftDate(value, -1); }
function nextDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
function dateRange(start, end, limit) {
  const dates = [];
  for (let date = start; date && date <= end && dates.length < limit; date = nextDate(date)) dates.push(date);
  return dates;
}
function standardBoundary(item) {
  return item && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(item.startTime || ''))
    ? { room: String(item.room), startTime: item.startTime }
    : null;
}
function oldestBoundary(items) {
  return standardBoundary(items.slice().sort((a, b) => a.startTime.localeCompare(b.startTime))[0]);
}
function hasBoundary(items, boundary) {
  if (!boundary) return true;
  return items.some((item) => item.room === boundary.room || item.startTime === boundary.startTime);
}
async function fetchLiveTableWindow(fetcher = fetchAuthenticatedJson, settings = config(), previousBoundary = null) {
  const basePayload = await fetcher('/livetable/data', settings);
  const baseItems = parseItems(basePayload);
  if (!baseItems.length) return { items: [], boundary: null, history: { overlap: true, requests: 1, failures: 0 } };

  const items = [];
  const rooms = new Set();
  const rids = new Set();
  const responses = new Set();
  const failures = [];
  const merge = (rows) => {
    let added = 0;
    rows.forEach((item) => {
      if (rooms.has(item.room) || (item.rid && rids.has(item.rid))) return;
      rooms.add(item.room);
      if (item.rid) rids.add(item.rid);
      if (listedReplay(item)) item.sourceDiscoveredAt = Date.now();
      items.push(item);
      added++;
    });
    return added;
  };
  const read = async (endpoint, parser = parseItems) => {
    try {
      const payload = await fetcher(endpoint, settings);
      const rows = parser(payload);
      const signature = rows.map((item) => item.room).sort().join(',');
      if (responses.has(signature)) return 0;
      responses.add(signature);
      return merge(rows);
    } catch (error) {
      if (error === reviewPause) throw error;
      failures.push({ endpoint, error: error.message });
      return 0;
    }
  };

  const initialAdded = merge(baseItems);
  responses.add(baseItems.map((item) => item.room).sort().join(','));
  const baseBoundary = oldestBoundary(baseItems);
  const baseDates = [...new Set(baseItems.map(sourceDate).filter(Boolean))].sort();
  const latestDate = baseDates.at(-1);
  const oldestBaseDate = baseDates[0];
  const lookbackDays = Math.max(1, Math.min(7, Number(process.env.LIVETABLE_HISTORY_LOOKBACK_DAYS) || DEFAULT_HISTORY_LOOKBACK_DAYS));
  const boundaryDate = previousBoundary?.startTime?.slice(0, 10) || '';
  const lookupStart = boundaryDate || shiftDate(oldestBaseDate, -lookbackDays);
  const lookupEnd = boundaryDate && boundaryDate >= oldestBaseDate
    ? oldestBaseDate
    : previousDate(oldestBaseDate);
  const needsHistory = !previousBoundary || !hasBoundary(items, previousBoundary);
  const dates = lookupStart <= lookupEnd
    ? dateRange(lookupStart, lookupEnd, lookbackDays)
    : [];
  let requests = 1;

  if (needsHistory) {
    const anchors = [...new Set(baseItems.flatMap(item => item.anchors))].slice(0, 20);
    for (const anchor of anchors) {
      requests++;
      await read(
        `/livetable/api/replays?q=${encodeURIComponent(anchor)}&limit=1000`,
        payload => parseReplayHistory(payload, anchor)
          .filter(item => item.startTime.slice(0, 10) >= lookupStart && item.startTime.slice(0, 10) <= latestDate),
      );
      if (previousBoundary && hasBoundary(items, previousBoundary)) break;
    }
  }

  for (const date of needsHistory && !(previousBoundary && hasBoundary(items, previousBoundary)) ? dates : []) {
    for (const endpoint of [
      `/livetable/data?date=${encodeURIComponent(date)}`,
      `/livetable/data?start_date=${encodeURIComponent(date)}&end_date=${encodeURIComponent(date)}`,
    ]) {
      requests++;
      if (await read(endpoint)) break;
    }
    if (previousBoundary && hasBoundary(items, previousBoundary)) break;
  }

  const pageLimit = Math.max(1, Math.min(10, Number(process.env.LIVETABLE_HISTORY_MAX_PAGES) || DEFAULT_HISTORY_PAGE_LIMIT));
  if (previousBoundary && !hasBoundary(items, previousBoundary)) {
    for (const endpoint of [
      `/livetable/data?before=${encodeURIComponent(previousBoundary.startTime)}`,
      `/livetable/data?cursor=${encodeURIComponent(previousBoundary.room)}`,
    ]) {
      requests++;
      if (await read(endpoint)) break;
    }
    for (let page = 2; page <= pageLimit + 1; page++) {
      requests++;
      const added = await read(`/livetable/data?page=${page}&limit=100`);
      if (!added || hasBoundary(items, previousBoundary)) break;
    }
  }

  return {
    items,
    boundary: baseBoundary,
    history: {
      previousBoundary,
      overlap: hasBoundary(items, previousBoundary),
      oldestDate: [...new Set(items.map(sourceDate).filter(Boolean))].sort()[0] || '',
      latestDate,
      requests,
      failures: failures.length,
      initialItems: initialAdded,
    },
  };
}
function recordReplay(data, previous, room, note, observedAt, now) {
  room.sourceDiscoveredAt = previous?.sourceDiscoveredAt || null;
  const sourceBefore = room.sourceDiscoveredAt;
  if (!listedReplay(room) || courseState(note).livePlaybackAvailable) return false;
  if (!room.sourceDiscoveredAt && !listedReplay(previous) && !data.liveReplayJobs?.[room.room]?.uploadStartedAt) {
    room.sourceDiscoveredAt = observedAt;
  }
  const admitted = require('./live-replay').admitReplay(data, room, note, now);
  return admitted || room.sourceDiscoveredAt !== sourceBefore;
}
function admitExistingReplays(data, now = Date.now()) {
  let changed = false;
  for (const room of Object.values(data.liveTableRooms || {})) {
    const note = (data.notes || []).find(item => item.id === room.noteId);
    if (!isLiveCourse(note) || courseState(note).livePlaybackAvailable) continue;
    if (!listedReplay(room) && !replayFallback(room, now)) continue;
    if (recordReplay(data, room, room, note, room.sourceDiscoveredAt || now, now)) changed = true;
  }
  return changed;
}
function applyLocalCoversToExisting(data) {
  let changed = false;
  for (const note of data.notes || []) {
    if (!isLiveCourse(note)) continue;
    const room = Object.values(data.liveTableRooms || {}).find(item => item.noteId === note.id);
    const source = { anchors: note.liveAnchors || room?.anchors || [], title: note.title || room?.title || '' };
    if (!applyTeacherCover(source)) continue;
    if (note.cover !== source.cover || note.coverRatio !== source.coverRatio
        || !Array.isArray(note.images) || note.images[0] !== source.cover) {
      note.cover = source.cover;
      note.images = [source.cover];
      note.coverRatio = source.coverRatio;
      changed = true;
    }
    if (room && (room.cover !== source.cover || room.coverRatio !== source.coverRatio)) {
      room.cover = source.cover;
      room.coverRatio = source.coverRatio;
      changed = true;
    }
  }
  return changed;
}
function applyItems(data, items, now = Date.now()) {
  if (data.settings?.reviewModeEnabled === true) return {created:0,updated:0,skipped:items.length,total:items.length,paused:true};
  const author = (data.users || []).find(u => u.name === 'THS复盘课');
  if (!author) throw new Error('请先创建作者账号“THS复盘课”');
  data.liveTableRooms ||= {};
  data.notes ||= [];
  let created = 0, updated = 0, skipped = 0;
  for (const item of items) {
    if (!item.title) { skipped++; continue; }
    let oldKey = item.room;
    let old = data.liveTableRooms[oldKey];
    if (!old && item.rid) {
      const matched = Object.entries(data.liveTableRooms).find(([, room]) =>
        room.rid === item.rid || parseReplayLink(room.play)?.rid === item.rid);
      if (matched) {
        oldKey = matched[0];
        old = matched[1];
      }
    }
    let note = old && data.notes.find(n => n.id === old.noteId);
    // Deleting a synchronized note in the admin must not resurrect it next minute.
    if (old && !note) { skipped++; continue; }
    if (!note) {
      const courseDay = item.startTime.slice(0,10);
      note = { id: 'live_' + crypto.randomUUID(), authorId: author.id,
        author: { id: author.id, name: author.name, avatar: author.avatar },
        type: 'live', category: '直播课', content: '',
        images: [], cover: '', coverRatio: 1, tags: ['课程'], likes: 0, collects: 0,
        riskDisclaimerEnabled: true, visible: courseDay === today(now), free: true, video: false,
        courseUrl: '', baiduUrl: '', quarkUrl: '', time: now };
      data.notes.unshift(note); created++;
    } else if (note.title !== item.title || old.status !== item.status || old.hasReplay !== item.hasReplay || old.future !== item.future) { updated++; }
    note.title = item.title;
    Object.assign(note, { type:'live', category:'直播课',
      authorId:author.id, author:{id:author.id,name:author.name,avatar:author.avatar},
      content:courseContent(note.content),
      liveDate:item.startTime.slice(0,10),liveStartTime:item.startTime, liveAnchors:item.anchors,
      liveSourceStatus:item.status, liveSourceHasReplay:item.hasReplay, liveSourceFuture:item.future,
      time:Date.parse(item.startTime.replace(' ','T')+':00+08:00') });
    note.riskDisclaimerEnabled = true;
    if (note.liveDate === today(now)) note.visible = true;
    delete note.resourceKind;
    delete note.liveUrl;
    delete note.livePlaybackAvailable;
    if (!note.liveDefaultsV2) { note.free=true; note.liveDefaultsV2=true; }
    if (item.cover) { note.cover=item.cover; note.images=[item.cover]; note.coverRatio=item.coverRatio; }
    data.liveTableRooms[item.room] = { ...old, ...item, noteId: note.id };
    if (oldKey !== item.room) delete data.liveTableRooms[oldKey];
    recordReplay(data, old, data.liveTableRooms[item.room], note, item.sourceDiscoveredAt || now, now);
    delete data.liveTableRooms[item.room].link;
  }
  data.notes.sort((a,b)=>(Number(b.time)||0)-(Number(a.time)||0));
  return { created, updated, skipped, total: items.length };
}
function cleanupImportedLegacyHistory(data) {
  data.liveTableRooms ||= {};
  data.notes ||= [];
  let removed = 0;
  for (const [key, room] of Object.entries(data.liveTableRooms)) {
    if (!/^[a-f0-9]{16}$/i.test(key)) continue;
    if (String(room.startTime || '').slice(0, 10) >= NEW_INTERFACE_START_DATE) continue;
    data.notes = data.notes.filter(note => note.id !== room.noteId);
    delete data.liveTableRooms[key];
    delete data.liveReplayJobs?.[key];
    if (room.noteId) delete data.liveReplaySources?.[room.noteId];
    removed++;
  }
  return removed;
}
function playback(data, note) {
  if (!isLiveCourse(note)) return null;
  const room = Object.values(data.liveTableRooms || {}).find(r => r.noteId === note.id);
  return room && (room.replayEligible || replayFallback(room)) ? room.play || null : null;
}
function parseAnchors(html) {
  return [...new Set([...String(html).matchAll(/data-anchor="([^"<>]{1,40})"/g)].map(m=>m[1].trim()).filter(Boolean))];
}
async function cachePoster(item, settings, old) {
  if (!item.poster) return;
  if (old?.poster === item.poster && old.title === item.title && old.cover) {
    const name = old.cover.split('/').pop();
    if (/^live-[a-f0-9]+\.(jpg|png|webp)$/.test(name) && fs.existsSync(path.join(UPLOAD_DIR,name))) {
      item.cover=old.cover; item.coverRatio=old.coverRatio; return;
    }
  }
  const response = await fetchAuthenticatedResponse(item.poster,settings);
  const chunks=[]; let length=0;
  for await (const chunk of response.body) { length+=chunk.length; if(length>5*1024*1024) { await response.body.cancel?.().catch(()=>{}); throw new Error('课程海报超过5MB'); } chunks.push(chunk); }
  const bytes=normalizeImageBytes(Buffer.concat(chunks));
  const type=detectedImageType(bytes), dims=imageDimensions(bytes,type);
  const ext={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'}[type];
  if(!ext || !dims || dims.width<=0 || dims.height<=0 || dims.width*dims.height>40000000) throw new Error('课程海报格式无效');
  const name='live-'+crypto.createHash('sha256').update(bytes).digest('hex')+ext;
  fs.mkdirSync(UPLOAD_DIR,{recursive:true});
  if(!fs.existsSync(path.join(UPLOAD_DIR,name))) fs.writeFileSync(path.join(UPLOAD_DIR,name),bytes,{flag:'wx',mode:0o644});
  item.cover=String(process.env.PUBLIC_BASE_URL || 'https://app.nankaitechschool.com').replace(/\/$/,'')+'/uploads/'+name;
  item.coverRatio=dims.height/dims.width;
}
function dueSlot(now = Date.now(), replayEnabled = false) {
  const date = new Date(now + 8 * 3600000);
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  if (!inReplayWindow(now)) return null;
  const slot = Math.floor(minutes / 30) * 30;
  return `${date.toISOString().slice(0,10)} ${String(Math.floor(slot / 60)).padStart(2,'0')}:${String(slot % 60).padStart(2,'0')}`;
}
const reviewPause = new Error('过审模式已暂停直播课笔记更新');
function checkReviewMode() {
  if (db.get().settings?.reviewModeEnabled === true) throw reviewPause;
}
async function syncNow(slotKey) {
  if (db.get().settings?.goldLiveSourceSessionEnabled === false) {
    throw new Error('金手指和直播课源站已登出，请先在功能设置中登录');
  }
  if (db.get().settings?.reviewModeEnabled === true) return {paused:true, reason:reviewPause.message};
  if (running) throw new Error('直播课表正在同步');
  running = true;
  try {
    if (slotKey) {
      db.get().liveTableSyncState = { ...db.get().liveTableSyncState, lastSlotKey: slotKey };
      await db.save();
    }
    const settings=config();
    const data = db.get();
    const window = await fetchLiveTableWindow(
      (endpoint, source) => { checkReviewMode(); return fetchAuthenticatedJson(endpoint, source); },
      settings,
      data.liveTableSyncState?.historyBoundary || null,
    );
    const items = window.items.filter(isNewInterfaceCourse).sort((a, b) => coursePriority(a) - coursePriority(b));
    for (const item of items) {
      checkReviewMode();
      if (!applyTeacherCover(item)) await cachePoster(item,settings,data.liveTableRooms?.[item.room]);
    }
    checkReviewMode();
    try { const anchors=parseAnchors(await(await fetchAuthenticatedResponse('/livetable',settings)).text()); if(data.settings?.reviewModeEnabled !== true)data.liveTableAnchors=anchors; }
    catch(e) { console.warn('[课程讲师标签]',e.message); }
    const removedLegacyHistory = cleanupImportedLegacyHistory(data);
    const result = { ...applyItems(data, items), removedLegacyHistory };
    if (result.paused) return result;
    const coverage = window.history.oldestDate && window.history.latestDate
      ? `${window.history.oldestDate}至${window.history.latestDate}`
      : '日期未知';
    const gap = window.history.previousBoundary && window.history.overlap === false
      ? '；未追到上次同步边界，请检查源站历史接口'
      : '';
    console.log(`[直播课表同步] 返回${items.length}节，覆盖${coverage}${gap}`);
    data.liveTableSyncState = {
      ...data.liveTableSyncState,
      status: 'success',
      error: '',
      lastAttemptAt: Date.now(),
      lastSuccessAt: Date.now(),
      historyBoundary: window.boundary,
      history: window.history,
      result,
    };
    await db.save(); return result;
  } catch (e) {
    if (e === reviewPause) return {paused:true, reason:reviewPause.message};
    const data = db.get();
    const deferred = isSourceSessionConflict(e.message);
    const message = friendlySourceError(e.message);
    data.liveTableSyncState = { ...data.liveTableSyncState, status: deferred ? 'deferred' : 'failed', lastAttemptAt: Date.now(), error: deferred ? '' : message };
    await db.save();
    if (deferred) return { deferred: true, created: 0, updated: 0, skipped: 0, total: 0 };
    throw Object.assign(new Error(message), { cause: e });
  } finally { running = false; }
}
function getStatus() {
  const c = config();
  const replay = db.get().liveReplayConfig?.enabled === true;
  return { enabled: syncEnabled(db.get(), c.enabled), configured: !!(c.baseUrl && c.username && c.password), running, intervalMinutes: 30, startTime: '15:00', endTime: '次日13:00', timezone: 'Asia/Shanghai', state: db.get().liveTableSyncState || null };
}
function waitingForReplay(data, now) {
  const notes = new Map((data.notes || []).filter(isLiveCourse).map(note => [note.id,note]));
  return Object.values(data.liveTableRooms || {}).filter(room => {
    const note = notes.get(room.noteId);
    if (!note || listedReplay(room) || courseState(note).livePlaybackAvailable || data.liveReplaySources?.[note.id]) return false;
    const age = now - Date.parse(String(room.startTime).replace(' ','T') + ':00+08:00');
    return age >= 0 && age < 24 * 3600000 && (age >= 3600000 || Number(room.status) === 3);
  });
}
async function refreshPendingReplays(now) {
  const data = db.get();
  if (!data.liveReplayConfig?.enabled || now - lastReplayCheck < REPLAY_CHECK_MS) return;
  const waiting = waitingForReplay(data, now);
  if (!waiting.length || require('./gold-finger-sync').getStatus().running) return;
  running = true;
  lastReplayCheck = now;
  try {
    const items = parseItems(await fetchAuthenticatedJson('/livetable/data', config()));
    if (data.settings?.reviewModeEnabled === true || !data.liveReplayConfig?.enabled) return;
    const observedAt = Date.now();
    const ready = new Map(items.filter(listedReplay).map(item => [item.room,item]));
    let changed = false;
    for (const old of waiting) {
      const item = ready.get(old.room);
      const note = item && data.notes.find(n => n.id === old.noteId);
      if (!isLiveCourse(note) || courseState(note).livePlaybackAvailable || data.liveTableRooms[old.room] !== old) continue;
      const room = {...old, play:item.play, status:item.status, hasReplay:true, future:false, replayEligible:true};
      recordReplay(data, old, room, note, observedAt, observedAt);
      data.liveTableRooms[old.room] = room;
      Object.assign(note, {liveSourceStatus:item.status, liveSourceHasReplay:true, liveSourceFuture:false});
      changed = true;
    }
    if (changed) await db.save();
  } finally { running = false; }
}
async function tick(now = Date.now()) {
  if (applyLocalCoversToExisting(db.get())) await db.save();
  const slot = dueSlot(now, db.get().liveReplayConfig?.enabled === true);
  if (!syncEnabled(db.get(), config().enabled) || running || !slot) return;
  if (admitExistingReplays(db.get(), now)) await db.save();
  const state = db.get().liveTableSyncState;
  if (state?.lastSlotKey === slot && (state.status !== 'failed' || now - state.lastAttemptAt < 5 * 60000)) return refreshPendingReplays(now);
  lastReplayCheck = now;
  return syncNow(slot);
}
function start() {
  if (timer) return;
  const check = () => tick().catch(e => console.error('[直播课表同步]', e.message));
  timer = setInterval(check, 30000); timer.unref?.(); check();
}
function stop() { clearInterval(timer); timer = null; }
module.exports = { syncEnabled, isNewInterfaceCourse, parseItems, parseAnchors, applyItems, cleanupImportedLegacyHistory, admitExistingReplays, applyLocalCoversToExisting, fetchLiveTableWindow, playback, dueSlot, tick, syncNow, getStatus, start, stop };
