const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sentiment = require('../src/sentiment-summary');
const { waitForHealth } = require('../scripts/install-sentiment-summary-ai-only-20261211.cjs');

const sample = {
  date: '2026年12月8日',
  market: {
    shanghai: '1.08%',
    shenzhen: '1.59%',
    chinext: '1.51%',
    star: '3.70%',
    median: '3.41%',
  },
  rows: [{
    name: '大胡子',
    strength: '9.4个',
    performance: '6776',
    change: '7.71%',
    recentState: '终结三连 ↓',
    mentalState: '元气大恢复！感觉自己又行了',
    avatar: '',
  }],
  warnings: [],
};

test('sentiment data keeps missing values blank and validates editable rows', () => {
  const normalized = sentiment.normalize({
    date: '2026年12月8日',
    market: { shanghai: null },
    rows: [{ name: '大胡子', strength: null, change: '上班ing' }],
  });
  assert.equal(normalized.market.shanghai, '');
  assert.equal(normalized.rows[0].strength, '');
  assert.equal(normalized.rows[0].performance, '');
  assert.equal(normalized.rows[0].change, '上班ing');
  assert.equal(sentiment.validate(sample).rows[0].name, '大胡子');
  assert.throws(() => sentiment.validate({ ...sample, date: '' }), /日期/);
  assert.throws(() => sentiment.validate({ ...sample, rows: [] }), /1至40行/);
  assert.throws(() => sentiment.validate({ ...sample, rows: [{ ...sample.rows[0], name: ' ' }] }), /昵称/);
});

test('sentiment recognition sends the screenshot to DeepSeek and normalizes nulls', async () => {
  const old = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'test';
  const calls = [];
  try {
    const result = await sentiment.recognize('data:image/png;base64,YQ==', async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                ...sample,
                rows: [{ ...sample.rows[0], performance: null, recentState: null }],
              }),
            },
          }],
        }),
      };
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(calls[0].options.body);
    assert.match(body.messages[0].content, /现有实力/);
    assert.match(body.messages[0].content, /不能填0/);
    assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,YQ==');
    assert.equal(result.data.rows[0].performance, '');
    assert.equal(result.data.rows[0].recentState, '');
  } finally {
    if (old === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = old;
  }
});

test('sentiment routes require admin and explicit confirmation', () => {
  const routes = {};
  const mod = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../src/routes/ladder.js'), 'utf8'),
    {
      module: mod,
      require: id => {
        if (id === '../auth') return { isAdmin: token => token === 'admin' };
        if (id === '../sentiment-summary') return sentiment;
        return {};
      },
    },
  );
  class E extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  mod.exports({ get: (path, handler) => { routes[path] = handler; }, post: (path, handler) => { routes[path] = handler; } }, E);
  assert.throws(() => routes['/api/admin/ladder/sentiment/config']({ headers: {} }), { status: 401 });
  assert.throws(
    () => routes['/api/admin/ladder/sentiment/confirm']({ headers: { authorization: 'admin' }, body: { data: sample } }),
    { status: 400 },
  );
  assert.equal(
    routes['/api/admin/ladder/sentiment/confirm']({
      headers: { authorization: 'admin' },
      body: { confirmed: true, data: sample },
    }).data.rows[0].name,
    '大胡子',
  );
});

test('admin AI media exposes sentiment generation and exact three new headers', async () => {
  const admin = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  const ladderScript = fs.readFileSync(path.join(__dirname, '../public/admin/ladder.js'), 'utf8');
  const sentimentScript = fs.readFileSync(path.join(__dirname, '../public/admin/sentiment-summary.js'), 'utf8');
  const content = {};
  const status = {};
  const context = {
    document: { getElementById: id => id === 'content' ? content : status },
    api: async () => ({ ranking: null }),
  };
  vm.runInNewContext(ladderScript, context);
  context.renderAiMedia();
  await Promise.resolve();
  assert.match(content.innerHTML, /情绪汇总图生成/);
  assert.match(content.innerHTML, /switchView\('sentimentSummary'\)/);
  assert.match(admin, /sentiment-summary-layout\.js/);
  assert.match(admin, /sentiment-summary-layout\.js\?v=20261214-publish/);
  assert.match(admin, /sentiment-summary-templates\.js\?v=20261214-publish/);
  assert.match(admin, /sentiment-summary\.js/);
  assert.match(admin, /TITLES\.sentimentSummary/);
  assert.match(admin, /v === 'sentimentSummary'\) renderSentimentSummary\(\)/);
  assert.match(sentimentScript, /<th>头像<\/th><th>昵称<\/th><th>现有实力<\/th><th>今日表现<\/th><th>今日波动<\/th><th>近期状态<\/th><th>今日精神状态<\/th>/);
  assert.match(sentimentScript, /经典白底表格/);
  assert.match(sentimentScript, /暗黑赛博风/);
  assert.match(sentimentScript, /大字报八卦风/);
  assert.match(sentimentScript, /游戏波动榜风/);
  assert.match(sentimentScript, /新增整行/);
  assert.match(sentimentScript, /删除整行/);
  assert.match(sentimentScript, /黑方块位置/);
  assert.match(sentimentScript, /sentimentDailyEdgeSquares/);
});

test('sentiment editor can add one whole row and delete it again', () => {
  const elements = {
    sentimentSummaryEditor: { innerHTML: '' },
    sentimentSummaryNotice: { textContent: '' },
    sentimentSummaryOutput: { innerHTML: '' },
  };
  const context = vm.createContext({
    document: {
      getElementById: id => elements[id] || { src: '' },
    },
    showAdminToast() {},
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../public/admin/sentiment-summary.js'), 'utf8'),
    context,
  );
  vm.runInContext('startBlankSentimentTable(); addSentimentRow(); globalThis.__afterAdd=sentimentSummaryData.rows.length; deleteSentimentRow(1); globalThis.__afterDelete=sentimentSummaryData.rows.length;', context);
  assert.equal(context.__afterAdd, 2);
  assert.equal(context.__afterDelete, 1);
  assert.match(elements.sentimentSummaryEditor.innerHTML, /<th>现有实力<\/th><th>今日表现<\/th><th>今日波动<\/th>/);
  assert.match(elements.sentimentSummaryEditor.innerHTML, /新增整行/);
  assert.match(elements.sentimentSummaryEditor.innerHTML, /删除整行/);
});

function layoutContext() {
  const context = {};
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../public/admin/sentiment-summary-layout.js'), 'utf8'),
    context,
  );
  return context;
}

function templateContext() {
  const context = layoutContext();
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../public/admin/sentiment-summary-templates.js'), 'utf8'),
    context,
  );
  return context;
}

test('sentiment classic canvas restores the previous layout and scales the full image to 1440 high', async () => {
  const calls = { text: [], images: [], fills: [] };
  const transforms = [];
  const ctx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    measureText: value => ({ width: Array.from(String(value)).length * 10 }),
    fillRect(...args) { calls.fills.push({ color: ctx.fillStyle, args }); },
    fillText(value, x, y) { calls.text.push({ value: String(value), x, y }); },
    save() {},
    restore() {},
    scale(x, y) { transforms.push({ x, y }); },
    beginPath() {},
    rect() {},
    clip() {},
    drawImage(...args) { calls.images.push(args); },
    arc() {},
    fill() {},
    translate() {},
    rotate() {},
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const context = layoutContext();
  context.document = { createElement: tag => tag === 'canvas' ? canvas : {} };
  const data = {
    ...sample,
    rows: [
      sample.rows[0],
      { ...sample.rows[0], name: '*大曾子', change: '-9.26%' },
    ],
  };
  const result = await context.drawSentimentSummary(data, '', async () => ({ width: 400, height: 500 }));
  assert.equal(result.width, 1101);
  assert.equal(result.height, 1440);
  const text = calls.text.map(item => item.value);
  for (const header of ['头像', '昵称', '现有实力', '今日表现', '今日波动', '近期状态', '今日精神状态']) {
    assert(text.includes(header), `missing header ${header}`);
  }
  assert(text.some(value => value.includes('2026年12月8日 情绪汇总')));
  assert(text.includes('本内容为公开数据收集整理，纯属娱乐复盘，不构成任何建议！'));
  assert(text.includes('大曾子'));
  assert(!text.includes('*大曾子'));
  assert.equal(calls.images.length, 2);
  for (const args of calls.images) {
    assert.equal(args.length, 9);
    assert.equal(args[7], 82);
    assert.equal(args[8], 567);
  }
  assert.equal(ctx.imageSmoothingEnabled, true);
  assert.equal(ctx.imageSmoothingQuality, 'high');
  assert.equal(canvas.width, 1101);
  assert.equal(canvas.height, 1440);
  assert.equal(transforms.length, 1);
  assert.equal(transforms[0].x, 1440 / 1412);
  assert.equal(transforms[0].y, 1440 / 1412);
  const edgeSquares = calls.fills.filter(item => (
    ['#ffe600', '#000000'].includes(item.color)
    && item.args[2] === 4
    && item.args[3] === 4
  ));
  assert.equal(edgeSquares.length, 2);
  assert.equal(edgeSquares[0].color, '#ffe600');
  assert.equal(edgeSquares[1].color, '#000000');
  assert.equal(edgeSquares[0].args[1], 0);
  assert.equal(edgeSquares[1].args[1], canvas.height - 4);
  for (const { args: [dotX] } of edgeSquares) {
    assert(
      dotX > 0 && dotX + 4 < canvas.width,
      `edge squares=${JSON.stringify(edgeSquares.map(item => item.args))}, canvas=${canvas.width}`,
    );
  }
  const layout = vm.runInNewContext(
    'sentimentLayout(data)',
    { data, sentimentLayout: context.sentimentLayout },
  );
  assert.equal(layout.padding, 0);
  assert.equal(layout.rowHeight, 567);
  assert.equal(layout.height, 1412);
  assert.equal(layout.bodyHeight, 1134);
  assert.equal(layout.columns.reduce((sum, column) => sum + column.width, 0), 1080);
  const output = context.sentimentClassicOutputMetrics(layout.width, layout.height);
  assert.equal(output.width, 1101);
  assert.equal(output.height, 1440);
  assert.equal(output.scale, 1440 / 1412);
});

test('18-row classic layout restores the previous proportions before the whole-image scale', () => {
  const context = layoutContext();
  const rows = Array.from({ length: 18 }, (_, index) => ({
    ...sample.rows[0],
    name: `博主${index + 1}`,
  }));
  const layout = context.sentimentLayout({ ...sample, rows });
  assert.equal(layout.rowHeight, 63);
  assert.equal(layout.bodyHeight, 1134);
  assert.equal(layout.height, 1412);
  assert.equal(layout.titleHeight, 58);
  assert.equal(layout.disclaimerHeight, 46);
  assert.equal(layout.marketHeight, 54);
  assert.equal(layout.headerHeight, 54);
  assert.equal(layout.footerHeight, 44);
  const output = context.sentimentClassicOutputMetrics(layout.width, layout.height);
  assert.equal(output.width, 1101);
  assert.equal(output.height, 1440);
  assert.equal(output.scale, 1440 / 1412);
});

test('market values use red for positive, green for negative and black for zero or text', () => {
  const context = layoutContext();
  assert.equal(context.sentimentMarketValueColor('0.17%'), '#d01d2b');
  assert.equal(context.sentimentMarketValueColor('-0.65%'), '#15803d');
  assert.equal(context.sentimentMarketValueColor('0%'), '#111');
  assert.equal(context.sentimentMarketValueColor('0.00%'), '#111');
  assert.equal(context.sentimentMarketValueColor('—'), '#111');
});

test('classic table rows use white background for zero and text changes', () => {
  const context = layoutContext();
  const palette = {
    background: '#ffffff',
    positive: '#f6b3bb',
    negative: '#b8ec9b',
  };
  assert.equal(context.sentimentChangeBackgroundColor('0%', palette), '#ffffff');
  assert.equal(context.sentimentChangeBackgroundColor('0.00%', palette), '#ffffff');
  assert.equal(context.sentimentChangeBackgroundColor('持平', palette), '#ffffff');
  assert.equal(context.sentimentChangeBackgroundColor('无法判断', palette), '#ffffff');
  assert.equal(context.sentimentChangeBackgroundColor('0.17%', palette), '#f6b3bb');
  assert.equal(context.sentimentChangeBackgroundColor('-0.65%', palette), '#b8ec9b');
});

test('sentiment background palette jitters every RGB channel by -4 to +4', () => {
  const context = layoutContext();
  let call = 0;
  const palette = context.sentimentRandomizedPalette(() => ((call++ * 7) % 10) / 10);
  const parse = value => {
    assert.match(value, /^#[0-9a-f]{6}$/);
    return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  };
  const pairs = [
    [palette.background, '#ffffff'],
    [palette.title, '#d31f26'],
    [palette.positive, '#f6b3bb'],
    [palette.negative, '#b8ec9b'],
  ];
  for (const [actual, base] of pairs) {
    const actualChannels = parse(actual);
    const baseChannels = parse(base);
    actualChannels.forEach((channel, index) => {
      const delta = channel - baseChannels[index];
      assert(delta >= -4 && delta <= 4, `${actual} channel ${index} delta ${delta}`);
    });
  }
});

test('all new template palettes jitter every RGB channel by -4 to +4', () => {
  const context = templateContext();
  const parse = value => {
    assert.match(value, /^#[0-9a-f]{6}$/);
    return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  };
  const bases = {
    cyber: {
      background: '#1e1e1e',
      panel: '#262626',
      positive: '#ff4500',
      negative: '#39ff14',
    },
    tabloid: {
      background: '#de071c',
      panel: '#111111',
      positive: '#ff4a4a',
      negative: '#2cff73',
      marketFlat: '#ffffff',
    },
    game: {
      background: '#06132b',
      panel: '#0c2148',
      positive: '#ff7168',
      negative: '#39ff14',
    },
  };
  for (const [template, expected] of Object.entries(bases)) {
    let call = 0;
    const random = () => [0, 0.999999, 0.555555][call++ % 3];
    const palette = context.sentimentTemplatePalette(template, random);
    for (const [key, baseColor] of Object.entries(expected)) {
      const actualChannels = parse(palette[key]);
      const baseChannels = parse(baseColor);
      actualChannels.forEach((channel, index) => {
        const delta = channel - baseChannels[index];
        assert(delta >= -4 && delta <= 4, `${template}.${key} channel ${index} delta ${delta}`);
      });
    }
  }
});

test('game ranking rows 04-18 expand to fill the space above the callout', () => {
  const context = templateContext();
  const grid = context.sentimentGameGridMetrics(8, 1440);
  assert.equal(grid.boardY, 504);
  assert.equal(grid.calloutY, 1259);
  assert(grid.cardHeight > 58);
  assert(Math.abs(
    grid.boardY + grid.boardHeight
    - (grid.calloutY - grid.boardToCalloutGap),
  ) < 1e-8);
});

test('sentiment creates two deterministic edge squares away from vertical edges', () => {
  const context = layoutContext();
  const first = context.sentimentDailyEdgeSquares(1080, 1412, '2026-12-08');
  const repeated = context.sentimentDailyEdgeSquares(1080, 1412, '2026-12-08');
  const nearbyDates = ['2026-12-09', '2026-12-10', '2026-12-11']
    .map(date => context.sentimentDailyEdgeSquares(1080, 1412, date));
  assert.deepEqual(first, repeated);
  assert(new Set([first, ...nearbyDates].map(value => JSON.stringify(value))).size > 1);
  assert.equal(first.length, 2);
  assert.equal(first.map(square => square.edge).join(','), 'top,bottom');
  assert.equal(first[0].y, 0);
  assert.equal(first[1].y, 1408);
  for (const square of first) {
    assert.equal(square.size, 4);
    assert(square.x > 0 && square.x + square.size < 1080);
  }
  assert.notEqual(first[0].x, first[1].x);
  assert.equal(context.sentimentEdgeSquareColor(first[0]), '#ffe600');
  assert.equal(context.sentimentEdgeSquareColor(first[1]), '#000000');
});

test('jiepan and yangdi avatars show the complete source instead of cropping the face', () => {
  const context = layoutContext();
  let draw = null;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {}, arc() {}, fill() {},
    drawImage(...args) { draw = args; },
  };
  for (const name of ['接盘哥', '羊弟']) {
    context.sentimentDrawAvatar(ctx, { width: 512, height: 512 }, 0, 0, 82, 100, { name });
    assert.equal(draw[3], 512);
    assert.equal(draw[4], 512);
    assert.equal(draw[5], 0);
    assert.equal(draw[6], 9);
    assert.equal(draw[7], 82);
    assert.equal(draw[8], 82);
    assert.equal(ctx.fillStyle, '#fff');
  }
  assert.equal(context.sentimentAvatarFile({ name: '大曾子' }), 'dacengzi.jpg');
  assert.equal(
    context.sentimentAvatarUrl({ name: '大曾子' }),
    '/admin/assets/emotion-avatars/dacengzi.jpg?v=20261212-v14',
  );
});

test('G界 and 牛弟 use the two confirmed distinct avatar images', () => {
  const directory = path.join(__dirname, '../public/admin/assets/emotion-avatars');
  const hash = name => crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(directory, name)))
    .digest('hex');
  assert.equal(hash('gjie-benzon.jpg'), '143bf843c72c8abae87ae943c5ac4811050162cfc32306d00b400db794b2a4e7');
  assert.equal(hash('niudi.jpg'), '98770016043cc500a4e5932662d90a6018c9187763a54e0c48f9c16cc737db8a');
  assert.notEqual(hash('gjie-benzon.jpg'), hash('niudi.jpg'));
});

test('three new canvas templates render real fields, crying avatars and one daily edge dot', async () => {
  const rowNames = [
    '大胡子', '大慧慧', '韭菜夏姐', '王小雨-U', '孙大鑫', '全职小海',
    '老徐', 'G界本尊', '米多宋', '小张吃饭用缸', '接盘哥', '羊弟',
    '牛弟', '野人哥', '小热芭', '秃哥', '土豆哥', '大曾子',
  ];
  const data = {
    ...sample,
    rows: rowNames.map((name, index) => ({
      ...sample.rows[0],
      name,
      strength: `${18 - index}.0个`,
      performance: String(9000 - index * 137),
      change: `${8.5 - index}%`,
      recentState: index % 2 ? '状态回落' : '继续观察',
      mentalState: index % 2 ? '今天先稳住' : '还在坚持复盘',
    })),
  };

  for (const template of ['cyber', 'tabloid', 'game']) {
    const calls = { text: [], images: [], fills: [], events: [] };
    const loaded = [];
    const fonts = [];
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      get font() { return this._font || ''; },
      set font(value) {
        this._font = value;
        fonts.push(value);
      },
      textAlign: '',
      textBaseline: '',
      measureText: value => ({ width: Array.from(String(value)).length * 10 }),
      fillRect(...args) { calls.fills.push({ color: ctx.fillStyle, args }); },
      strokeRect() {},
      strokeText() {},
      fillText(value, x, y) {
        calls.text.push({ value: String(value), x, y });
        calls.events.push({ type: 'text', value: String(value) });
      },
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      rect() {},
      clip() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      arc() {},
      fill() {},
      stroke() {},
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      drawImage(...args) {
        calls.images.push(args);
        calls.events.push({ type: 'image' });
      },
      translate() {},
      rotate() {},
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    const context = templateContext();
    context.document = { createElement: tag => tag === 'canvas' ? canvas : {} };
    const result = await context.drawSentimentSummary(
      data,
      '指标仓库',
      async src => {
        loaded.push(src);
        return { width: 400, height: 500 };
      },
      template,
    );
    assert.equal(result, canvas);
    assert.equal(canvas.width, 1080);
    assert.equal(canvas.height, 1440);
    const text = calls.text.map(item => item.value);
    const edgeDots = calls.fills.filter(
      item => ['#ffe600', '#000000'].includes(item.color)
        && item.args.length === 4
        && item.args[2] === 4
        && item.args[3] === 4,
    );
    assert.equal(edgeDots.length, 2, `${template} should draw exactly two edge squares`);
    assert.equal(edgeDots[0].color, '#ffe600');
    assert.equal(edgeDots[1].color, '#000000');
    assert.equal(edgeDots[0].args[1], 0);
    assert.equal(edgeDots[1].args[1], canvas.height - 4);
    assert(edgeDots.every(item => item.args[0] > 0 && item.args[0] + 4 < canvas.width));
    assert(text.every(value => !value.includes('战力') && !value.includes('胜率')));
    if (template === 'cyber') {
      assert(text.includes('今日大V内幕数据流出'));
      assert(text.includes('现有实力'));
      assert(text.includes('今日表现'));
      assert(text.includes('👑'));
      assert(fonts.includes('36px "Segoe UI Emoji","Apple Color Emoji",sans-serif'));
      assert(text.every(value => !value.includes('18位博主战绩') && !value.includes('按照今日波动降序排列')));
      const rowAreaHeight = canvas.height - 210 - 47 - 54;
      const topHeight = 58;
      const lowerHeight = (rowAreaHeight - topHeight * 3) / (data.rows.length - 3);
      const topRowFills = calls.fills.filter(
        item => item.args.length === 4
          && item.args[0] === 26
          && item.args[2] === 1028
          && item.args[3] === topHeight,
      );
      const lowerRowFills = calls.fills.filter(
        item => item.args.length === 4
          && item.args[0] === 26
          && item.args[2] === 1028
          && Math.abs(item.args[3] - lowerHeight) < 1e-8,
      );
      assert.equal(topRowFills.length, 3);
      assert.equal(lowerRowFills.length, data.rows.length - 3);
      const lastRowBottom = lowerRowFills[lowerRowFills.length - 1].args[1] + lowerHeight;
      assert(Math.abs(lastRowBottom - (canvas.height - 54)) < 1e-8);
      const avatarSizes = calls.images.map(args => args[8]);
      assert(avatarSizes.slice(0, 3).every(size => size === 50));
      assert(avatarSizes.slice(3).every(size => size > 50));
    }
    if (template === 'tabloid') {
      assert(text.includes('今天，谁亏得最惨？'));
      assert(text.includes('01'));
      assert(text.includes('02'));
      assert(text.includes('03'));
      const firstAvatar = calls.events.findIndex(item => item.type === 'image');
      const firstLabel = calls.events.findIndex(
        item => item.type === 'text' && item.value === '今日最惨',
      );
      assert(firstAvatar >= 0 && firstLabel > firstAvatar);
      assert(calls.fills.some(item => (
        item.color === '#ffe238'
        && item.args[0] === 49
        && item.args[1] === 230
        && item.args[2] === 1000
        && item.args[3] === 72
      )));
      assert(loaded.some(src => src.includes('/emotion-avatars-cry-v2/')));
      assert(loaded.every(src => !src.includes('/emotion-avatars/')));
      assert.match(context.sentimentCryingAvatarUrl({ name: 'G界本尊' }), /gjie-benzon-cry\.png/);
      assert.match(context.sentimentCryingAvatarUrl({ name: '小热芭' }), /xiaoreba-cry\.png/);
      assert.match(context.sentimentCryingAvatarUrl({ name: '牛弟' }), /niudi-cry\.png/);
    }
    if (template === 'game') {
      assert(text.includes('其余博主表现'));
      assert(text.some(value => value.includes('现有实力')));
      assert(text.some(value => value.includes('今日表现')));
      assert(!text.includes('今日波动'));
      assert(fonts.some(value => value.includes('800 17px')));
      assert(fonts.some(value => value.includes('800 16px')));
      assert(fonts.some(value => value.includes('900 26px')));
      assert(fonts.some(value => value.includes('700 20px')));
      assert(fonts.some(value => value.includes('800 20px')));
      assert(text.every(value => !value.includes('榜单仅按照今日波动排序')));
      const grid = context.sentimentGameGridMetrics(8, canvas.height);
      const restAvatars = calls.images.slice(3);
      assert.equal(restAvatars.length, data.rows.length - 3);
      assert(restAvatars.every(args => args[8] === grid.cardHeight));
    }
  }
});

test('all 18 crying avatar files exist for tabloid rendering', () => {
  const directory = path.join(__dirname, '../public/admin/assets/emotion-avatars-cry-v2');
  const files = fs.readdirSync(directory).filter(name => name.endsWith('-cry.png')).sort();
  assert.equal(files.length, 18);
  for (const required of ['dacengzi-cry.png', 'gjie-benzon-cry.png', 'niudi-cry.png', 'xiaoreba-cry.png']) {
    assert(files.includes(required), `missing ${required}`);
  }
});

test('installer health checks all sentiment template assets and markers', async () => {
  const files = {
    '/admin/sentiment-summary-layout.js': fs.readFileSync(
      path.join(__dirname, '../public/admin/sentiment-summary-layout.js'),
      'utf8',
    ),
    '/admin/sentiment-summary-templates.js': fs.readFileSync(
      path.join(__dirname, '../public/admin/sentiment-summary-templates.js'),
      'utf8',
    ),
    '/admin/sentiment-summary.js': fs.readFileSync(
      path.join(__dirname, '../public/admin/sentiment-summary.js'),
      'utf8',
    ),
  };
  const requested = [];
  const fetchImpl = async url => {
    const pathname = new URL(String(url)).pathname;
    requested.push(pathname);
    const response = (status, text = '') => ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
    });
    if (pathname === '/api/settings') {
      return response(200, '{}');
    }
    if (pathname === '/api/admin/ladder/sentiment/config') {
      return response(401, '{}');
    }
    if (files[pathname]) {
      return response(200, files[pathname]);
    }
    return response(404);
  };
  await waitForHealth({
    bases: ['http://sentiment-install.test'],
    fetchImpl,
  });
  assert(requested.includes('/admin/sentiment-summary-layout.js'));
  assert(requested.includes('/admin/sentiment-summary-templates.js'));
  assert(requested.includes('/admin/sentiment-summary.js'));
});
