const KLINE_WINDOWS = [30, 60, 120];

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeGs(value) {
  const raw = String(value == null ? '' : value).trim();
  if (/^[1-4]$/.test(raw)) return Number(raw);
  if (raw === 'G') return 3;
  if (raw === 'g') return 4;
  if (raw === 'S') return 2;
  if (raw === 's') return 1;
  return 0;
}

function gsMeta(value, intraday = false) {
  const gs = normalizeGs(value);
  if (gs === 1) return { gs, label: 'S 区间', tone: 'down', trigger: false, marker: '' };
  if (gs === 2) return { gs, label: 'S 信号', tone: 'down', trigger: true, marker: intraday ? 'S盘' : 'S' };
  if (gs === 3) return { gs, label: 'G 信号', tone: 'up', trigger: true, marker: intraday ? 'G盘' : 'G' };
  if (gs === 4) return { gs, label: 'G 区间', tone: 'up', trigger: false, marker: '' };
  return { gs: 0, label: '', tone: 'muted', trigger: false, marker: '' };
}

function rowMap(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && row.tradeDate) map.set(String(row.tradeDate), row);
  }
  return map;
}

function movingAverage(bars, size) {
  const map = new Map();
  let sum = 0;
  for (let index = 0; index < bars.length; index += 1) {
    sum += bars[index].close;
    if (index >= size) sum -= bars[index - size].close;
    if (index >= size - 1) map.set(bars[index].date, Math.round(sum / size * 100) / 100);
  }
  return map;
}

function finiteMap(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const value = numberOrNull(row[key]);
    if (value !== null) map.set(row.date, value);
  }
  return map;
}

function buildKlineRows(result) {
  const payload = result && result.kline && typeof result.kline === 'object' ? result.kline : {};
  const rawMap = new Map();
  for (const item of Array.isArray(payload.bars) ? payload.bars : []) {
    const date = String(item && item.date || '').slice(0, 10);
    const open = numberOrNull(item && item.open);
    const high = numberOrNull(item && item.high);
    const low = numberOrNull(item && item.low);
    const close = numberOrNull(item && item.close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || [open, high, low, close].some(value => value === null) || high < low) continue;
    rawMap.set(date, { date, open, high, low, close });
  }
  const tradeDate = String(result && result.tradeDate || '').slice(0, 10);
  const bars = [...rawMap.values()]
    .filter(row => !tradeDate || row.date <= tradeDate)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-120);
  const funds = rowMap([...(result && result.historyDays || []), ...(result && result.days || [])].map(row => ({
    ...row,
    tradeDate: row.tradeDate || row.trade_date,
  })));
  const quantRows = Array.isArray(payload.quantBars) ? payload.quantBars : [];
  const quantByDate = new Map(quantRows.map(row => [String(row.date || '').slice(0, 10), row]));
  const ma5 = movingAverage(bars, 5);
  const ma10 = movingAverage(bars, 10);
  const ma20 = movingAverage(bars, 20);
  const ma50 = movingAverage(bars, 50);
  const ma200 = movingAverage(bars, 200);
  const maMaps = { ma5, ma10, ma20, ma50, ma200 };
  return bars.map((bar, index) => {
    const fund = funds.get(bar.date) || {};
    const quant = quantByDate.get(bar.date) || {};
    const gs = normalizeGs(fund.gs);
    const gsIntraday = !!(fund.gsIntraday ?? fund.gs_intraday);
    const previousClose = index > 0 ? bars[index - 1].close : null;
    const changePct = previousClose && previousClose > 0
      ? (bar.close - previousClose) / previousClose * 100
      : (bar.open > 0 ? (bar.close - bar.open) / bar.open * 100 : null);
    return {
      ...bar,
      index,
      main: numberOrNull(fund.main),
      grey: numberOrNull(fund.grey),
      listed: numberOrNull(fund.listed),
      gs,
      gsIntraday,
      gsMeta: gsMeta(gs, gsIntraday),
      changePct,
      ema10: numberOrNull(quant.ema10),
      ema20: numberOrNull(quant.ema20),
      ema50: numberOrNull(quant.ema50),
      ema200: numberOrNull(quant.ema200),
      dollarVol: numberOrNull(quant.dollar_vol ?? quant.dollarVol),
      avgDvol20d: numberOrNull(quant.avg_dvol_20d ?? quant.avgDvol20d),
      volRatio: numberOrNull(quant.vol_ratio ?? quant.volRatio),
      volColor: String(quant.vol_color ?? quant.volColor ?? '').trim().toUpperCase(),
      pocketPivot: !!(quant.pocket_pivot ?? quant.pocketPivot),
      riskVolDump: !!(quant.risk_vol_dump ?? quant.riskVolDump),
      signal: String(quant.signal || '').trim().toUpperCase(),
      trimTier: numberOrNull(quant.trim_tier ?? quant.trimTier),
      ...Object.fromEntries(Object.entries(maMaps).map(([key, map]) => [key, map.get(bar.date) ?? null])),
    };
  });
}

function buildKlineModel(result, windowDays = 30) {
  const allRows = buildKlineRows(result);
  const requested = KLINE_WINDOWS.includes(Number(windowDays)) ? Number(windowDays) : 30;
  const rows = allRows.slice(-requested);
  const cumulative = new Map();
  let total = 0;
  let hasDark = false;
  for (const row of rows) {
    if (row.grey !== null) {
      total += row.grey;
      hasDark = true;
    }
    if (hasDark) cumulative.set(row.date, total);
  }
  const payload = result && result.kline && typeof result.kline === 'object' ? result.kline : {};
  const quantBars = Array.isArray(payload.quantBars) ? payload.quantBars : [];
  const quantSet = new Set(quantBars.map(row => String(row.date || '').slice(0, 10)));
  const rowsWithCumulative = rows.map(row => ({ ...row, cumulativeGrey: cumulative.has(row.date) ? cumulative.get(row.date) : null }));
  const signals = new Map();
  for (const event of payload.signals && Array.isArray(payload.signals.events) ? payload.signals.events : []) {
    if (event && event.date) signals.set(String(event.date), event);
  }
  return {
    windowDays: requested,
    rows: rowsWithCumulative,
    allRows,
    cumulativeGrey: rowsWithCumulative.map(row => row.cumulativeGrey),
    hasQuant: rows.some(row => quantSet.has(row.date)),
    hasFlow: rows.some(row => row.listed !== null || row.grey !== null),
    hasDark,
    hasGs: rows.some(row => row.gs >= 1 && row.gs <= 4),
    srLadder: payload.srLadder || null,
    signals,
    signalRisk: !!(payload.signals && payload.signals.riskVolDump),
    isIntradayEstimate: !!payload.isIntradayEstimate,
    priceDecimals: Number.isInteger(Number(payload.priceDecimals)) ? Math.max(0, Math.min(4, Number(payload.priceDecimals))) : 2,
    trendLine: Array.isArray(payload.trendLine) ? payload.trendLine : [],
    adjustLabel: String(payload.adjustLabel || '前复权'),
  };
}

function formatMoney(value) {
  const number = numberOrNull(value);
  if (number === null) return '--';
  if (Math.abs(number) < 0.5) return '0';
  const absolute = Math.abs(number);
  const sign = number < 0 ? '-' : '+';
  if (absolute >= 100000000) return `${sign}${(absolute / 100000000).toFixed(2)}亿`;
  if (absolute >= 10000) return `${sign}${(absolute / 10000).toFixed(1)}万`;
  return `${sign}${absolute.toFixed(0)}`;
}

function formatVolume(value) {
  const number = numberOrNull(value);
  if (number === null || number < 0) return '--';
  if (number >= 100000000) return `${(number / 100000000).toFixed(2)}亿`;
  if (number >= 10000) return `${Math.round(number / 10000)}万`;
  return `${Math.round(number)}`;
}

function formatPercent(value, plus = true) {
  const number = numberOrNull(value);
  if (number === null) return '--';
  return `${plus && number > 0 ? '+' : ''}${number.toFixed(2)}%`;
}

function toneClass(value) {
  const number = numberOrNull(value);
  if (number === null || Math.abs(number) < 0.000001) return 'flat';
  return number > 0 ? 'up' : 'down';
}

function priceText(value, decimals = 2) {
  const number = numberOrNull(value);
  return number === null || number <= 0 ? '--' : number.toFixed(decimals);
}

module.exports = {
  KLINE_WINDOWS,
  buildKlineModel,
  buildKlineRows,
  formatMoney,
  formatPercent,
  formatVolume,
  gsMeta,
  normalizeGs,
  priceText,
  toneClass,
};
