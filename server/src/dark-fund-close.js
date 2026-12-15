const SAMPLE_CLOSE_PAYLOAD = {
  stock: 'sh600105',
  name: '永鼎股份',
  trade_date: '2026-09-30',
  version_label: '收盘',
  days: [
    {
      trade_date: '2026-09-30',
      main: -279681505.83274597,
      grey: -70262426.83274597,
      listed: -209419079,
      super_large: -146578422.84490156,
      large: -133103082.9878444,
      middle: -18850426.15509844,
      small: 298531931.9878445,
    },
    {
      trade_date: '2026-09-29',
      main: -234428686.71112993,
      grey: -123071051.71112993,
      listed: -111357635,
      super_large: -9165579.480624594,
      large: -225263107.23050535,
      middle: -18165255.519375376,
      small: 252593942.2305054,
    },
    {
      trade_date: '2026-09-28',
      main: -1342328107.9458745,
      grey: -605460166.9458745,
      listed: -736867941,
      super_large: -734231920.2085357,
      large: -608096187.7373387,
      middle: 365773509.208536,
      small: 976554598.7373394,
    },
    {
      trade_date: '2026-09-24',
      main: -502823098.275403,
      grey: -159935303.275403,
      listed: -342887795,
      super_large: -292457773.44773275,
      large: -210365324.82767022,
      middle: -58856301.552267365,
      small: 561679399.8276703,
    },
    {
      trade_date: '2026-09-23',
      main: -490129791.2829146,
      grey: -42902723.28291457,
      listed: -447227068,
      super_large: -215148291.9512939,
      large: -274981499.3316207,
      middle: 43362163.95129384,
      small: 446767627.3316206,
    },
    {
      trade_date: '2026-09-22',
      main: -861658891.3149973,
      grey: -242033011.31499732,
      listed: -619625880,
      super_large: -617310498.8877808,
      large: -244348392.4272165,
      middle: -63311021.112219155,
      small: 924969912.4272175,
    },
    {
      trade_date: '2026-09-21',
      main: 22542169.263435997,
      grey: 17156209.263435997,
      listed: 5385960,
      super_large: 12113368.197681013,
      large: 10428801.065754985,
      middle: -100601528.197681,
      small: 78059358.93424496,
    },
  ],
};

const { snapshotKind } = require('./dark-fund-orders');
const { isTradingDay } = require('./trading-date');
const { stockInitials } = require('./stock-lookup');
const db = require('./db');
const { decryptSecret } = require('./secret-store');
const fs = require('node:fs');
const path = require('node:path');

const MONEY_FIELDS = ['main', 'grey', 'listed', 'super_large', 'large', 'middle', 'small'];

function finiteNumber(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${field}格式不正确`);
  return number;
}

function stockCodeFrom(value) {
  const matched = String(value || '').trim().match(/(\d{6})$/);
  return matched ? matched[1] : '';
}

function validTradeDate(value) {
  const date = String(value || '').trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === date
    && isTradingDay(date);
}

function validIsoDate(value) {
  const date = String(value || '').trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === date;
}

function optionalFinite(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeKlineBar(item) {
  if (!item || typeof item !== 'object') return null;
  const date = String(item.date || item.trade_date || item.time || '').trim();
  if (!validIsoDate(date)) return null;
  const open = optionalFinite(item.open);
  const high = optionalFinite(item.high);
  const low = optionalFinite(item.low);
  const close = optionalFinite(item.close);
  if ([open, high, low, close].some((value) => value === null) || high < low) return null;
  return { date, open, high, low, close };
}

function normalizeQuantBar(item) {
  if (!item || typeof item !== 'object') return null;
  const date = String(item.date || item.trade_date || item.time || '').trim();
  if (!validIsoDate(date)) return null;
  const row = { date };
  [
    ['ema10', 'ema10'], ['ema20', 'ema20'], ['ema50', 'ema50'], ['ema200', 'ema200'],
    ['dollar_vol', 'dollarVol'], ['dollarVol', 'dollarVol'],
    ['avg_dvol_20d', 'avgDvol20d'], ['avgDvol20d', 'avgDvol20d'],
    ['vol_ratio', 'volRatio'], ['volRatio', 'volRatio'],
    ['trim_tier', 'trimTier'], ['trimTier', 'trimTier'],
  ].forEach(([source, target]) => {
    const number = optionalFinite(item[source]);
    if (number !== null) row[target] = number;
  });
  [['vol_color', 'volColor'], ['volColor', 'volColor'], ['signal', 'signal']].forEach(([source, target]) => {
    const text = String(item[source] || '').trim().toUpperCase();
    if (text) row[target] = text;
  });
  [['pocket_pivot', 'pocketPivot'], ['pocketPivot', 'pocketPivot'],
    ['risk_vol_dump', 'riskVolDump'], ['riskVolDump', 'riskVolDump']].forEach(([source, target]) => {
    if (typeof item[source] === 'boolean') row[target] = item[source];
  });
  return row;
}

function normalizeCloseKline(payload) {
  if (!payload || typeof payload !== 'object') {
    return {
      bars: [], quantBars: [], latest: null, priceDecimals: 2,
      srLadder: null, signals: { events: [], riskVolDump: false },
      trendLine: [], isIntradayEstimate: false, adjustLabel: '前复权',
    };
  }
  const barMap = new Map();
  for (const item of Array.isArray(payload.bars) ? payload.bars : []) {
    const row = normalizeKlineBar(item);
    if (row) barMap.set(row.date, row);
  }
  const bars = [...barMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-120);
  const quantInput = payload.quant && typeof payload.quant === 'object' ? payload.quant : {};
  const quantMap = new Map();
  for (const item of Array.isArray(quantInput.bars) ? quantInput.bars : (Array.isArray(payload.quantBars) ? payload.quantBars : [])) {
    const row = normalizeQuantBar(item);
    if (row) quantMap.set(row.date, row);
  }
  const quantBars = [...quantMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-120);
  const board = quantInput.board && typeof quantInput.board === 'object' ? quantInput.board : {};
  const rawDecimals = Number(board.price_decimals ?? payload.price_decimals ?? payload.priceDecimals);
  const priceDecimals = Number.isInteger(rawDecimals) && rawDecimals >= 0 && rawDecimals <= 4 ? rawDecimals : 2;
  const rawLadder = quantInput.sr_ladder || quantInput.srLadder || payload.sr_ladder || payload.srLadder;
  let srLadder = null;
  if (rawLadder && typeof rawLadder === 'object') {
    const ladder = {};
    ['s1', 'r1', 'sl', 'r2', 's2', 'poc'].forEach((field) => {
      const number = optionalFinite(rawLadder[field]);
      if (number !== null) ladder[field] = number;
    });
    const hunt = rawLadder.hunt_zone || rawLadder.huntZone;
    if (Array.isArray(hunt) && hunt.length >= 2) {
      const low = optionalFinite(hunt[0]);
      const high = optionalFinite(hunt[1]);
      if (low !== null && high !== null) ladder.huntZone = [low, high];
    }
    if (Object.keys(ladder).length) srLadder = ladder;
  }
  const signalInput = quantInput.signals && typeof quantInput.signals === 'object' ? quantInput.signals : {};
  const events = [];
  for (const item of Array.isArray(signalInput.events) ? signalInput.events : (Array.isArray(payload.signalEvents) ? payload.signalEvents : [])) {
    const date = String(item && (item.date || item.trade_date) || '').trim();
    const signal = String(item && item.signal || '').trim().toUpperCase();
    if (!validIsoDate(date) || !signal) continue;
    const event = { date, signal };
    const trimTier = optionalFinite(item.trim_tier ?? item.trimTier);
    if (trimTier !== null) event.trimTier = trimTier;
    events.push(event);
  }
  const trendMap = new Map();
  for (const item of Array.isArray(payload.trend_line) ? payload.trend_line : (Array.isArray(payload.trendLine) ? payload.trendLine : [])) {
    const date = String(item && item.date || '').trim();
    const value = optionalFinite(item && item.value);
    if (validIsoDate(date) && value !== null) trendMap.set(date, value);
  }
  return {
    bars,
    quantBars,
    latest: normalizeQuantBar(quantInput.latest || payload.latest),
    priceDecimals,
    srLadder,
    signals: {
      events: events.sort((a, b) => a.date.localeCompare(b.date)),
      riskVolDump: !!(signalInput.risk_vol_dump ?? signalInput.riskVolDump ?? payload.riskVolDump),
    },
    trendLine: [...trendMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })),
    isIntradayEstimate: !!(quantInput.is_intraday_estimate ?? quantInput.isIntradayEstimate ?? payload.isIntradayEstimate),
    adjustLabel: String(payload.adjust_label || payload.adjustLabel || '前复权').trim() || '前复权',
  };
}

function relativeFundError(main, listed, grey) {
  const difference = Math.abs(listed + grey - main);
  const scale = Math.max(Math.abs(main), Math.abs(listed) + Math.abs(grey), 1);
  return difference / scale;
}

function normalizeCloseDarkFund(payload, expectedCode = '') {
  if (!payload || typeof payload !== 'object') throw new Error('普通查询数据为空');
  const stockCode = stockCodeFrom(payload.stock || payload.stock_code);
  const name = String(payload.name || payload.stock_name || '').trim();
  const tradeDate = String(payload.trade_date || '').trim();
  const versionKey = String(payload.version_key || '').trim();
  const label = String(payload.version_label || '').trim();
  const kind = snapshotKind({ kind: payload.kind, versionLabel: label, versionKey });
  const versionLabel = label || ({ close: '收盘', intraday: '盘中', unknown: '' })[kind];
  if (!/^\d{6}$/.test(stockCode)) throw new Error('股票代码缺失');
  if (expectedCode && stockCode !== expectedCode) throw new Error('普通查询数据股票代码不匹配');
  if (!name) throw new Error('股票名称缺失');
  if (!validTradeDate(tradeDate)) throw new Error('交易日期格式不正确或不是交易日');
  if (!Array.isArray(payload.days) || !payload.days.length) throw new Error('普通查询资金明细为空');
  const seenDates = new Set();
  const historyDays = payload.days.map((item, index) => {
    const rowDate = String(item && item.trade_date || '').trim();
    if (!validTradeDate(rowDate)) throw new Error(`第${index + 1}条交易日期格式不正确或不是交易日`);
    if (seenDates.has(rowDate)) throw new Error(`普通查询资金明细日期${rowDate}重复`);
    seenDates.add(rowDate);
    const row = { tradeDate: rowDate };
    // 原样保留上游 GS；不能根据资金金额或未经确认的数字编码推断 G/S。
    if (typeof item.gs === 'string' || (typeof item.gs === 'number' && Number.isFinite(item.gs))) row.gs = item.gs;
    if (item.gs_intraday !== undefined || item.gsIntraday !== undefined) {
      row.gsIntraday = !!(item.gs_intraday ?? item.gsIntraday);
    }
    MONEY_FIELDS.forEach((field) => { row[field] = finiteNumber(item[field], `${rowDate} ${field}`); });
    if (relativeFundError(row.main, row.listed, row.grey) > 0.02) {
      throw new Error(`${rowDate}主力明盘与暗盘加总误差超过2%`);
    }
    return row;
  }).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate)).slice(-30);
  // 保留旧客户端的七日契约，新增历史仅供新客户端计算滚动趋势。
  const days = historyDays.slice(-7);
  const latest = days[days.length - 1];
  if (latest.tradeDate !== tradeDate) throw new Error('交易日期与最新资金明细不一致');
  return {
    type: 'close_snapshot',
    validationVersion: 2,
    resultVersion: 3,
    stockCode,
    stockName: name,
    stockInitials: stockInitials(name),
    tradeDate,
    versionLabel,
    versionKey,
    kind,
    updatedAt: String(payload.updated_at || '').trim(),
    days,
    historyDays,
    kline: normalizeCloseKline(payload.kline),
  };
}

function nextTradingOpenAt(tradeDate) {
  const cursor = new Date(`${tradeDate}T00:00:00Z`);
  if (!Number.isFinite(cursor.getTime())) return 0;
  let next = '';
  do {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    next = cursor.toISOString().slice(0, 10);
  } while (!isTradingDay(next));
  // 北京时间09:30等于UTC 01:30。
  return Date.parse(`${next}T01:30:00Z`);
}

function isReusableCloseResult(result, stockCode, now = Date.now()) {
  if (!result || result.type !== 'close_snapshot') return false;
  if (Number(result.validationVersion) < 2) return false;
  if (Number(result.resultVersion) < 3) return false;
  if (stockCodeFrom(result.stockCode) !== stockCodeFrom(stockCode)) return false;
  if (snapshotKind(result) !== 'close') return false;
  const expiresAt = nextTradingOpenAt(result.tradeDate);
  return expiresAt > 0 && now < expiresAt;
}

const CLOSE_TASK_PENDING_STATES = new Set(['queued', 'checking_cache', 'fetching_data', 'preparing_result']);
let closeSession = null;
let closeLoginPromise = null;
let closeSessionLoaded = false;
let closeLoginBlockedUntil = 0;

function closeSessionFile() {
  return path.resolve(process.env.DARK_FUND_CLOSE_SESSION_FILE || path.join(__dirname, '../data/dark-fund-close/session.json'));
}

function loadCloseSession() {
  if (closeSessionLoaded) return;
  closeSessionLoaded = true;
  try {
    const saved = JSON.parse(fs.readFileSync(closeSessionFile(), 'utf8'));
    if (saved && typeof saved.cookie === 'string' && saved.cookie && typeof saved.csrf === 'string') {
      closeSession = {
        base: String(saved.base || ''),
        cookies: new Map(saved.cookie.split(/;\s*/).filter(Boolean).map((part) => {
          const at = part.indexOf('=');
          return at > 0 ? [part.slice(0, at), part.slice(at + 1)] : null;
        }).filter(Boolean)),
        csrf: saved.csrf,
        createdAt: Number(saved.createdAt) || Date.now(),
        configKey: String(saved.configKey || ''),
      };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`[普通查询][会话缓存] 读取失败：${error.message}`);
  }
}

function saveCloseSession() {
  if (!closeSession) return;
  try {
    const file = closeSessionFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify({
      base: closeSession.base,
      cookie: cookieHeader(closeSession.cookies),
      csrf: closeSession.csrf,
      createdAt: closeSession.createdAt,
      configKey: closeSession.configKey,
    }), { mode: 0o600 });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } catch (error) {
    console.warn(`[普通查询][会话缓存] 保存失败：${error.message}`);
  }
}

function clearCloseSession() {
  closeSession = null;
  try { fs.rmSync(closeSessionFile(), { force: true }); } catch (_) {}
}

function closeSessionStatus() {
  loadCloseSession();
  const config = closeConfig();
  return {
    configured: Boolean(config.username && config.password),
    enabled: fundflowSourceEnabled(),
    loggedIn: fundflowSourceEnabled() && Boolean(closeSession && closeSession.configKey === config.key),
    sessions: closeSession ? 1 : 0,
  };
}

async function loginCloseSession() {
  await getCloseSession(true);
  return closeSessionStatus();
}

async function logoutCloseSession() {
  if (closeLoginPromise) await closeLoginPromise.catch(() => {});
  loadCloseSession();
  const session = closeSession;
  let remote = 0;
  if (session) {
    try {
      const response = await requestWithTimeout(`${session.base.replace(/\/+$/, '')}/logout`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          'X-CSRF-Token': session.csrf,
          Cookie: cookieHeader(session.cookies),
        },
        body: new URLSearchParams({ csrf_token: session.csrf }).toString(),
      });
      if (response.ok || [301, 302, 303, 307, 308].includes(response.status)) remote = 1;
      await response.body?.cancel().catch?.(() => {});
    } catch (_) {}
  }
  clearCloseSession();
  closeLoginBlockedUntil = 0;
  return { sessions: session ? 1 : 0, remote, loggedIn: false };
}

function closeConfig() {
  const settings = (db.get() && db.get().settings) || {};
  const base = String(settings.darkFundCloseApiUrl || process.env.DARK_FUND_CLOSE_API_URL || 'https://fundflow.shiluan.space')
    .trim().replace(/\/+$/, '');
  const username = String(settings.darkFundCloseUsername || process.env.DARK_FUND_CLOSE_USERNAME || '').trim();
  const password = String(decryptSecret(settings.darkFundClosePassword, 'darkFundClosePassword')
    || process.env.DARK_FUND_CLOSE_PASSWORD || '');
  return { base, username, password, key: `${base}\n${username}\n${password}` };
}

function fundflowSourceEnabled() {
  return db.get().settings?.fundflowSourceSessionEnabled !== false;
}

function assertFundflowSourceEnabled() {
  if (!fundflowSourceEnabled()) throw new Error('fundflow 源站已登出，请先在功能设置中登录');
}

function timeoutMs() {
  return Math.max(1000, Number(process.env.DARK_FUND_CLOSE_API_TIMEOUT_MS) || 10000);
}

function requestWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function readSetCookies(headers) {
  if (headers && typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  const combined = headers && headers.get && headers.get('set-cookie');
  return combined ? combined.split(/,(?=\s*[^;,\s]+=)/) : [];
}

function mergeCookies(jar, headers) {
  readSetCookies(headers).forEach((line) => {
    const pair = String(line).split(';', 1)[0];
    const splitAt = pair.indexOf('=');
    if (splitAt > 0) {
      const name = pair.slice(0, splitAt).trim();
      const value = pair.slice(splitAt + 1).trim();
      if (!value || /;\s*Max-Age\s*=\s*0(?:;|$)/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
  });
}

function cookieHeader(jar) {
  return Array.from(jar.entries()).map(([key, value]) => `${key}=${value}`).join('; ');
}

function csrfFromHtml(html) {
  const matched = String(html || '').match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i)
    || String(html || '').match(/<meta\s+content=["']([^"']+)["']\s+name=["']csrf-token["']/i);
  return matched ? matched[1] : '';
}

function rateLimitDelay(response, fallbackMs = 60000) {
  const raw = response.headers.get('retry-after');
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(3600000, seconds * 1000);
  const at = Date.parse(String(raw || ''));
  if (Number.isFinite(at)) return Math.min(3600000, Math.max(1000, at - Date.now()));
  return fallbackMs;
}

function rateLimitedError(response) {
  const retryAfterMs = rateLimitDelay(response);
  closeLoginBlockedUntil = Date.now() + retryAfterMs;
  return Object.assign(new Error('普通查询数据源登录过于频繁，请稍后重试'), {
    status: 429,
    retryAfterMs,
  });
}

async function closeLoginPage(url, cookies, options, request, base) {
  let target = new URL(url);
  let init = { ...options };
  for (let hop = 0; hop < 6; hop += 1) {
    if (target.origin !== new URL(base).origin || target.username || target.password) {
      throw Object.assign(new Error('普通查询登录跳转到其他站点，已停止发送凭据'), { status: 502 });
    }
    const response = await request(target.href, {
      ...init, redirect: 'manual',
      headers: { ...init.headers, Cookie: cookieHeader(cookies) },
    });
    mergeCookies(cookies, response.headers);
    if (response.status === 429) throw rateLimitedError(response);
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
    await response.body?.cancel();
    target = new URL(location, target);
    if ([301, 302, 303].includes(response.status)) {
      init = { method: 'GET', headers: { Accept: 'text/html' } };
    }
  }
  throw Object.assign(new Error('普通查询登录跳转次数过多'), { status: 502 });
}

function closeLoginFailure(html, config, stage, status) {
  const text = String(html || '');
  const match = text.match(/<(?:div|p|li|span)\b[^>]*(?:class=["'][^"']*(?:alert|error|flash)[^"']*["']|role=["']alert["'])[^>]*>([\s\S]*?)<\/(?:div|p|li|span)>/i);
  let detail = match ? match[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
  for (const secret of [config.username, config.password]) {
    if (secret) detail = detail.split(secret).join('[已隐藏]');
  }
  detail = detail.slice(0, 160);
  return Object.assign(new Error(`普通查询源站登录失败（${stage}，HTTP ${status}）${detail ? '：' + detail : '：未建立有效登录会话'}`), {
    status: 502, upstreamStatus: status,
  });
}

function isCloseLoginHtml(html) {
  return /<form\b[^>]*action\s*=\s*["']\/login(?:[?][^"']*)?["']/i.test(html)
    || /<title>\s*登录\s*-/i.test(html);
}

async function loginCloseService(config = closeConfig(), request = requestWithTimeout) {
  const { base, username, password } = config;
  if (!username || !password) {
    throw Object.assign(new Error('普通查询数据账号尚未配置'), { status: 503 });
  }
  const cookies = new Map();
  const loginPage = await closeLoginPage(`${base}/login`, cookies, { headers: { Accept: 'text/html' } }, request, base);
  const loginHtml = await loginPage.text();
  const loginCsrf = csrfFromHtml(loginHtml);
  if (!loginPage.ok || !loginCsrf) throw closeLoginFailure(loginHtml, config, '读取登录页', loginPage.status);
  const body = new URLSearchParams({ username, password, csrf_token: loginCsrf });
  let appPage = await closeLoginPage(`${base}/login`, cookies, {
    method: 'POST',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      Origin: new URL(base).origin,
      Referer: `${base}/login`,
      'X-CSRF-Token': loginCsrf,
    },
    body: body.toString(),
  }, request, base);
  let appHtml = await appPage.text();
  if (!appPage.ok || isCloseLoginHtml(appHtml)) throw closeLoginFailure(appHtml, config, '提交登录', appPage.status);
  let csrf = csrfFromHtml(appHtml);
  if (!csrf) {
    appPage = await closeLoginPage(`${base}/`, cookies, { headers: { Accept: 'text/html' } }, request, base);
    appHtml = await appPage.text();
    csrf = csrfFromHtml(appHtml);
  }
  if (!appPage.ok || !csrf || isCloseLoginHtml(appHtml)) throw closeLoginFailure(appHtml, config, '验证登录会话', appPage.status);
  closeLoginBlockedUntil = 0;
  return { base, cookies, csrf, createdAt: Date.now(), configKey: config.key };
}


async function getCloseSession(force = false) {
  assertFundflowSourceEnabled();
  loadCloseSession();
  const config = closeConfig();
  if (!force && closeSession && closeSession.configKey === config.key) return closeSession;
  if (closeSession && closeSession.configKey !== config.key) clearCloseSession();
  if (Date.now() < closeLoginBlockedUntil) {
    throw Object.assign(new Error('普通查询数据源登录过于频繁，请稍后重试'), {
      status: 429,
      retryAfterMs: closeLoginBlockedUntil - Date.now(),
    });
  }
  if (!closeLoginPromise) {
    closeLoginPromise = loginCloseService(config)
      .then((session) => { closeSession = session; saveCloseSession(); return session; })
      .finally(() => { closeLoginPromise = null; });
  }
  return closeLoginPromise;
}

async function closeApiRequest(path, options = {}, retryLogin = true) {
  const session = await getCloseSession();
  const headers = {
    Accept: 'application/json',
    Cookie: cookieHeader(session.cookies),
    ...(options.headers || {}),
  };
  if (options.method && options.method !== 'GET') headers['X-CSRF-Token'] = session.csrf;
  const response = await requestWithTimeout(`${session.base}${path}`, { ...options, headers });
  mergeCookies(session.cookies, response.headers);
  if (response.status === 401 && retryLogin) {
    clearCloseSession();
    await getCloseSession(true);
    return closeApiRequest(path, options, false);
  }
  let payload = null;
  try { payload = await response.json(); } catch (error) { payload = {}; }
  if (!response.ok) {
    const message = payload && payload.error ? payload.error : `普通查询数据接口返回${response.status}`;
    throw Object.assign(new Error(message), { status: response.status === 429 ? 429 : 502, upstreamStatus: response.status });
  }
  return payload;
}

function exactSearchStock(items, stockCode) {
  if (!Array.isArray(items)) return null;
  return items.find((item) => stockCodeFrom(item && (item.code || item.stock)) === stockCode) || null;
}

async function searchCloseStock(stockCode, request = closeApiRequest) {
  const items = await request(`/api/search?q=${encodeURIComponent(stockCode)}`);
  if (!Array.isArray(items)) {
    const detail = items && typeof items.error === 'string' ? items.error : '预期股票列表，实际返回格式不符';
    throw Object.assign(new Error(`普通查询搜索接口异常：${detail}`), { status: 502 });
  }
  const found = exactSearchStock(items, stockCode);
  if (found) return found;
  const count = Array.isArray(items) ? items.length : 0;
  throw Object.assign(new Error(`普通查询未匹配到股票${stockCode}（上游搜索返回${count}项）`), { status: 404 });
}

async function waitCloseTask(taskId) {
  const pollMs = Math.max(3000, Number(process.env.DARK_FUND_CLOSE_POLL_MS) || 3000);
  const deadline = Date.now() + Math.max(5000, Number(process.env.DARK_FUND_CLOSE_TASK_TIMEOUT_MS) || 90000);
  while (Date.now() < deadline) {
    const task = await closeApiRequest(`/api/task/${encodeURIComponent(taskId)}`);
    if (task.state === 'ready') return task.result;
    if (task.state === 'failed') throw Object.assign(new Error(task.error || '普通查询任务失败'), { status: 502 });
    if (!CLOSE_TASK_PENDING_STATES.has(task.state)) {
      throw Object.assign(new Error(`普通查询返回未知状态：${task.state || '空'}`), { status: 502 });
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw Object.assign(new Error('普通查询任务等待超时'), { status: 504 });
}

async function fetchCloseKline(stock, request = closeApiRequest) {
  const raw = String(stock || '').trim().toLowerCase();
  const digits = raw.replace(/^(sh|sz|bj)/, '');
  const code = /^\d{6}$/.test(digits)
    ? (/^[569]/.test(digits) ? `sh${digits}` : /^[48]/.test(digits) ? `bj${digits}` : `sz${digits}`)
    : (/^(sh|sz|bj)\d{6}$/.test(raw) ? raw : '');
  if (!code) {
    throw Object.assign(new Error('K 线数据源股票代码无效'), { status: 502 });
  }
  const query = new URLSearchParams({
    code,
    days: '120',
    trend: '0',
    quant: '1',
  });
  return normalizeCloseKline(await request(`/api/monitor/kline?${query.toString()}`));
}

async function fetchCloseDarkFund(stockCode) {
  if (process.env.DARK_FUND_CLOSE_SAMPLE === '1') {
    if (stockCode !== '600105') throw Object.assign(new Error('示例数据仅支持600105'), { status: 503 });
    return normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, stockCode);
  }
  try {
    const found = await searchCloseStock(stockCode);
    const stock = String(found.code || found.stock || '').trim();
    if (!/^(sh|sz|bj)\d{6}$/i.test(stock)) throw Object.assign(new Error('普通查询数据源返回的股票代码无效'), { status: 502 });
    const created = await closeApiRequest('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stock }),
    });
    if (!created || !created.task_id) throw Object.assign(new Error('普通查询未返回任务编号'), { status: 502 });
    const result = normalizeCloseDarkFund(await waitCloseTask(created.task_id), stockCode);
    const kline = await fetchCloseKline(stock).catch(() => null);
    if (kline) result.kline = kline;
    return result;
  } catch (error) {
    if (error && error.name === 'AbortError') throw Object.assign(new Error('普通查询数据接口响应超时'), { status: 504 });
    throw error;
  }
}

module.exports = {
  SAMPLE_CLOSE_PAYLOAD,
  exactSearchStock,
  fetchCloseDarkFund,
  fetchCloseKline,
  isReusableCloseResult,
  nextTradingOpenAt,
  normalizeCloseDarkFund,
  normalizeCloseKline,
  relativeFundError,
  searchCloseStock,
  closeSessionStatus,
  loginCloseSession,
  loginCloseService,
  logoutCloseSession,
};
