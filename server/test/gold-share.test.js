const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gold-share-test-'));
process.env.GOLD_SHARE_UPLOAD_DIR = uploadDir;
const {
  generatePoster,
  createService,
} = require('../src/gold-share');

test.after(() => {
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

test('gold share poster shows the approved page preview, metrics, position and mini-program QR', async () => {
  const records = Array.from({ length: 12 }, (_, index) => ({
    date: `2099-11-${String(20 - index).padStart(2, '0')}`,
    yang: 30 + index,
    yin: 70 - index,
    finger: index % 2 ? 'silver' : 'gold',
    trend: index % 2 ? 'down' : 'up',
    position: 38 + index,
    updatedAt: 1000 - index,
  }));
  const record = records[0];
  let renderedHtml = '';
  const screenshot = async ({ html, output, width, height }) => {
    renderedHtml = html;
    assert.equal(width, 1080);
    assert.equal(height, 1250);
    fs.writeFileSync(output, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  };
  const result = await generatePoster({
    data: { goldFingerRecords: records },
    record,
    records,
    screenshot,
    now: 123,
  });
  assert.equal(result.rows.length, 0);
  assert.equal(result.url, `https://app.nankaitechschool.com/uploads/gold-share-${record.date}.png`);
  assert.match(renderedHtml, /金手指阴阳谱/);
  assert.match(renderedHtml, /<span>15:00<\/span>/);
  assert.doesNotMatch(renderedHtml, /<span>9:41<\/span>/);
  assert.match(renderedHtml, /查看实时金手指和暗盘资金/);
  assert.match(renderedHtml, />建议水位</);
  assert.match(renderedHtml, />38%</);
  assert.match(renderedHtml, /data:image\/png;base64,/);
  assert.doesNotMatch(renderedHtml, /点金历史/);
  assert.doesNotMatch(renderedHtml, /倒车接人/);
  assert.doesNotMatch(renderedHtml, /行情反转/);
  assert.doesNotMatch(renderedHtml, /警惕风险/);
  assert.doesNotMatch(renderedHtml, /建议仓位|>仓位</);
  assert.match(renderedHtml, /data:image\/png;base64,/);
  assert.doesNotMatch(renderedHtml, /最近 10 条点金历史/);
  assert.ok(fs.statSync(result.file).size > 0);
});

test('automatic robot delivery is deduplicated while manual resend always posts again', async () => {
  const date = '2026-11-23';
  const data = {
    goldFingerRecords: [{
      date, yang: 68, yin: 32, finger: 'gold', trend: 'up', position: 80, updatedAt: 1,
    }],
    settings: {
      replayRobotToken: 'ding-token',
      replayFeishuToken: 'feishu-token',
    },
    goldShareBotDeliveries: {},
  };
  let saves = 0;
  let posts = 0;
  const feishuMessages = [];
  const store = {
    get: () => data,
    save: async () => { saves += 1; },
  };
  const request = async (url, options = {}) => {
    posts += 1;
    const target = String(url);
    if (target.includes('/bot/v2/hook/') && typeof options.body === 'string') {
      feishuMessages.push(JSON.parse(options.body));
    }
    const result = target.includes('dingtalk') ? { errcode: 0 } : { code: 0 };
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const imageFile = path.join(uploadDir, 'robot-test.png');
  fs.writeFileSync(imageFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const generator = async ({ record, now }) => ({
    record,
    rows: [record],
    file: imageFile,
    url: `https://app.nankaitechschool.com/uploads/gold-share-${record.date}.png`,
    generatedAt: now,
  });
  const service = createService({ store, request, generator, now: () => 123 });
  const first = await service.send({ manual: false });
  assert.equal(first.state, 'sent');
  assert.equal(posts, 2);
  assert.equal(feishuMessages[0].msg_type, 'post');
  assert.equal(feishuMessages[0].content.post.zh_cn.content[0][0].tag, 'a');
  assert.equal(feishuMessages[0].content.post.zh_cn.content[0][0].text, `查看${date}今日金手指`);
  assert.equal(feishuMessages[0].content.post.zh_cn.content[0][0].href, `https://app.nankaitechschool.com/uploads/gold-share-${date}.png`);
  assert.equal(feishuMessages[0].content.post.zh_cn.content.length, 1);
  const automaticRepeat = await service.send({ manual: false });
  assert.equal(automaticRepeat.skipped, true);
  assert.equal(posts, 2);
  const manual = await service.send({ manual: true });
  assert.equal(manual.state, 'sent');
  assert.equal(manual.record.date, date);
  assert.equal(posts, 4);
  const finalDelivery = await service.send({ manual: false, autoKey: `${date}:15:00` });
  assert.equal(finalDelivery.state, 'sent');
  assert.equal(posts, 6);
  const finalRepeat = await service.send({ manual: false, autoKey: `${date}:15:00` });
  assert.equal(finalRepeat.skipped, true);
  assert.equal(posts, 6);
  assert.ok(saves >= 3);
});

test('Feishu webhook sends the date-specific image link', async () => {
  const date = '2026-11-24';
  const data = {
    goldFingerRecords: [{ date, yang: 16, yin: 84, finger: 'silver', trend: 'down', position: 20, updatedAt: 1 }],
    settings: { replayFeishuToken: 'feishu-token' },
    goldShareBotDeliveries: {},
  };
  const imageFile = path.join(uploadDir, 'webhook-only.png');
  fs.writeFileSync(imageFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const generator = async ({ record, now }) => ({
    record,
    rows: [],
    file: imageFile,
    url: `https://app.nankaitechschool.com/uploads/gold-share-${record.date}.png`,
    generatedAt: now,
  });
  let message;
  const service = createService({
    store: { get: () => data, save: async () => {} },
    generator,
    now: () => 123,
    request: async (url, options = {}) => {
      if (String(url).includes('/bot/v2/hook/')) message = JSON.parse(options.body);
      return new Response(JSON.stringify({ code: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const result = await service.send({ manual: true });
  assert.equal(result.state, 'sent');
  assert.equal(message.content.post.zh_cn.content[0][0].tag, 'a');
  assert.equal(message.content.post.zh_cn.content[0][0].text, `查看${date}今日金手指`);
  assert.equal(message.content.post.zh_cn.content[0][0].href, `https://app.nankaitechschool.com/uploads/gold-share-${date}.png`);
  assert.equal(message.content.post.zh_cn.content.length, 1);
});
