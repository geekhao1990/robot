const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function resultMarkup() {
  const page = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.wxml'), 'utf8');
  const chart = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/period-flow.wxml'), 'utf8');
  return page.replace('<include src="./period-flow.wxml" />', chart);
}

function resultStyles() {
  const page = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result.wxss'), 'utf8');
  const chart = fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds-result/period-flow.wxss'), 'utf8');
  return page.replace('@import "./period-flow.wxss";', chart);
}

function loadPage() {
  const filename = require.resolve('../../miniprogram/pages/dark-funds-result/dark-funds-result');
  let page;
  const context = {
    Page: value => { page = value; },
    require: name => require(path.resolve(path.dirname(filename), name)),
    wx: { nextTick: callback => callback(), showModal: options => { context.modal = options; } },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context);
  page.setData = data => Object.assign(page.data, data);
  return { page, context };
}

function result(row) {
  return { stockCode: '600000', stockName: '测试股票', kind: 'close', days: [{ tradeDate: '2026-11-04', ...row }] };
}

test('1日复刻图：左侧明暗盘共用刻度，散户居右，金额与原图一致', () => {
  const { page } = loadPage();
  page.applyResult(result({ main: -84623000, listed: -74076000, grey: -10547000 }));
  assert.equal(page.data.unitLabel, '万元');
  assert.deepEqual(Array.from(page.data.summary, item => item.text), ['-8462.3', '8462.3']);
  const [listed, grey, retail] = page.data.dayBars;
  assert.deepEqual(Array.from(page.data.dayBars, item => item.text), ['-7407.6', '-1054.7', '8462.3']);
  assert.deepEqual(Array.from(page.data.dayBars, item => item.center), [12.5, 37.5, 75]);
  assert.equal(listed.height, 26.4);
  assert.equal(retail.height, 26.4);
  assert.ok(Math.abs(grey.height / listed.height - 1054.7 / 7407.6) < 1e-10);
  assert.equal(listed.positive, false);
  assert.equal(grey.positive, false);
  assert.equal(retail.positive, true);
});

test('正负反转、相互抵消和全零均不制造非零柱', () => {
  const { page } = loadPage();
  for (const [listed, grey] of [[74076000, 10547000], [40000000, -20000000], [-40000000, 40000000], [0, 0]]) {
    page.applyResult(result({ listed, grey, main: listed + grey }));
    assert.deepEqual(Array.from(page.data.dayBars, item => item.value), [listed, grey, -(listed + grey)]);
    for (const bar of page.data.dayBars) {
      assert.equal(bar.positive, bar.value >= 0);
      assert.ok(Number.isFinite(bar.height) && bar.height >= 0 && bar.height <= 26.4);
      if (bar.value === 0) assert.equal(bar.height, 0);
      assert.ok(bar.labelOffset < 80);
    }
  }
});

test('亿元自动换算仍一致，数值本身不重复添加单位', () => {
  const { page } = loadPage();
  page.applyResult(result({ main: 330000000, listed: 210000000, grey: 120000000 }));
  assert.equal(page.data.unitLabel, '亿元');
  assert.deepEqual(Array.from(page.data.summary, item => item.text), ['3.3', '-3.3']);
  assert.deepEqual(Array.from(page.data.dayBars, item => item.text), ['2.1', '1.2', '-3.3']);
});

test('独立取舍不补差：-0.72、1.79、1.06保持各自原始值；散户取main相反数', () => {
  const { page } = loadPage();
  const source = result({ main: 106400000, listed: -72100000, grey: 178500000 });
  page.applyResult(source);
  assert.deepEqual(Array.from(page.data.dayBars, item => item.text), ['-0.72', '1.79', '-1.06']);
  assert.deepEqual(Array.from(page.data.summary, item => item.text), ['1.06', '-1.06']);
  assert.equal(page.data.rows[0].greyText, '1.79亿');
  assert.equal(page.data.historySelected.flowBars[1].text, '1.79');
  assert.equal(source.days[0].grey, 178500000);
  // main remains authoritative even when source components do not sum exactly.
  page.applyResult(result({ main: 106000000, listed: -72000000, grey: 179000000 }));
  assert.equal(page.data.summary[0].value, 106000000);
  assert.equal(page.data.dayBars[2].value, -106000000);
});

test('正负半值对称四舍五入，不显示负零', () => {
  const { page } = loadPage();
  page.applyResult(result({ main: -106500000, listed: 0, grey: -178500000 }));
  assert.deepEqual(Array.from(page.data.summary, item => item.text), ['-1.07', '1.07']);
  assert.equal(page.data.dayBars[1].text, '-1.79');
  page.applyResult(result({ main: -1, listed: -1, grey: 0 }));
  assert.deepEqual(Array.from(page.data.summary, item => item.text), ['0', '0']);
});

test('网页版同样取消补差，和小程序取舍一致', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/web/dark-funds.js'), 'utf8');
  const context = { wdfNumber: value => Number(value) || 0 };
  vm.runInNewContext(source.slice(source.indexOf('function wdfChooseUnit('), source.indexOf('function wdfRolling(')), context);
  const unit = context.wdfChooseUnit([178500000]);
  const amounts = context.wdfBalanced({ main: 106400000, listed: -72100000, grey: 178500000 }, unit);
  assert.deepEqual(JSON.parse(JSON.stringify(amounts)), { main: 1.06, listed: -0.72, grey: 1.79 });
  assert.equal(context.wdfUnitText(-106500000, unit), '-1.07');
});

test('周期合计先累加后取舍，合并去重历史交易日；不足天数不造零', () => {
  const { page } = loadPage();
  const row = { main: 1490, listed: 500, grey: 990 };
  page.applyResult({ days: [{ tradeDate: '2026-11-04', ...row }], historyDays: [
    { tradeDate: '2026-10-30', ...row }, { tradeDate: '2026-11-03', ...row },
    { tradeDate: '2026-11-04', main: 999999, listed: 1, grey: 2 },
  ] });
  page.switchFundView({ currentTarget: { dataset: { view: 'trend3' } } });
  assert.equal(page.data.summary[0].value, 4470);
  assert.equal(page.data.summary[0].text, '0.4');
  page.switchFundView({ currentTarget: { dataset: { view: 'trend5' } } });
  assert.equal(page.data.flowHasData, false);
  assert.equal(page.data.dayBars.length, 0);
});

test('3日和5日累计接口原值使用一日样式，原趋势分别在独立画布绘制', () => {
  const { page } = loadPage();
  const days = Array.from({ length: 7 }, (_, i) => ({ tradeDate: `2026-10-${24 + i}`, main: (i + 1) * 20000, listed: (i + 1) * 10000, grey: (i + 1) * 10000 }));
  page.applyResult({ ...result({}), days });
  const bars = JSON.stringify(page.data.dayBars);
  page.setData = (data, callback) => { Object.assign(page.data, data); if (callback) callback(); };
  const drawn = [];
  page.drawTrend = (series, id) => drawn.push({ series, id });
  page.drawTrends();
  assert.equal(page.data.trendView, 3);
  assert.deepEqual(drawn.map(item => item.id), ['trendCanvas3']);
  assert.equal(drawn[0].series, page.trends.trend3);
  page.switchTrendView({ currentTarget: { dataset: { size: '5' } } });
  assert.equal(page.data.fundView, 'main');
  assert.equal(JSON.stringify(page.data.dayBars), bars);
  assert.deepEqual(drawn.map(item => item.id), ['trendCanvas3', 'trendCanvas5']);
  for (const [view, expected, main] of [['trend3', '18', '36'], ['trend5', '25', '50']]) {
    page.switchFundView({ currentTarget: { dataset: { view } } });
    assert.equal(page.data.dayBars[1].text, expected);
    assert.equal(page.data.summary[0].text, main);
    const prefix = view === 'trend3' ? '3日' : '5日';
    assert.deepEqual(Array.from(page.data.summary, item => item.label), [prefix + '主力净流入', prefix + '散户流入']);
    assert.equal(page.data.summary[1].value, -page.data.summary[0].value);
    assert.equal(page.data.flowHasData, true);
    assert.equal(page.data.trendView, 5);
    assert.deepEqual(Array.from(page.data.dayBars, item => item.center), [12.5, 37.5, 75]);
  }
  page.switchFundView({ currentTarget: { dataset: { view: 'main' } } });
  assert.equal(JSON.stringify(page.data.dayBars), bars);
  assert.equal(drawn.length, 2);
});

test('历史日弹窗不套用新的一日分区比例', () => {
  const { page } = loadPage();
  page.applyResult(result({ main: -84623000, listed: -74076000, grey: -10547000 }));
  const bars = page.data.historySelected.flowBars;
  assert.equal(bars[2].height, 120);
  assert.ok(bars.every(bar => !Object.hasOwn(bar, 'center')));
  assert.equal(bars[0].text, '-7407.6');
});

test('周期共用分区样式，移除3日5日趋势卡并保留三联K线', () => {
  const { page, context } = loadPage();
  page.showDayFlowInfo();
  assert.match(context.modal.content, /左侧两柱共用刻度/);
  assert.equal(context.modal.showCancel, false);
  const markup = resultMarkup();
  assert.match(markup, /wx:if="\{\{flowHasData\}\}" class="one-day-flow"/);
  assert.doesNotMatch(markup, /class="card period-trend-card"/);
  assert.doesNotMatch(markup, /3日5日暗盘趋势/);
  assert.doesNotMatch(markup, /trend-canvas/);
  assert.match(markup, /class="card triple-kline-card"/);
  assert.match(markup, /class="triple-kline-window-group"/);
  assert.doesNotMatch(markup, /30日主力趋势与 GS 信号/);
  assert.match(markup, /one-day-zero main/);
  assert.match(markup, /one-day-zero retail/);
});

test('一日菜单和港资链接仅展示，资金固定选中；汇总加粗、柱边数字常规', () => {
  const markup = resultMarkup();
  const menu = markup.slice(markup.indexOf('<view class="one-day-menu"'), markup.indexOf('<view class="one-day-title"'));
  for (const label of ['看点', '资讯', '盘口', '资金', '社区', '简况(F10)']) assert.ok(menu.includes(label));
  assert.equal((menu.match(/one-day-menu-item selected/g) || []).length, 1);
  assert.match(menu, /one-day-menu-item selected" aria-current="true">资金/);
  assert.doesNotMatch(menu, /bind|catch|navigator|url=/);
  const link = markup.match(/<view class="one-day-hk-link"[^]*?<\/view><\/view>/)[0];
  assert.match(link, /查看港资动向/);
  assert.match(link, /aria-disabled="true"/);
  assert.doesNotMatch(link, /bind|catch|navigator|url=/);
  const styles = resultStyles();
  for (const [selector, size] of [['one-day-total', 28], ['one-day-value', 24]]) {
    const rule = styles.match(new RegExp(`\\.${selector} \\{([^}]+)\\}`))[1];
    assert.match(rule, new RegExp(`font-size: ${size}rpx`));
    assert.match(rule, /font-weight: 500/);
    assert.match(rule, /font-synthesis: none/);
    if (selector === 'one-day-total') assert.match(rule, /-webkit-text-stroke: \.15px currentColor/);
    assert.match(rule, /font-family: "Bahnschrift", "DarkFlowDigits"/);
    assert.match(rule, /letter-spacing: -\.[36]rpx/);
  }
  for (const selector of ['one-day-menu', 'one-day-hk-link']) {
    assert.match(styles.match(new RegExp(`\\.${selector} \\{([^}]+)\\}`))[1], /pointer-events: none/);
  }
});

test('柱边金额采用固定CSS属性名，负数在柱底、正数在柱顶，兼容小程序编译', () => {
  const markup = resultMarkup();
  assert.match(markup, /wx:if="\{\{item.positive\}\}" class="one-day-value positive" style="left:\{\{item.center\}\}%;bottom:\{\{item.labelOffset\}\}%"/);
  assert.match(markup, /wx:if="\{\{!item.positive\}\}" class="one-day-value negative" style="left:\{\{item.center\}\}%;top:\{\{item.labelOffset\}\}%"/);
  assert.doesNotMatch(markup, /\{\{item.positive \? 'bottom' : 'top'\}\}/);
});

test('页面去除外层卡片和左右padding，3/5日净流入沿用1日数字字体并加粗', () => {
  const styles = resultStyles();
  const rule = name => styles.match(new RegExp(`\\.${name} \\{([^}]+)\\}`))[1];
  assert.match(rule('page'), /padding:\s*24rpx 0 70rpx/);
  assert.match(rule('card'), /padding: 30rpx 0/);
  assert.match(rule('card'), /border-radius: 0; box-shadow: none/);
  assert.match(rule('trend-value'), /font-family: "Bahnschrift", "DarkFlowDigits"/);
  assert.match(rule('trend-value'), /font-weight: 700/);
  assert.match(rule('detail-title'), /font-size: 32rpx; font-weight: 800/);
  assert.doesNotMatch(styles, /\.detail-title::before/);
});

test('紧凑头部保留数据时间和金手指入口；周期选中红底白字', () => {
  const markup = resultMarkup();
  assert.match(markup, /数据时间 \{\{result.displayDataTime\}\}/);
  assert.doesNotMatch(markup, /查询快照|数据日期 \{\{result.tradeDate/);
  assert.doesNotMatch(markup, /bindtap="generateSharePoster"/);
  assert.match(markup, /bindtap="openGoldPreview"/);
  assert.match(markup, /查看今日金手指阴阳谱/);
  assert.match(markup, /fund-heading-row[\s\S]*资金流向[\s\S]*fund-period-tabs/);
  for (const day of [1, 3, 5]) assert.match(markup, new RegExp(`bindtap="switchFundView">${day}日`));
  const styles = resultStyles();
  const active = styles.match(/\.fund-period-tabs \.segment\.active \{([^}]+)\}/)[1];
  assert.match(active, /color: #fff/);
  assert.match(active, /background: #f33f3a/);
});

test('1日3日5日汇总文字统一常规字重，数值保留适度加粗', () => {
  const markup = resultMarkup();
  const styles = resultStyles();
  assert.match(markup, /fundView === 'trend3' \|\| fundView === 'trend5' \? 'period-summary' : ''/);
  assert.match(markup, /class="one-day-summary-label">\{\{item.label\}\}/);
  assert.match(styles, /\.one-day-summary-label, \.period-summary \.one-day-summary-label \{ font-weight: 400; font-synthesis: none; \}/);
  assert.match(styles, /\.one-day-total \{[^}]*font-weight: 500;/);
});

test('汇总名称加粗，标题加粗、港资无下划线；底部标签独立留出间距', () => {
  const styles = resultStyles();
  const rule = name => styles.match(new RegExp(`\\.${name} \\{([^}]+)\\}`))[1];
  assert.match(rule('one-day-summary-item'), /font-family: "DarkFlowLabels"/);
  assert.match(rule('one-day-summary-item'), /font-weight: 700/);
  assert.match(rule('one-day-summary-item'), /letter-spacing: -\.4rpx/);
  assert.match(rule('one-day-summary-item'), /font-size: 24rpx/);
  assert.match(rule('one-day-title'), /font-weight: 700/);
  assert.match(rule('one-day-hk-link text'), /text-decoration: none/);
  assert.match(rule('one-day-name'), /bottom: -20rpx/);
  assert.match(rule('one-day-chart'), /margin-bottom: 20rpx/);
  assert.match(rule('one-day-flow'), /border: none/);
  const markup = resultMarkup();
  assert.match(markup, /one-day-info-glyph/);
  assert.match(markup, /one-day-info-dot/);
  assert.match(markup, /one-day-info-stem/);
  assert.doesNotMatch(markup, /<text>i<\/text>/);
});

test('中文黑体和备用数字字体随包内置，WOFF文件完整且附许可', () => {
  const stylesheet = fs.readFileSync(require.resolve('../../miniprogram/styles/dark-flow-fonts.wxss'), 'utf8');
  const faces = [...stylesheet.matchAll(/font-family: "([^"]+)"; font-style: normal; font-weight: (\d+); src: url\("data:font\/woff;base64,([^"]+)"\)/g)];
  assert.deepEqual(faces.map(match => [match[1], match[2]]), [['DarkFlowDigits', '400'], ['DarkFlowLabels', '400'], ['DarkFlowLabels', '700']]);
  for (const match of faces) {
    const buffer = Buffer.from(match[3], 'base64');
    assert.equal(buffer.subarray(0, 4).toString(), 'wOFF');
    assert.equal(buffer.readUInt32BE(8), buffer.length);
  }
  assert.ok(stylesheet.length < 25000);
  for (const license of ['D-DIN-OFL.txt', 'NotoSansSC-OFL.txt']) {
    assert.match(fs.readFileSync(path.join(__dirname, '../../miniprogram/styles/font-licenses', license), 'utf8'), /SIL OPEN FONT LICENSE/);
  }
});

test('全屏资金图按设备像素比导出高分画布，预览仍使用原逻辑尺寸', async () => {
  const utilsPath = require.resolve('../../miniprogram/utils/period-flow-image');
  delete require.cache[utilsPath];
  const { exportPeriodFlow, canvasPixelRatio } = require(utilsPath);
  assert.equal(canvasPixelRatio({ getWindowInfo: () => ({ pixelRatio: 3 }) }), 3);
  assert.equal(canvasPixelRatio({ getSystemInfoSync: () => ({ pixelRatio: 2.625 }) }), 2.625);
  assert.equal(canvasPixelRatio({ getWindowInfo: () => ({ pixelRatio: 8 }) }), 4);

  const makeNode = (overrides = {}) => Object.assign({
    left: 0, top: 0, width: 20, height: 20, right: 20, bottom: 20,
    fontSize: '12px', fontWeight: '400', fontFamily: 'sans-serif', color: '#000',
    backgroundColor: '#000', letterSpacing: '0', paddingBottom: '0',
    borderTopWidth: '1', borderBottomWidth: '1', borderTopColor: '#000', borderRadius: '0',
  }, overrides);
  const nodeRows = [
    [makeNode({ bottom: 40 })],
    Array.from({ length: 6 }, () => makeNode()),
    [], [makeNode()], [], [makeNode()], [makeNode()], [], [], [makeNode()], [makeNode()], [],
    [makeNode(), makeNode()], [makeNode(), makeNode()], [],
    [], [makeNode(), makeNode(), makeNode()], [makeNode(), makeNode(), makeNode()],
  ];
  const scaleCalls = [];
  const fillStyles = [];
  const drawImageCalls = [];
  const context = new Proxy({
    measureText: text => ({ width: String(text).length * 6 }),
    scale: (...args) => scaleCalls.push(args),
    fillText: () => {},
    drawImage: (...args) => drawImageCalls.push(args),
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'string') target[key] = () => {};
      return target[key];
    },
    set(target, key, value) {
      if (key === 'fillStyle') fillStyles.push(value);
      target[key] = value;
      return true;
    },
  });
  const canvas = {
    width: 0, height: 0, getContext: () => context,
    createImage: () => {
      const image = {};
      Object.defineProperty(image, 'src', { set() { queueMicrotask(() => image.onload && image.onload()); } });
      return image;
    },
  };
  let exported;
  const query = {
    in: () => query,
    select: () => ({ fields: () => query }),
    selectAll: () => ({ fields: () => query }),
    exec: callback => callback([{ left: 0, top: 0, width: 320, height: 240, dataset: { view: 'main' } }, { node: canvas }, ...nodeRows]),
  };
  const previousWx = global.wx;
  global.wx = {
    getWindowInfo: () => ({ pixelRatio: 3 }),
    createSelectorQuery: () => query,
    canvasToTempFilePath: (options, page) => {
      assert.equal(page, 'page');
      exported = options;
      options.success({ tempFilePath: '/tmp/flow.png' });
    },
  };
  try {
    const flow = {
      unitLabel: '万元',
      summary: [{ label: '主力净流入', text: '1.0', positive: true }, { label: '散户流入', text: '-1.0', positive: false }],
      dayBars: [
        { label: '明盘', text: '0.8', positive: true },
        { label: '暗盘', text: '0.2', positive: true },
        { label: '散户', text: '-1.0', positive: false },
      ],
    };
    const result = await exportPeriodFlow('page', flow, 'main');
    assert.deepEqual(Array.from(scaleCalls), [[3, 3]]);
    assert.equal(canvas.width, 960);
    assert.equal(canvas.height, 720);
    assert.equal(exported.destWidth, 960);
    assert.equal(exported.destHeight, 720);
    assert.deepEqual(result, { path: '/tmp/flow.png', width: 320, height: 240 });
    assert.ok(fillStyles.includes('#fff'));
    assert.ok(drawImageCalls.length > 0);

    fillStyles.length = 0;
    drawImageCalls.length = 0;
    const darkResult = await exportPeriodFlow('page', flow, 'main', { dark: true });
    assert.deepEqual(darkResult, { path: '/tmp/flow.png', width: 320, height: 240 });
    assert.ok(fillStyles.includes('#000'));
    assert.equal(drawImageCalls.length, 0);
  } finally {
    global.wx = previousWx;
  }
});
