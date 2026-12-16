const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {
  SAMPLE_CLOSE_PAYLOAD,
  fetchCloseKline,
  isReusableCloseResult,
  normalizeCloseDarkFund,
  normalizeCloseKline,
} = require('../src/dark-fund-close');
const {
  buildKlineModel,
  formatMoney,
  formatPercent,
  formatVolume,
  gsMeta,
} = require('../../miniprogram/utils/dark-fund-kline');

function dateAt(offset) {
  const date = new Date('2026-06-01T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function klineFixture(count = 65) {
  return {
    bars: Array.from({ length: count }, (_, index) => ({
      date: dateAt(index),
      open: 10 + index * 0.1,
      high: 10.5 + index * 0.1,
      low: 9.8 + index * 0.1,
      close: 10.2 + index * 0.1,
    })),
    quant: {
      board: { price_decimals: 2 },
      bars: Array.from({ length: count }, (_, index) => ({
        date: dateAt(index),
        ema10: 10 + index * 0.09,
        ema20: 10 + index * 0.08,
        ema50: 10 + index * 0.07,
        dollar_vol: 1000 + index,
        avg_dvol_20d: 980,
        vol_color: index % 3 === 0 ? 'BLUE' : 'RED',
        vol_ratio: 120,
        pocket_pivot: index === count - 1,
      })),
      latest: { date: dateAt(count - 1), ema10: 16, signal: 'BUY', trim_tier: 2 },
      sr_ladder: { s1: 15, r1: 17, sl: 14, r2: 18, s2: 13, poc: 15.5, hunt_zone: [14.2, 14.8] },
      signals: {
        events: [{ date: dateAt(count - 1), signal: 'BUY' }, { date: dateAt(count - 2), signal: 'TRIM', trim_tier: 2 }],
        risk_vol_dump: true,
      },
      is_intraday_estimate: true,
    },
    trend_line: [{ date: dateAt(count - 1), value: 10.8 }],
  };
}

test('源站 K 线按日期排序并保留 OHLC、量能、撑压和事件字段', () => {
  const payload = klineFixture(5);
  payload.bars.push({ ...payload.bars[0], close: 99 }, { date: 'bad', open: 1, high: 2, low: 1, close: 1.5 });
  const result = normalizeCloseKline(payload);
  assert.equal(result.bars.length, 5);
  assert.deepEqual(result.bars.map(row => row.date), Array.from({ length: 5 }, (_, index) => dateAt(index)));
  assert.equal(result.priceDecimals, 2);
  assert.equal(result.quantBars.length, 5);
  assert.equal(result.quantBars[0].volColor, 'BLUE');
  assert.equal(result.srLadder.huntZone[0], 14.2);
  assert.equal(result.signals.events.length, 2);
  assert.equal(result.signals.riskVolDump, true);
  assert.equal(result.isIntradayEstimate, true);
  assert.equal(result.trendLine[0].value, 10.8);
});

test('K 线补拉接口按源站参数取 120 日并自动补全市场前缀', async () => {
  let requested = '';
  const result = await fetchCloseKline('600105', async (url) => {
    requested = url;
    return klineFixture(3);
  });
  assert.equal(requested, '/api/monitor/kline?code=sh600105&days=120&trend=0&quant=1');
  assert.equal(result.bars.length, 3);
  await assert.rejects(fetchCloseKline('abc', async () => ({})), /股票代码无效/);
});

test('普通查询结果携带 GS 盘中标记，并以结果版本触发旧缓存升级', () => {
  const payload = JSON.parse(JSON.stringify(SAMPLE_CLOSE_PAYLOAD));
  payload.days[0].gs = 3;
  payload.days[0].gs_intraday = true;
  const result = normalizeCloseDarkFund(payload, '600105');
  assert.equal(result.resultVersion, 3);
  assert.equal(result.historyDays[result.historyDays.length - 1].gs, 3);
  assert.equal(result.historyDays[result.historyDays.length - 1].gsIntraday, true);
  const old = { ...result, resultVersion: 2 };
  assert.equal(isReusableCloseResult(result, '600105', Date.parse('2026-10-01T00:00:00Z')), true);
  assert.equal(isReusableCloseResult(old, '600105', Date.parse('2026-10-01T00:00:00Z')), false);
});

test('三联 K 线模型按窗口切片，累计暗盘在窗口内累加且缺值延续', () => {
  const kline = normalizeCloseKline(klineFixture(65));
  const historyDays = Array.from({ length: 30 }, (_, index) => {
    const sourceIndex = index + 35;
    return {
      tradeDate: dateAt(sourceIndex),
      main: index % 2 ? 100 : -50,
      grey: index === 10 ? null : index,
      listed: 1,
      gs: index % 4 + 1,
      gsIntraday: index === 29,
    };
  }).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const result = {
    tradeDate: dateAt(64),
    days: historyDays.slice(-7),
    historyDays,
    kline,
  };
  const model30 = buildKlineModel(result, 30);
  assert.equal(model30.rows.length, 30);
  assert.equal(model30.rows[29].gsMeta.label, 'S 信号');
  assert.equal(model30.rows[29].gsMeta.marker, 'S盘');
  assert.equal(model30.rows[10].cumulativeGrey, model30.rows[9].cumulativeGrey);
  assert.equal(model30.rows[11].cumulativeGrey - model30.rows[10].cumulativeGrey, 11);
  assert.equal(buildKlineModel(result, 60).rows.length, 60);
  assert.equal(buildKlineModel(result, 120).rows.length, 65);
});

test('金额、量能、涨跌幅和 G/S 文案沿用源站规则', () => {
  assert.equal(formatMoney(123456789), '+1.23亿');
  assert.equal(formatMoney(-12345.6), '-1.2万');
  assert.equal(formatMoney(0), '0');
  assert.equal(formatVolume(2296170000), '22.96亿');
  assert.equal(formatVolume(1986539400), '19.87亿');
  assert.equal(formatVolume(3473810500), '34.74亿');
  assert.equal(formatVolume(3210000), '321万');
  assert.equal(formatVolume(321), '321');
  assert.equal(formatPercent(1.234), '+1.23%');
  assert.equal(formatPercent(-0.5), '-0.50%');
  assert.deepEqual(gsMeta(3, false), { gs: 3, label: 'G 信号', tone: 'up', trigger: true, marker: 'G' });
  assert.equal(gsMeta(1).label, 'S 区间');
});

test('结果页用三联 K 线替换旧 30 日趋势模块', () => {
  const markup = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.wxml'), 'utf8');
  const styles = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.wxss'), 'utf8');
  assert.doesNotMatch(markup, /30日主力趋势与 GS 信号/);
  assert.doesNotMatch(markup, /period-trend-card|3日5日暗盘趋势/);
  assert.doesNotMatch(markup, /triple-kline-toolbar|triple-kline-chip/);
  assert.match(markup, /triple-kline-window-group/);
  assert.match(markup, /triple-kline-layer-menu/);
  assert.match(markup, /bindtap="toggleKlineLayers"/);
  assert.doesNotMatch(markup, /triple-kline-quote|triple-kline-ma-legend/);
  assert.ok(markup.indexOf('class="card triple-kline-card"') < markup.indexOf('class="card fund-card"'));
  assert.match(styles, /\.page\s*\{[^}]*padding:\s*24rpx 0 70rpx/);
  assert.match(styles, /\.hero\s*\{[^}]*margin:\s*0 20px 16rpx/);
  assert.match(styles, /\.triple-kline-card\s*\{[^}]*padding:\s*0[;}]/);
  assert.match(styles, /\.triple-kline-card\s*\{[^}]*border:\s*0[;}]/);
  assert.match(styles, /\.triple-kline-card\s*\{[^}]*border-radius:\s*0[;}]/);
  assert.match(styles, /\.triple-kline-topbar\s*\{[^}]*height:\s*60rpx/);
  assert.match(styles, /\.triple-kline-window\s*\{[^}]*font-size:\s*23rpx/);
  assert.match(styles, /\.triple-kline-canvas\s*\{[^}]*height:\s*366px/);
  assert.match(styles, /page,\s*\.page\s*\{[^}]*background:\s*#000/);
  assert.match(markup, /id="tripleKlineCanvas"/);
  assert.match(markup, /catchtouchmove="onKlineTouch"/);
});

test('页面初始化三联 K 线并支持切换窗口和副图模式', () => {
  let page;
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const wx = {
    nextTick(callback) {},
    createSelectorQuery() { return { in() { return this; }, select() { return this; }, fields() { return this; }, boundingClientRect() { return this; }, exec() {} }; },
    getWindowInfo() { return { pixelRatio: 2 }; },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: value => { page = value; },
    wx,
    require: name => require(path.resolve(path.dirname(filename), name)),
  });
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = patch => { page.data = { ...page.data, ...patch }; };
  const source = normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, '600105');
  source.kline = normalizeCloseKline(klineFixture(7));
  source.historyDays = source.historyDays.map((row, index) => ({ ...row, tradeDate: dateAt(index), gs: index + 1, grey: 100 }));
  source.days = source.historyDays.slice(-2);
  source.tradeDate = dateAt(6);
  page.applyResult(source);
  assert.equal(page.data.klineHasData, true);
  assert.equal(page.data.klineWindow, 30);
  assert.equal(page.data.klineSubMode, 'flow');
  assert.equal(page.data.klineLayersOpen, false);
  assert.equal(page.data.klineView.date, dateAt(6));
  page.toggleKlineLayers();
  assert.equal(page.data.klineLayersOpen, true);
  page.toggleKlineLayers();
  assert.equal(page.data.klineLayersOpen, false);
  page.switchKlineWindow({ currentTarget: { dataset: { days: 60 } } });
  assert.equal(page.data.klineWindow, 60);
  assert.equal(page.data.klineHasGs, true);
  page.toggleKlineSubMode({ currentTarget: { dataset: { mode: 'volume' } } });
  assert.equal(page.data.klineSubMode, 'volume');
});

test('三联 K 线画布支持 120 日、量能、全撑压和十字光标', () => {
  const { createCanvas } = require('@napi-rs/canvas');
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const context = { Page() {}, console, require: name => name.includes('dark-fund-kline') ? require('../../miniprogram/utils/dark-fund-kline') : {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(filename, 'utf8'), context);
  const kline = normalizeCloseKline(klineFixture(120));
  const historyDays = Array.from({ length: 30 }, (_, index) => ({
    tradeDate: dateAt(index + 90),
    main: index % 2 ? 1000000 : -800000,
    grey: index % 3 ? 400000 : -300000,
    listed: 1,
    gs: index % 4 + 1,
  }));
  const model = buildKlineModel({
    tradeDate: dateAt(119),
    historyDays,
    days: historyDays.slice(-7),
    kline,
  }, 120);
  const canvas = createCanvas(375, 366);
  assert.equal(vm.runInContext('KLINE_HEIGHT', context), 366);
  assert.equal(context.klineGeometry(375).axisWidth, 54);
  const colors = vm.runInContext('KLINE_COLORS', context);
  assert.equal(colors.crosshair, '#ffffff');
  assert.equal(colors.crosshairLabel, '#2f78d6');
  assert.equal(colors.ema10, '#d56eff');
  assert.equal(colors.ema50, '#38d878');
  const drawContext = canvas.getContext('2d');
  const strokes = [];
  const texts = [];
  const originalStroke = drawContext.stroke.bind(drawContext);
  const originalFillText = drawContext.fillText.bind(drawContext);
  drawContext.stroke = () => {
    strokes.push({ style: drawContext.strokeStyle, dash: drawContext.getLineDash() });
    return originalStroke();
  };
  drawContext.fillText = (text, ...args) => {
    texts.push(String(text));
    return originalFillText(text, ...args);
  };
  assert.doesNotThrow(() => context.renderTripleKlineChart(drawContext, 375, {
    model,
    selectedDate: dateAt(119),
    touchY: 120,
    showMa: true,
    showSr: true,
    showSignals: true,
    showExtended: true,
    showGs: true,
    subMode: 'volume',
  }));
  assert.ok(strokes.some(stroke => stroke.style === '#ffffff' && stroke.dash.length === 0));
  assert.ok(texts.includes(dateAt(119).replace(/-/g, '/')));
});

test('十字线切换日期时画布行情和副图读数槽位不移动', () => {
  const { createCanvas } = require('@napi-rs/canvas');
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const pageContext = { Page() {}, console, require: name => name.includes('dark-fund-kline') ? require('../../miniprogram/utils/dark-fund-kline') : {} };
  vm.createContext(pageContext);
  vm.runInContext(fs.readFileSync(filename, 'utf8'), pageContext);
  const historyDays = Array.from({ length: 30 }, (_, index) => ({
    tradeDate: dateAt(index),
    main: index % 2 ? 12345678 : -8765432,
    grey: index % 3 ? 4567890 : -3456789,
    listed: 1,
    gs: index % 4 + 1,
  }));
  const model = buildKlineModel({
    tradeDate: dateAt(29),
    historyDays,
    days: historyDays.slice(-7),
    kline: normalizeCloseKline(klineFixture(30)),
  }, 30);
  const canvas = createCanvas(375, 366);
  const context = canvas.getContext('2d');
  const fixedRows = new Set([201, 252, 303]);
  const captureSlotPositions = (selectedDate) => {
    const calls = [];
    const originalFillText = context.fillText.bind(context);
    context.fillText = (text, x, y, ...rest) => {
      calls.push({ text, x, y });
      return originalFillText(text, x, y, ...rest);
    };
    pageContext.renderTripleKlineChart(context, 375, {
      model,
      selectedDate,
      touchY: 120,
      showMa: true,
      showSr: true,
      showSignals: true,
      showExtended: false,
      showGs: true,
    });
    context.fillText = originalFillText;
    return calls
      .filter(call => call.y < 50 || fixedRows.has(Math.round(call.y)))
      .map(call => ({ text: call.text, x: call.x }));
  };
  const first = captureSlotPositions(dateAt(0));
  const second = captureSlotPositions(dateAt(29));
  assert.equal(first.length, 24);
  assert.equal(second.length, first.length);
  assert.deepEqual(second.map(call => call.x), first.map(call => call.x));
  assert.notDeepEqual(second.map(call => call.text), first.map(call => call.text));
});

test('暗盘 K 线黑底、EMA50、大单金额与窗口首日起累计，不再绘制旧 G/S 色带', () => {
  const { createCanvas } = require('@napi-rs/canvas');
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const source = fs.readFileSync(filename, 'utf8');
  assert.doesNotMatch(source, /KLINE_COLORS\.(gTint|sTint|gZone|sZone|gTrigger|sTrigger)|formatMoney\(-?mainMaximum\)/);
  const pageContext = { Page() {}, console, require: name => name.includes('dark-fund-kline') ? require('../../miniprogram/utils/dark-fund-kline') : {} };
  vm.createContext(pageContext);
  vm.runInContext(source, pageContext);
  const historyDays = Array.from({ length: 30 }, (_, index) => ({
    tradeDate: dateAt(index),
    main: index % 2 ? 12345678 : -8765432,
    grey: index % 3 ? 4567890 : -3456789,
    listed: 2345678 + index * 1000,
    gs: index % 4 + 1,
  }));
  const model = buildKlineModel({
    tradeDate: dateAt(29),
    historyDays,
    days: historyDays.slice(-7),
    kline: normalizeCloseKline(klineFixture(30)),
  }, 30);
  const canvas = createCanvas(375, 366);
  const context = canvas.getContext('2d');
  const texts = [];
  const textCalls = [];
  const originalFillText = context.fillText.bind(context);
  context.fillText = (text, x, y, ...rest) => {
    texts.push(String(text));
    textCalls.push({ text: String(text), x, y, width: context.measureText(String(text)).width });
    return originalFillText(text, x, y, ...rest);
  };
  pageContext.renderTripleKlineChart(context, 375, {
    model,
    selectedDate: dateAt(29),
    touchY: null,
    showMa: true,
    showSr: true,
    showSignals: true,
    showExtended: false,
    showGs: true,
  });
  assert.ok(texts.includes('大单金额：'));
  assert.ok(texts.includes('主力暗盘1日：'));
  assert.ok(texts.includes('成交额：'));
  assert.ok(texts.includes('20日均：'));
  assert.ok(texts.includes('成交量/50日均量：'));
  assert.ok(texts.includes('06-01 起累计：'));
  assert.ok(texts.some(text => text.startsWith('EMA50 ')));
  assert.ok(texts.some(text => /^\d{2}-\d{2}$/.test(text)), '窗口沿用日期');
  assert.equal(texts.some(text => ['主力净额', '暗盘净额'].includes(text)), false);
  ['成交额：', '大单金额：', '主力暗盘1日：'].forEach((label) => {
    const anchor = textCalls.find(call => call.text === label);
    assert.ok(anchor, `缺少指标标题：${label}`);
    const row = textCalls.filter(call => Math.abs(call.y - anchor.y) < 0.01).sort((a, b) => a.x - b.x);
    for (let index = 1; index < row.length; index += 1) {
      const gap = row[index].x - (row[index - 1].x + row[index - 1].width);
      assert.ok(gap >= -0.05, `${label} 行文字重叠`);
      assert.ok(gap <= 18.05, `${label} 行存在异常空白：${gap}`);
    }
  });
});

test('十字线松手后保留三秒，再清除并回到最新日线', () => {
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const source = fs.readFileSync(filename, 'utf8');
  let page;
  let timerId = 0;
  const pendingTimers = new Map();
  const delays = [];
  vm.runInNewContext(source, {
    Page: value => { page = value; },
    wx: {},
    console,
    setTimeout(callback, delay) {
      timerId += 1;
      pendingTimers.set(timerId, callback);
      delays.push(delay);
      return timerId;
    },
    clearTimeout(id) {
      pendingTimers.delete(id);
    },
    require: name => name.includes('dark-fund-kline') ? require('../../miniprogram/utils/dark-fund-kline') : {},
  });
  const historyDays = Array.from({ length: 30 }, (_, index) => ({
    tradeDate: dateAt(index),
    main: index % 2 ? 12345678 : -8765432,
    grey: index % 3 ? 4567890 : -3456789,
    listed: 2345678,
    gs: index % 4 + 1,
  }));
  const result = {
    tradeDate: dateAt(29),
    historyDays,
    days: historyDays.slice(-7),
    kline: normalizeCloseKline(klineFixture(30)),
  };
  page.data = { ...page.data, result, klineShowExtended: false };
  page.setData = patch => { page.data = { ...page.data, ...patch }; };
  page.drawTripleKline = () => {};
  page._klineCanvas = { width: 375, left: 0, top: 0 };
  page._unloaded = false;
  page.klineModel = buildKlineModel(result, 30);
  page.klineSelectedDate = page.klineModel.rows[page.klineModel.rows.length - 1].date;
  page.klineTouchY = null;

  const firstX = 80;
  page.onKlineTouch({ touches: [{ clientX: firstX, clientY: 90 }] });
  const firstSelected = page.klineSelectedDate;
  assert.notEqual(firstSelected, page.klineModel.rows[page.klineModel.rows.length - 1].date);
  page.onKlineTouchEnd();
  assert.equal(delays[0], 3000);
  assert.equal(pendingTimers.size, 1);
  assert.equal(page.klineSelectedDate, firstSelected);
  assert.equal(page.klineTouchY, 90);

  page.onKlineTouch({ touches: [{ clientX: 260, clientY: 120 }] });
  const secondSelected = page.klineSelectedDate;
  assert.notEqual(secondSelected, firstSelected);
  page.onKlineTouchEnd();
  assert.equal(pendingTimers.size, 1);
  assert.equal(delays[1], 3000);
  [...pendingTimers.values()][0]();
  assert.equal(page.klineTouchY, null);
  assert.equal(page.klineSelectedDate, page.klineModel.rows[page.klineModel.rows.length - 1].date);
  assert.equal(page.data.klineView.date, page.klineModel.rows[page.klineModel.rows.length - 1].date);
});

test('旧订单缺少 K 线时自动调用补拉接口并重绘', async () => {
  let page;
  let requestedCode = '';
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.js');
  const wx = {
    nextTick(callback) { callback(); },
    createSelectorQuery() { return { in() { return this; }, select() { return this; }, fields() { return this; }, exec() {} }; },
    getWindowInfo() { return { pixelRatio: 2 }; },
  };
  const fakeApi = {
    async getDarkFundKline(code) {
      requestedCode = code;
      return { kline: normalizeCloseKline(klineFixture(5)) };
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: value => { page = value; },
    wx,
    require: name => name.includes('dark-fund-kline')
      ? require('../../miniprogram/utils/dark-fund-kline')
      : name === '../../utils/api' ? fakeApi : {},
  });
  page.data = { ...page.data, result: { stockCode: '600105', tradeDate: dateAt(4) }, klineWindow: 30 };
  page.setData = (patch, callback) => { page.data = { ...page.data, ...patch }; if (callback) callback(); };
  await page.loadMissingKline(page.data.result, true);
  assert.equal(requestedCode, '600105');
  assert.equal(page.data.klineHasData, true);
  assert.equal(page.data.klineView.date, dateAt(4));
  assert.equal(page.data.klineSubMode, 'volume');
});
