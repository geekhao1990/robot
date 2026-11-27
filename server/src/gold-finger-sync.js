const db = require('./db');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { chartRecords } = require('./gold-finger-source');
const { chinaToday, isTradingDay } = require('./trading-date');
const { goldAccess } = require('./util');
const { pushNotification } = require('./notifications');
const { decryptSecret } = require('./secret-store');

const DEFAULT_SCHEDULE_MINUTES = [
  10 * 60,
  10 * 60 + 30,
  11 * 60,
  12 * 60,
  13 * 60 + 30,
  14 * 60,
  14 * 60 + 30,
  15 * 60,
];
const DEFAULT_REFRESH_GRACE_MINUTES = 2;
const CHECK_INTERVAL_MS = 30 * 1000;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;
let timer = null;
let shareTimer = null;
let running = false;
const authSessions = new Map();
const authLoginPromises = new Map();
let authSessionsLoaded = false;

function savedSettings() {
  try { return (db.get() && db.get().settings) || {}; } catch (_) { return {}; }
}
function config() {
  const saved = savedSettings();
  return {
    enabled: String(process.env.GOLD_FINGER_SYNC_ENABLED || '').toLowerCase() === 'true',
    baseUrl: String(process.env.GOLD_FINGER_SOURCE_URL || '').replace(/\/+$/, ''),
    username: String(saved.goldFingerSourceUsername || process.env.GOLD_FINGER_SOURCE_USERNAME || ''),
    password: String(decryptSecret(saved.goldFingerSourcePassword, 'goldFingerSourcePassword')
      || process.env.GOLD_FINGER_SOURCE_PASSWORD || ''),
  };
}
function liveTableConfig() {
  const saved = savedSettings();
  const gold = config();
  return {
    baseUrl: process.env.LIVETABLE_SOURCE_URL || gold.baseUrl,
    username: String(saved.liveCourseSourceUsername || process.env.LIVETABLE_SOURCE_USERNAME || gold.username || ''),
    password: String(decryptSecret(saved.liveCourseSourcePassword, 'liveCourseSourcePassword')
      || process.env.LIVETABLE_SOURCE_PASSWORD || gold.password || ''),
  };
}

function sourceSessionEnabled() {
  return savedSettings().goldLiveSourceSessionEnabled !== false;
}

function assertSourceSessionEnabled() {
  if (!sourceSessionEnabled()) throw new Error('金手指和直播课源站已登出，请先在功能设置中登录');
}

function parseSchedule(value) {
  const parsed = String(value || '').split(',').map((item) => {
    const match = item.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return NaN;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? hour * 60 + minute : NaN;
  }).filter(Number.isFinite);
  return [...new Set(parsed)].sort((a, b) => a - b);
}

function scheduleMinutes() {
  const configured = parseSchedule(process.env.GOLD_FINGER_SYNC_SCHEDULE);
  return configured.length ? configured : DEFAULT_SCHEDULE_MINUTES.slice();
}

function chinaMinutes(timestamp = Date.now()) {
  const date = new Date(timestamp + 8 * 3600 * 1000);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function slotLabel(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function dueSlot(timestamp = Date.now(), schedule = scheduleMinutes()) {
  const minutes = chinaMinutes(timestamp);
  return schedule.filter((slot) => slot <= minutes).at(-1);
}

function nextDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function chinaSlotTimestamp(date, minutes, graceMinutes = DEFAULT_REFRESH_GRACE_MINUTES) {
  return Date.parse(`${date}T00:00:00Z`) - 8 * 3600 * 1000 + (minutes + graceMinutes) * 60 * 1000;
}

function refreshPolicy(timestamp = Date.now(), schedule = scheduleMinutes()) {
  const slots = schedule.slice().sort((a, b) => a - b);
  if (!slots.length) return { slotKey: 'disabled', nextRefreshAt: 0, scheduleVersion: '' };
  const today = chinaToday(timestamp);
  const tradingToday = isTradingDay(today);
  const current = tradingToday ? dueSlot(timestamp, slots) : undefined;
  let nextDay = today;
  let next = tradingToday ? slots.find((slot) => chinaSlotTimestamp(today, slot) > timestamp) : undefined;
  if (next === undefined) {
    do { nextDay = nextDate(nextDay); } while (!isTradingDay(nextDay));
    next = slots[0];
  }
  return {
    slotKey: tradingToday && current !== undefined ? `${today}:${slotLabel(current)}` : `${today}:pre`,
    nextRefreshAt: chinaSlotTimestamp(nextDay, next),
    scheduleVersion: slots.map(slotLabel).join(','),
  };
}

function assertDate(value, index) {
  const date = String(value || '').trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`源数据第${index + 1}条日期无效`);
  }
  return date;
}

function percent(value, label, index) {
  const text = typeof value === 'string' ? value.trim().replace(/%$/, '').trim() : value;
  const number = (typeof text === 'number' || typeof text === 'string') && text !== '' ? Number(text) : NaN;
  if (!Number.isFinite(number) || number < 0 || number > 100) throw new Error(`源数据第${index + 1}条${label}无效`);
  return Math.round(number);
}

function normalizeFinger(value, index) {
  const finger = String(value || '').trim();
  if (finger === '-' || finger === '—') return '';
  if (finger === '金' || finger === '金手指' || finger === 'gold') return 'gold';
  if (finger === '银' || finger === '银手指' || finger === 'silver') return 'silver';
  throw new Error(`源数据第${index + 1}条金银手指无效`);
}

function normalizeTrend(value, index) {
  const trend = String(value || '').trim();
  if (trend === '上涨' || trend === 'up') return 'up';
  if (trend === '下跌' || trend === 'down') return 'down';
  throw new Error(`源数据第${index + 1}条趋势无效`);
}

function normalizeSourceList(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('源接口未返回金手指数据');
  if (items.length > 500) throw new Error('源接口一次返回的数据超过500条');
  const dates = new Set();
  return items.map((item, sourceIndex) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`源数据第${sourceIndex + 1}条不是对象`);
    const date = assertDate(item.date, sourceIndex);
    if (dates.has(date)) throw new Error(`源数据日期${date}重复`);
    dates.add(date);
    const yang = percent(item.yang, '阳谱', sourceIndex);
    const rawYang = Number(item.yang);
    const rawYin = item.yin === undefined ? 100 - rawYang : Number(item.yin);
    if (!Number.isFinite(rawYang) || !Number.isFinite(rawYin) || item.yin === null || item.yin === '' || rawYin < 0 || rawYin > 100 || Math.abs(rawYang + rawYin - 100) > 0.2) {
      throw new Error(`源数据第${sourceIndex + 1}条阳谱和阴谱不等于100`);
    }
    return {
      sourceIndex,
      date,
      yang,
      yin: 100 - yang,
      finger: normalizeFinger(item.finger, sourceIndex),
      trend: normalizeTrend(item.trend, sourceIndex),
      position: percent(item.position, '水位', sourceIndex),
    };
  });
}

function applySourceRecords(data, sourceItems, timestamp = Date.now()) {
  const imported = normalizeSourceList(sourceItems);
  data.goldFingerRecords = Array.isArray(data.goldFingerRecords) ? data.goldFingerRecords : [];
  const recordsByDate = new Map(data.goldFingerRecords.map((item) => [item.date, item]));
  const ordered = imported.slice().sort((a, b) => a.date.localeCompare(b.date));
  const latestDate = ordered.at(-1).date;
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const previousFinger = (date) => Array.from(recordsByDate.values())
    .filter((item) => item.date < date && ['gold', 'silver'].includes(item.finger))
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.finger;
  const nextFinger = (date) => ordered.find((item) => item.date > date && item.finger)?.finger;

  ordered.forEach((item) => {
    const existing = recordsByDate.get(item.date);
    // 保留已有历史，只补缺失日期；按日期识别最新记录，兼容正序和倒序。
    if (existing && item.date !== latestDate) {
      skipped += 1;
      return;
    }
    const finger = item.finger || previousFinger(item.date) || nextFinger(item.date);
    if (!finger) throw new Error(`${item.date}无法继承金银手指状态`);
    const record = {
      id: `gf_${item.date.replace(/-/g, '')}`,
      date: item.date,
      yang: item.yang,
      yin: item.yin,
      finger,
      trend: item.trend,
      position: item.position,
      updatedAt: timestamp,
    };
    if (existing) {
      data.goldFingerRecords[data.goldFingerRecords.findIndex((entry) => entry.date === item.date)] = record;
      updated += 1;
    } else {
      data.goldFingerRecords.push(record);
      created += 1;
    }
    recordsByDate.set(item.date, record);
  });
  data.goldFingerImportInitialized = true;
  return { created, updated, skipped, latestDate, total: data.goldFingerRecords.length };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function readSetCookie(headers) {
  if (headers && typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  const combined = headers && typeof headers.get === 'function' ? headers.get('set-cookie') : '';
  return combined ? combined.split(/,(?=\s*[^;,\s]+=)/) : [];
}

function mergeCookies(current, headers) {
  const jar = new Map();
  String(current || '').split(';').forEach((part) => {
    const pair = part.trim();
    const splitAt = pair.indexOf('=');
    if (splitAt > 0) jar.set(pair.slice(0, splitAt), pair.slice(splitAt + 1));
  });
  readSetCookie(headers).forEach((line) => {
    const pair = String(line || '').split(';', 1)[0];
    const splitAt = pair.indexOf('=');
    if (splitAt > 0) jar.set(pair.slice(0, splitAt).trim(), pair.slice(splitAt + 1).trim());
  });
  return Array.from(jar.entries()).map(([key, value]) => `${key}=${value}`).join('; ');
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&#34;|&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ');
}

function sourceLoginError(html) {
  const errorBlock = String(html || '').match(/<(?:div|p|span)[^>]*class=["'][^"']*\berr\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p|span)>/i);
  if (!errorBlock) return '';
  return decodeHtml(errorBlock[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function authSessionKey(origin, settings) {
  return crypto.createHash('sha256')
    .update([origin, settings.username, settings.password].join('\n'))
    .digest('hex');
}

function authSessionFile() {
  return path.resolve(process.env.GOLD_FINGER_SESSION_FILE || path.join(__dirname, '../data/gold-finger-auth/session.json'));
}

function loadAuthSessions() {
  if (authSessionsLoaded) return;
  authSessionsLoaded = true;
  try {
    const saved = JSON.parse(fs.readFileSync(authSessionFile(), 'utf8'));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
    Object.entries(saved).forEach(([key, value]) => {
      if (key && value && typeof value.cookie === 'string' && value.cookie) {
        authSessions.set(key, {
          cookie: value.cookie,
          key,
          origin: String(value.origin || ''),
          createdAt: Number(value.createdAt) || Date.now(),
        });
      }
    });
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`[源站会话] 读取缓存失败：${error.message}`);
  }
}

function saveAuthSessions() {
  const file = authSessionFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}`;
    const saved = Object.fromEntries(authSessions.entries());
    fs.writeFileSync(temporary, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } catch (error) {
    console.warn(`[源站会话] 保存缓存失败：${error.message}`);
  }
}

async function logoutRejectedSession(session) {
  try {
    const logoutUrl = new URL('/logout', session.origin).href;
    let response = await fetchWithTimeout(logoutUrl, {
      redirect: 'manual',
      headers: { Cookie: session.cookie, Accept: 'text/html' },
    }, 10000);
    let loggedOut = response.ok || [301, 302, 303, 307, 308].includes(response.status);
    await response.body?.cancel();
    if (!loggedOut) {
      response = await fetchWithTimeout(logoutUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: session.cookie, Accept: 'text/html' },
      }, 10000);
      loggedOut = response.ok || [301, 302, 303, 307, 308].includes(response.status);
      await response.body?.cancel();
    }
    return loggedOut;
  } catch (error) {
    console.warn(`[源站会话] 旧会话退出失败：${error.message}`);
    return false;
  }
}

async function loginSource(origin, settings, key, rejectedSession) {
  const submit = () => fetchWithTimeout(new URL('/login', origin).href, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
    },
    body: new URLSearchParams({ username: settings.username, password: settings.password }).toString(),
  });
  let login = await submit();
  let html = await login.text();
  let detail = sourceLoginError(html);
  if (rejectedSession && /已在其他设备登录/.test(detail) && await logoutRejectedSession(rejectedSession)) {
    authSessions.delete(key);
    saveAuthSessions();
    login = await submit();
    html = await login.text();
    detail = sourceLoginError(html);
  }
  const cookie = mergeCookies('', login.headers);
  if (detail) throw new Error(`金手指源站登录失败：${detail}`);
  if (![200, 302, 303].includes(login.status) || !cookie) throw new Error(`金手指源站登录失败（HTTP ${login.status}）`);
  const session = { cookie, key, origin, createdAt: Date.now() };
  authSessions.set(key, session);
  saveAuthSessions();
  return session;
}

async function getAuthSession(origin, settings, rejectedCookie) {
  loadAuthSessions();
  const key = authSessionKey(origin, settings);
  const existing = authSessions.get(key);
  if (authLoginPromises.has(key)) return authLoginPromises.get(key);
  if (existing && existing.cookie !== rejectedCookie) return existing;
  const login = loginSource(origin, settings, key, existing)
    .finally(() => authLoginPromises.delete(key));
  authLoginPromises.set(key, login);
  return login;
}

function sourceOrigin(settings) {
  const source = new URL(settings.baseUrl);
  if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) throw new Error('金手指源接口地址无效');
  return source.origin;
}

async function getSourceCookie(settings = config(), rejectedCookie) {
  assertSourceSessionEnabled();
  if (!settings.baseUrl || !settings.username || !settings.password) throw new Error('金手指自动同步配置不完整');
  return (await getAuthSession(sourceOrigin(settings), settings, rejectedCookie)).cookie;
}

function clearSourceSession(settings = config()) {
  if (!settings.baseUrl || !settings.username || !settings.password) return;
  loadAuthSessions();
  authSessions.delete(authSessionKey(sourceOrigin(settings), settings));
  saveAuthSessions();
}

function sourceSessionKeys(settingsList) {
  const keys = new Set();
  for (const settings of settingsList) {
    if (!settings?.baseUrl || !settings?.username || !settings?.password) continue;
    try {
      keys.add(authSessionKey(sourceOrigin(settings), settings));
    } catch (_) {}
  }
  return keys;
}

function sourceSessionStatus(settingsList = [config(), liveTableConfig()]) {
  loadAuthSessions();
  const keys = sourceSessionKeys(settingsList);
  const sessions = [...keys].map(key => authSessions.get(key)).filter(Boolean);
  return {
    configured: keys.size > 0,
    enabled: sourceSessionEnabled(),
    loggedIn: sourceSessionEnabled() && sessions.length > 0,
    sessions: sessions.length,
  };
}

async function loginSourceSessions() {
  const sources = [
    { settings: config(), kind: 'gold' },
    { settings: liveTableConfig(), kind: 'live' },
  ];
  let configured = 0;
  for (const { settings, kind } of sources) {
    if (!settings.baseUrl || !settings.username || !settings.password) continue;
    configured += 1;
    await validateSourceCredentials(settings, kind);
  }
  if (!configured) throw new Error('源站账号或密码尚未填写完整');
  return sourceSessionStatus();
}

async function logoutSourceSessions(settingsList = [config(), liveTableConfig()]) {
  loadAuthSessions();
  const keys = sourceSessionKeys(settingsList);
  if (!keys.size) return { sessions: 0, remote: 0 };

  const pending = [...keys].map(key => authLoginPromises.get(key)).filter(Boolean);
  await Promise.allSettled(pending);
  const sessions = [...keys].map(key => authSessions.get(key)).filter(Boolean);
  let remote = 0;
  for (const session of sessions) {
    if (await logoutRejectedSession(session)) remote += 1;
    authSessions.delete(session.key);
  }
  saveAuthSessions();
  return { sessions: sessions.length, remote };
}

function isSourceSessionConflict(message) {
  return /已在其他设备登录|数据源会话正在自动恢复/.test(String(message || ''));
}

function friendlySourceError(message) {
  const text = String(message || '');
  if (isSourceSessionConflict(text) || /源站登录失败|登录已失效/.test(text)) return '数据源会话正在自动恢复，请稍后重试';
  return text;
}

function isSourceLoginRequired(response, requestUrl, origin) {
  if (new URL(requestUrl).origin !== origin) return false;
  if (response.status === 401) return true;
  if (![301, 302, 303, 307, 308].includes(response.status)) return false;
  const location = response.headers.get('location');
  if (!location) return false;
  const redirect = new URL(location, requestUrl);
  return redirect.origin === origin && redirect.pathname === '/login';
}

async function fetchAuthenticatedResponse(endpoint, settings = config()) {
  assertSourceSessionEnabled();
  if (!settings.baseUrl || !settings.username || !settings.password) throw new Error('金手指自动同步配置不完整');
  const origin = sourceOrigin(settings);
  const dataUrl = new URL(endpoint, origin);
  const sameOrigin = dataUrl.origin === origin;
  const request = (cookie) => fetchWithTimeout(dataUrl.href, {
    redirect: 'manual',
    headers: { Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  });
  const cookie = sameOrigin ? await getSourceCookie(settings) : undefined;
  let response = await request(cookie);
  if (isSourceLoginRequired(response, dataUrl, origin)) {
    await response.body?.cancel();
    response = await request(await getSourceCookie(settings, cookie));
  }
  if (!response.ok) throw new Error(`金手指源接口请求失败（HTTP ${response.status}）`);
  return response;
}
async function fetchAuthenticatedJson(endpoint, settings = config()) {
  const response = await fetchAuthenticatedResponse(endpoint, settings);
  let payload;
  try { payload = await response.json(); } catch (_) { throw new Error('金手指源接口未返回JSON，请检查登录会话'); }
  return payload;
}

async function validateSourceCredentials(settings, kind = 'gold') {
  if (!settings || !settings.baseUrl || !settings.username || !settings.password) {
    throw new Error('账号或密码尚未填写完整');
  }
  await fetchAuthenticatedJson(kind === 'live' ? '/livetable/data' : '/api/gold/data', settings);
  return true;
}

async function fetchSourceData(settings = config()) {
  const payload = await fetchAuthenticatedJson('/api/gold/data', settings);
  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.list) ? payload.list : chartRecords(payload);
  if (!Array.isArray(items)) throw new Error('金手指源接口返回格式不正确');
  return items;
}

function syncState(data, today) {
  if (!data.goldFingerSyncState || data.goldFingerSyncState.date !== today) {
    data.goldFingerSyncState = { date: today, completedSlots: [] };
  }
  data.goldFingerSyncState.completedSlots = Array.isArray(data.goldFingerSyncState.completedSlots)
    ? data.goldFingerSyncState.completedSlots : [];
  return data.goldFingerSyncState;
}

async function deliverFinalShare({ slot, now = Date.now(), store = db, shareService, date = '' } = {}) {
  if (slot !== '15:00') return null;
  const service = shareService || require('./gold-share');
  const data = store.get();
  if (data.settings && data.settings.reviewModeEnabled === true) return null;
  const reportDate = date || data.goldFingerSyncState?.date || chinaToday(now);
  const state = syncState(data, reportDate);
  try {
    const delivery = await service.send({
      manual: false,
      autoKey: `${reportDate}:15:00`,
    });
    state.share = {
      state: delivery.state || 'pending',
      error: delivery.error || '',
      updatedAt: Number(delivery.updatedAt) || now,
      posterUrl: delivery.posterUrl || '',
      channels: delivery.channels || {},
      automatic: true,
    };
    await store.save();
    console.log(`[金手指分享] 15:00 数据同步后发送：${delivery.state || 'pending'}`);
    return delivery;
  } catch (error) {
    state.share = {
      state: 'failed',
      error: String(error && error.message || '金手指分享图发送失败'),
      updatedAt: now,
      posterUrl: '',
      channels: {},
      automatic: true,
    };
    try {
      await store.save();
    } catch (saveError) {
      console.error(`[金手指分享] 失败状态保存异常：${saveError.message}`);
    }
    console.error(`[金手指分享] 15:00 自动发送失败：${error.message}`);
    return null;
  }
}

async function tickFinalShare(now = Date.now(), { store = db, shareService } = {}) {
  const today = chinaToday(now);
  if (!isTradingDay(today) || chinaMinutes(now) < 15 * 60) return null;
  const data = store.get();
  if (data.settings?.reviewModeEnabled === true) return null;
  const service = shareService || require('./gold-share');
  const robots = service.robotConfiguration(data);
  if (!robots.dingTalk && !robots.feishu) return null;
  const latest = service.latestRecord(data);
  if (!latest || latest.date !== today) return null;
  const closeAt = Date.parse(`${today}T15:00:00+08:00`);
  const state = data.goldFingerSyncState || {};
  const finalSyncCompleted = state.completedSlots?.includes('15:00')
    || (state.lastSlot === '15:00' && state.status === 'success');
  if (!finalSyncCompleted && Number(latest.updatedAt || 0) < closeAt) return null;
  const delivery = data.goldShareBotDeliveries?.[today];
  if (delivery?.state === 'sent' || delivery?.state === 'sending') return null;
  if (delivery?.state === 'failed' && now - Number(delivery.updatedAt || 0) < RETRY_INTERVAL_MS) return null;
  return deliverFinalShare({ slot: '15:00', now, date: today, store, shareService: service });
}

async function executeSync({ slot = 'manual', requireToday = true, now = Date.now(), shareService } = {}) {
  const data = db.get();
  const today = chinaToday(now);
  const state = syncState(data, today);
  state.lastAttemptAt = now;
  state.lastSlot = slot;
  state.status = 'running';
  state.error = '';
  await db.save();
  try {
    const items = await fetchSourceData();
    const latestDate = normalizeSourceList(items).map((item) => item.date).sort().at(-1);
    if (requireToday && latestDate !== today) throw new Error(`源接口最新日期为${latestDate || '空'}，尚未产生${today}数据`);
    const result = applySourceRecords(data, items, Date.now());
    if (result.created > 0 || result.updated > 0) {
      const latest = data.goldFingerRecords.find((item) => item.date === result.latestDate);
      const fingerprint = latest
        ? [latest.date, latest.yang, latest.finger, latest.trend, latest.position].join(':')
        : result.latestDate;
      (data.users || []).filter(goldAccess).forEach((user) => {
        pushNotification(data, user.id, {
          type: 'gold_changed',
          title: '金手指数据已更新',
          content: `${result.latestDate}数据已经更新，点击查看`,
          targetType: 'gold',
          targetId: String(data.settings && data.settings.featuredNoteId || ''),
          dedupeKey: `gold:${fingerprint}`,
        });
      });
    }
    state.status = 'success';
    state.lastSuccessAt = Date.now();
    state.result = result;
    state.error = '';
    await db.save();
    await deliverFinalShare({ slot, now: Date.now(), shareService });
    console.log(`[金手指同步] ${slot} 成功：${result.latestDate}，新增${result.created}，更新${result.updated}`);
    return result;
  } catch (error) {
    const deferred = isSourceSessionConflict(error.message);
    const message = friendlySourceError(error.message);
    state.status = deferred ? 'deferred' : 'failed';
    state.lastFailureAt = Date.now();
    state.error = deferred ? '' : message;
    await db.save();
    console.error(`[金手指同步] ${slot} 失败：${error.message}`);
    if (deferred) return { deferred: true, created: 0, updated: 0, skipped: 0, total: data.goldFingerRecords?.length || 0 };
    throw Object.assign(new Error(message), { cause: error });
  }
}

async function tick(now = Date.now()) {
  const settings = config();
  if (!settings.enabled || !sourceSessionEnabled() || running) return;
  const today = chinaToday(now);
  if (!isTradingDay(today)) return;
  const due = dueSlot(now, scheduleMinutes());
  if (due === undefined) return;
  const data = db.get();
  const state = syncState(data, today);
  const slot = slotLabel(due);
  if (state.completedSlots.includes(slot)) return;
  if (state.lastSlot === slot && ['failed', 'deferred'].includes(state.status) && now - Number(state.lastFailureAt || 0) < RETRY_INTERVAL_MS) return;
  running = true;
  try {
    const result = await executeSync({ slot, requireToday: true, now });
    if (result?.deferred) return;
    state.completedSlots.push(slot);
    await db.save();
  } catch (_) {
    // 错误已写入状态；五分钟后重试该时点。
  } finally {
    running = false;
  }
}

async function manualSync() {
  assertSourceSessionEnabled();
  if (running) {
    const error = new Error('金手指同步正在执行，请稍后再试');
    error.status = 409;
    throw error;
  }
  running = true;
  try {
    return await executeSync({ slot: '人工强制更新', requireToday: false, now: Date.now() });
  } finally {
    running = false;
  }
}

function getStatus() {
  const settings = config();
  const data = db.get();
  return {
    enabled: settings.enabled && sourceSessionEnabled(),
    sessionEnabled: sourceSessionEnabled(),
    configured: Boolean(settings.baseUrl && settings.username && settings.password),
    running,
    schedule: scheduleMinutes().map(slotLabel),
    timezone: 'Asia/Shanghai',
    state: data.goldFingerSyncState || null,
  };
}

function start() {
  const checkShare = () => tickFinalShare().catch(error => console.error('[金手指分享] 自动检查失败：' + (error.message || error)));
  setTimeout(checkShare, 1500);
  shareTimer = setInterval(checkShare, 60 * 1000);
  shareTimer.unref?.();
  if (!config().enabled) {
    console.log('[金手指同步] 未启用');
    return () => {};
  }
  console.log(`[金手指同步] 已启用，北京时间交易日 ${scheduleMinutes().map(slotLabel).join('、')} 自动更新`);
  setTimeout(() => tick().catch(console.error), 1000);
  timer = setInterval(() => tick().catch(console.error), CHECK_INTERVAL_MS);
  timer.unref?.();
  return stop;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  if (shareTimer) clearInterval(shareTimer);
  shareTimer = null;
}

module.exports = {
  getSourceCookie,
  liveTableConfig,
  validateSourceCredentials,
  clearSourceSession,
  sourceSessionStatus,
  loginSourceSessions,
  logoutSourceSessions,
  isSourceSessionConflict,
  friendlySourceError,
  isSourceLoginRequired,
  fetchAuthenticatedResponse,
  fetchAuthenticatedJson,
  SCHEDULE_MINUTES: DEFAULT_SCHEDULE_MINUTES,
  parseSchedule,
  scheduleMinutes,
  refreshPolicy,
  chinaMinutes,
  dueSlot,
  normalizeSourceList,
  applySourceRecords,
  fetchSourceData,
  executeSync,
  deliverFinalShare,
  tickFinalShare,
  manualSync,
  getStatus,
  tick,
  start,
  stop,
};
