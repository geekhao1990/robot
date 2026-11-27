const test = require('node:test');
const assert = require('node:assert/strict');
const liveStartNotice = require('../src/live-start-notice');

const start = Date.parse('2026-11-24T19:00:00+08:00');

function fixture(overrides = {}) {
  const data = {
    settings: {
      replayRobotToken: 'ding-token',
      replayFeishuToken: 'feishu-token',
      ...(overrides.settings || {}),
    },
    notes: [{
      id: 'note-1',
      type: 'live',
      title: '【暗盘策略班】热点题材轮番上涨，情绪回暖能否延续？-2026-11-24 19:00',
      liveDate: '2026-11-24',
      liveStartTime: '2026-11-24 19:00',
      liveAnchors: ['朱胜国'],
      visible: false,
    }],
    liveTableRooms: {
      123: {
        room: '123',
        noteId: 'note-1',
        play: '/livetable/play?room=123',
        startTime: '2026-11-24 19:00',
        anchors: ['朱胜国'],
      },
    },
  };
  const store = {
    data,
    get: () => data,
    save: async () => {},
  };
  return { data, store };
}

function robotResponse(url) {
  return String(url).includes('open.feishu.cn')
    ? { ok: true, json: async () => ({ code: 0, msg: 'success' }) }
    : { ok: true, json: async () => ({ errcode: 0 }) };
}

test('sends the live address to DingTalk and Feishu ten minutes before class once', async () => {
  const { data, store } = fixture();
  const requests = [];
  const service = liveStartNotice.createService({
    store,
    sourceBaseUrl: 'https://live.example.com/api/livetable/data',
    request: async (url, options) => {
      requests.push({ url: String(url), payload: JSON.parse(options.body) });
      return robotResponse(url);
    },
  });
  await service.tick(start - liveStartNotice.LEAD_TIME_MS);
  assert.equal(requests.length, 2);
  const expected = [
    '【暗盘策略班】热点题材轮番上涨，情绪回暖能否延续？-2026-11-24 19:00',
    '老师：朱胜国',
    '直播地址：https://live.example.com/livetable/play?room=123',
    '错过直播会发送网盘地址，请耐心等待',
  ].join('\n');
  assert.ok(requests.some(item =>
    item.url === 'https://oapi.dingtalk.com/robot/send?access_token=ding-token' &&
    item.payload.msgtype === 'text' && item.payload.text.content === expected));
  assert.ok(requests.some(item =>
    item.url === 'https://open.feishu.cn/open-apis/bot/v2/hook/feishu-token' &&
    item.payload.msg_type === 'text' && item.payload.content.text === expected));
  assert.equal(data.liveStartNoticeDeliveries['note-1:2026-11-24 19:00'].channels.dingTalk.state, 'sent');
  assert.equal(data.liveStartNoticeDeliveries['note-1:2026-11-24 19:00'].channels.feishu.state, 'sent');

  await service.tick(start - 60 * 1000);
  assert.equal(requests.length, 2);
});

test('does not send outside the pre-live window, after class starts, or during review mode', async () => {
  const { data, store } = fixture();
  let requests = 0;
  const service = liveStartNotice.createService({
    store,
    sourceBaseUrl: 'https://live.example.com',
    request: async url => {
      requests++;
      return robotResponse(url);
    },
  });
  await service.tick(start - liveStartNotice.LEAD_TIME_MS - 1);
  await service.tick(start);
  data.settings.reviewModeEnabled = true;
  await service.tick(start - 60 * 1000);
  assert.equal(requests, 0);
});

test('does not send when the timetable has no canonical live address', async () => {
  const { data, store } = fixture();
  data.liveTableRooms[123].play = '';
  let requests = 0;
  const service = liveStartNotice.createService({
    store,
    sourceBaseUrl: 'https://live.example.com',
    request: async () => {
      requests++;
      throw new Error('must not send');
    },
  });
  await service.tick(start - 60 * 1000);
  assert.equal(requests, 0);
  assert.equal(data.liveStartNoticeDeliveries, undefined);
});
