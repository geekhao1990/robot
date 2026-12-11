const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sentiment = require('../src/sentiment-summary');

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
  assert.match(admin, /sentiment-summary\.js/);
  assert.match(admin, /TITLES\.sentimentSummary/);
  assert.match(admin, /v === 'sentimentSummary'\) renderSentimentSummary\(\)/);
  assert.match(sentimentScript, /<th>头像<\/th><th>昵称<\/th><th>现有实力<\/th><th>今日表现<\/th><th>今日波动<\/th><th>近期状态<\/th><th>今日精神状态<\/th>/);
  assert.match(sentimentScript, /新增整行/);
  assert.match(sentimentScript, /删除整行/);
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

test('sentiment canvas is 1080x1412, fills row height and avatar cell', async () => {
  const calls = { text: [], images: [] };
  const ctx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    measureText: value => ({ width: Array.from(String(value)).length * 10 }),
    fillRect() {},
    fillText(value, x, y) { calls.text.push({ value: String(value), x, y }); },
    save() {},
    restore() {},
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
  assert.equal(result.width, 1080);
  assert.equal(result.height, 1412);
  const text = calls.text.map(item => item.value);
  for (const header of ['头像', '昵称', '现有实力', '今日表现', '今日波动', '近期状态', '今日精神状态']) {
    assert(text.includes(header), `missing header ${header}`);
  }
  assert(text.some(value => value.includes('2026年12月8日 情绪汇总')));
  assert(text.includes('本内容为公开数据收集整理，纯属娱乐复盘，不构成任何建议！'));
  assert.equal(calls.images.length, 2);
  for (const args of calls.images) {
    assert.equal(args.length, 9);
    assert.equal(args[7], 62);
    assert.equal(args[8], 567);
  }
  assert.equal(canvas.width, 1080);
  assert.equal(canvas.height, 1412);
  const layout = vm.runInNewContext(
    'sentimentLayout(data)',
    { data, sentimentLayout: context.sentimentLayout },
  );
  assert.equal(layout.rowHeight, 567);
  assert.equal(layout.columns.reduce((sum, column) => sum + column.width, 0), 1060);
});
