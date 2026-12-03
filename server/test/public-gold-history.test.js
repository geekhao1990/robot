const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');

function setup() {
  const records = [];
  const shareCalls = [];
  for (let day = 1; records.length < 23; day += 1) {
    const date = new Date(Date.UTC(2026, 8, day));
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    records.push({
      date: date.toISOString().slice(0, 10),
      finger: 'gold',
      position: 50,
      trend: 'up',
      yang: 50,
    });
  }
  const now = Date.now();
  const data = {
    users: [
      { id: 'u1', goldExpire: now + 86400000 },
      { id: 'u2', goldExpire: 0 },
      { id: 'u3', goldExpire: 0, serviceExpire: now + 86400000 },
      { id: 'u4', goldExpire: 0, courseAccessPermanent: true },
    ],
    goldFingerRecords: records,
    goldFingerBanners: [],
    settings: { rewardedAdEnabled: true, goldFingerEntryEnabled: true, featuredNoteId: 'g1' },
    userState: {},
    darkFundOrders: [{ id: 'DF001', userId: 'u1', noteId: 'dark_DF001' }],
    notes: [
      { id: 'g1', type: 'gold', visible: true, title: '金手指说明', content: '金手指内容', tags: [], author: { name: '作者' }, time: 2 },
      { id: 'n1', type: 'course', visible: true, free: false, title: '普通课程', content: '公开内容', tags: [], author: { name: '作者' }, time: 1 },
      { id: 'dark_DF001', type: 'material', visible: true, title: '私有暗盘', content: '暗盘内容', tags: ['暗盘资金'], authorId: 'dark-author', author: { name: '暗盘' }, time: 3 },
    ],
  };
  const { goldAccess } = require('../src/util');
  const mod = { exports: {} };
  const dependencyMap = {
    '../course-policy': require('../src/course-policy'),
    '../db': { get: () => data, save: () => {} },
    '../auth': { userIdFor: (token) => /^Bearer u[1234]$/.test(token || '') ? token.slice(7) : '' },
    '../util': {
      goldAccess,
      reviewModeEnabled: (d) => d.settings.reviewModeEnabled === true,
      webClient: (ctx) => String(ctx && ctx.headers && ctx.headers['x-client-surface'] || '').toLowerCase() === 'web',
      reviewModeApplies: (ctx, d) => d.settings.reviewModeEnabled === true
        && String(ctx && ctx.headers && ctx.headers['x-client-surface'] || '').toLowerCase() !== 'web',
      pubUser: (x) => x,
      pubNote: (x) => x,
      pubSettings: require('../src/util').pubSettings,
    },
    '../content-types': { typeLabel: () => '' },
    '../resource-links': { resourceList: (note) => note.id === 'n1' ? [{ provider: 'baidu', url: 'https://example.com' }] : [] },
    '../note-access': require('../src/note-access'),
    '../gold-finger-sync': {
      refreshPolicy: () => ({
        slotKey: '2026-09-01@10:00',
        nextRefreshAt: Date.UTC(2026, 8, 1, 3, 32),
        scheduleVersion: '10:00,11:30,13:30,14:30,15:30',
      }),
    },
    '../gold-share': {
      poster: async () => {
        shareCalls.push({ type: 'poster' });
        return {
          record: { date: records[records.length - 1].date },
          url: 'https://app.nankaitechschool.com/uploads/gold-share-test.png',
          generatedAt: 123,
        };
      },
      send: async (options) => {
        shareCalls.push({ type: 'send', options });
        return {
          record: { date: records[records.length - 1].date },
          state: 'sent',
          error: '',
          updatedAt: 456,
          channels: { dingTalk: { state: 'sent' }, feishu: { state: 'sent' } },
          posterUrl: 'https://app.nankaitechschool.com/uploads/gold-share-test.png',
          generatedAt: 456,
        };
      },
      deliveryStatus: () => ({ state: 'pending', error: '', updatedAt: 0, channels: {} }),
      robotConfiguration: (source) => ({
        dingTalk: Boolean(source.settings.replayRobotToken),
        feishu: Boolean(source.settings.replayFeishuToken),
      }),
    },
    '../analytics': { record: () => {} },
    '../gold-market': { snapshot: () => ({ turnover: { data: { checked: true } } }) },
    '../live-table-sync': require('../src/live-table-sync'),
    '../live-course': require('../src/live-course'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/public.js'), 'utf8'), {
    module: mod,
    require: (id) => dependencyMap[id] || require(id),
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const callMethod = (method, pathname, body = {}, query = {}, token = 'Bearer u1', extraHeaders = {}) => {
    const route = router.match(method, pathname);
    return Promise.resolve().then(() => route.handler({
      body,
      query,
      params: route.params,
      headers: { authorization: token, ...extraHeaders },
    }));
  };
  const call = (pathname, query = {}, token = 'Bearer u1', extraHeaders = {}) =>
    callMethod('GET', pathname, {}, query, token, extraHeaders);
  return { records, data, call, callMethod, shareCalls };
}

test('independent market endpoint keeps membership access and does not require a gold note', async () => {
  const { data, call } = setup();
  data.notes = [];
  assert.equal((await call('/api/gold-finger/market')).turnover.data.checked, true);
  await assert.rejects(call('/api/gold-finger/market', {}, ''), { status: 401 });
  assert.equal((await call('/api/gold-finger/market', {}, 'Bearer u2')).turnover.data.checked, true);
  data.settings.reviewModeEnabled = true;
  await assert.rejects(call('/api/gold-finger/market'), { status: 403 });
});

test('gold finger history returns fixed pages of 10 records', async () => {
  const { records, call } = setup();
  const first = await call('/api/gold-finger/history', { page: '1', size: '99' });
  assert.equal(first.records.length, 10);
  assert.equal(first.pageSize, 10);
  assert.equal(first.total, 23);
  assert.equal(first.totalPages, 3);
  assert.equal(first.hasPrev, false);
  assert.equal(first.hasNext, true);
  assert.equal(first.records[0].date, records[22].date);

  const last = await call('/api/gold-finger/history', { page: '3' });
  assert.equal(last.records.length, 3);
  assert.equal(last.hasPrev, true);
  assert.equal(last.hasNext, false);
  await assert.rejects(call('/api/gold-finger/history', { page: '1' }, ''), { status: 401 });
  assert.equal((await call('/api/gold-finger/history', { page: '1' }, 'Bearer u2')).records.length, 10);
});

test('gold finger share image remains readable for members while robot resend is admin-only', async () => {
  const { data, call, callMethod, shareCalls } = setup();
  data.settings.replayRobotToken = 'ding-token';
  data.settings.replayFeishuToken = 'feishu-token';
  const share = await call('/api/gold-finger/share');
  assert.equal(share.imageUrl, 'https://app.nankaitechschool.com/uploads/gold-share-test.png');
  assert.equal(share.automaticSendTime, '15:00');
  assert.deepEqual(share.robots, { dingTalk: true, feishu: true });
  assert.deepEqual(shareCalls, [{ type: 'poster' }]);

  await assert.rejects(call('/api/gold-finger/share', {}, ''), { status: 401 });
  data.settings.reviewModeEnabled = true;
  await assert.rejects(call('/api/gold-finger/share'), { status: 403 });
});

test('金手指预览、最新数据和历史对所有登录用户开放，仍要求登录', async () => {
  const { call, data } = setup();
  data.goldFingerRecords.push({ date: '2999-11-04', yang: 88, finger: 'gold' });
  for (const token of ['Bearer u1']) {
    const result = await call('/api/gold-finger/preview', {}, token);
    assert.equal(result.record.date, '2026-10-01');
    assert.equal(result.record.yang + result.record.yin, 100);
    assert.deepEqual(Object.keys(result).sort(), ['isToday', 'record']);
    assert.deepEqual(Object.keys(result.record).sort(), ['date', 'finger', 'position', 'trend', 'yang', 'yin']);
    assert.equal(result.isToday, false);
  }
  await assert.rejects(call('/api/gold-finger/preview', {}, ''), { status: 401 });
  for(const token of ['Bearer u2','Bearer u3','Bearer u4']) assert.ok((await call('/api/gold-finger/preview', {}, token)).record);
  assert.ok((await call('/api/gold-finger/latest', {}, 'Bearer u2')).record);
  assert.ok((await call('/api/gold-finger/history', {}, 'Bearer u2')).records.length);
  assert.equal(data.users[1].goldExpire, 0);
  data.settings.goldFingerEntryEnabled = false;
  assert.ok((await call('/api/gold-finger/preview')).record);
  data.settings.goldFingerEntryEnabled = true;
  data.settings.reviewModeEnabled = true;
  await assert.rejects(call('/api/gold-finger/preview'), { status: 403 });
  data.settings.reviewModeEnabled = false;
  data.goldFingerRecords = [];
  assert.equal((await call('/api/gold-finger/preview')).record, null);
});

test('gold notes and entry stay visible while feature access remains entitlement protected', async () => {
  const { call, data } = setup();
  const anonymousSettings = await call('/api/settings', {}, '');
  assert.equal(anonymousSettings.goldAccess, false);
  assert.equal(anonymousSettings.featuredNoteId, 'g1');
  assert.equal((await call('/api/feed', {}, '')).list.map((note) => note.id).join(','), 'g1,n1');
  assert.equal((await call('/api/search', { kw: '金手指' }, 'Bearer u2')).map((note) => note.id).join(','), 'g1');
  assert.equal((await call('/api/notes/g1', {}, 'Bearer u2')).id, 'g1');

  for (const token of ['Bearer u1']) {
    const settings = await call('/api/settings', {}, token);
    assert.equal(settings.goldAccess, true);
    assert.equal(settings.featuredNoteId, 'g1');
    assert.equal((await call('/api/notes/g1', {}, token)).id, 'g1');
  }
  assert.equal((await call('/api/settings', {}, 'Bearer u3')).goldAccess, true);
  assert.equal((await call('/api/notes/g1', {}, 'Bearer u4')).id, 'g1');
  assert.ok((await call('/api/gold-finger/latest', {}, 'Bearer u2')).record);

  data.settings.goldFingerEntryEnabled = false;
  assert.equal((await call('/api/settings', {}, 'Bearer u2')).featuredNoteId, 'g1');
  assert.equal((await call('/api/feed', {}, 'Bearer u2')).list.some((note) => note.id === 'g1'), true);
  assert.equal((await call('/api/notes/g1', {}, 'Bearer u2')).id, 'g1');
  data.settings.goldFingerEntryEnabled = true;

  data.settings.reviewModeEnabled = true;
  const reviewSettings = await call('/api/settings', {}, 'Bearer u1');
  assert.equal(reviewSettings.reviewModeEnabled, true);
  assert.equal(reviewSettings.goldFingerEntryEnabled, false);
  assert.equal(reviewSettings.featuredNoteId, '');
  const goldNote = data.notes.find(note => note.id === 'g1');
  goldNote.authorId = 'u4';
  for (const visible of [true, false, true]) {
    goldNote.visible = visible;
    const feed = await call('/api/feed', {}, '');
    assert.equal(feed.list.some(note => note.id === 'g1'), visible);
    assert.equal(feed.list.some(note => note.id === 'n1'), true);
    assert.equal(feed.list.some(note => note.id === 'dark_DF001'), false);
    assert.equal((await call('/api/search', { kw: '金手指' }, '')).length, Number(visible));
    assert.equal((await call('/api/users/u4/notes')).length, Number(visible));
    if (visible) assert.equal((await call('/api/notes/g1', {}, '')).id, 'g1');
    else await assert.rejects(call('/api/notes/g1', {}, ''), { status: 404 });
  }
  await assert.rejects(call('/api/notes/dark_DF001', {}, 'Bearer u2'), { status: 404 });
  assert.equal((await call('/api/notes/n1', {}, '')).id, 'n1');
  await assert.rejects(call('/api/gold-finger/latest', {}, 'Bearer u1'), { status: 403 });
  const webHeaders = { 'x-client-surface': 'web' };
  const webSettings = await call('/api/settings', {}, 'Bearer u1', webHeaders);
  assert.equal(webSettings.reviewModeEnabled, true);
  assert.equal(webSettings.goldFingerEntryEnabled, false);
  assert.equal(webSettings.featuredNoteId, '');
  assert.equal((await call('/api/feed', {}, 'Bearer u1', webHeaders)).list.some((note) => note.id === 'g1'), true);
  assert.equal((await call('/api/notes/g1', {}, 'Bearer u1', webHeaders)).id, 'g1');
  assert.equal((await call('/api/gold-finger/latest', {}, 'Bearer u1', webHeaders)).record.finger, 'gold');
  data.settings.reviewModeEnabled = false;

  data.notes.find((note) => note.id === 'g1').visible = false;
  assert.equal((await call('/api/settings', {}, 'Bearer u1')).featuredNoteId, '');
  assert.equal((await call('/api/feed', {}, 'Bearer u1')).list.some((note) => note.id === 'g1'), false);
  await assert.rejects(call('/api/notes/g1', {}, 'Bearer u1'), { status: 404 });
});

test('paid resources require course membership, not gold; free resources still require login', async () => {
  const { call, data } = setup();
  assert.equal((await call('/api/notes/n1/resource', {}, 'Bearer u4')).url, 'https://example.com');
  assert.equal((await call('/api/notes/n1/resource', {}, 'Bearer u3')).url, 'https://example.com');
  for (const token of ['Bearer u1', 'Bearer u2']) {
    await assert.rejects(call('/api/notes/n1/resource', {}, token), { status: 403 });
  }
  await assert.rejects(call('/api/notes/n1/resource', {}, ''), { status: 401 });
  data.users[1].courseExpire=Date.now()+86400000;
  assert.equal((await call('/api/notes/n1/resource', {}, 'Bearer u2')).url, 'https://example.com');
  await assert.rejects(call('/api/notes/n1/resource', {}, 'Bearer u2', {'x-client-surface':'web'}), {status:403});
  data.notes.find((note) => note.id === 'n1').free = true;
  for (const token of ['Bearer u1', 'Bearer u2', 'Bearer u3', 'Bearer u4']) {
    assert.equal((await call('/api/notes/n1/resource', {}, token)).url, 'https://example.com');
  }
});

test('暗盘笔记只在订单本人首页置顶并排在金手指之后', async () => {
  const { call, data } = setup();
  data.notes.push({ id: 'daily_free', type: 'material', category: '暗盘', visible: true, title: '每日免费查询', content: '暗盘说明', tags: [], author: { name: '作者' }, time: 4 });
  assert.deepEqual(Array.from((await call('/api/feed', {}, 'Bearer u1')).list, (note) => note.id), ['g1', 'daily_free', 'dark_DF001', 'n1']);
  assert.deepEqual(Array.from((await call('/api/feed', {}, 'Bearer u2')).list, (note) => note.id), ['g1', 'daily_free', 'n1']);
  assert.deepEqual(Array.from((await call('/api/feed', {}, '')).list, (note) => note.id), ['g1', 'daily_free', 'n1']);
  assert.equal((await call('/api/search', { kw: '暗盘' }, 'Bearer u1')).length, 0);
  assert.equal((await call('/api/notes/dark_DF001', {}, 'Bearer u1')).id, 'dark_DF001');
  await assert.rejects(call('/api/notes/dark_DF001', {}, 'Bearer u2'), { status: 404 });
  await assert.rejects(call('/api/notes/dark_DF001', {}, ''), { status: 404 });
});

test('过审模式直播课列表按课程发布状态展示，与详情保持一致', async () => {
  const { call, data } = setup();
  data.liveTableAnchors = ['老师甲'];
  data.notes.push(
    { id:'lesson-on', type:'live', visible:true, liveDate:'2026-01-01', liveAnchors:['老师甲'] },
    { id:'lesson-off', type:'live', visible:false, liveDate:'2026-01-01', liveAnchors:['老师甲'] },
  );
  const list = () => call('/api/feed', {tab:'live', filter:'老师甲'});
  assert.deepEqual(Array.from((await list()).list, n=>n.id), ['lesson-on']);
  data.settings.reviewModeEnabled = true;
  for (const token of ['', 'Bearer u1']) {
    const feed = await call('/api/feed', {tab:'live', filter:'老师甲'}, token);
    assert.deepEqual(Array.from(feed.list,n=>n.id), ['lesson-on']);
    assert.equal(feed.total,1);
    assert.ok(feed.filters.some(f=>f.key==='老师甲'));
  }
  assert.equal((await call('/api/notes/lesson-on')).id, 'lesson-on');
  await assert.rejects(call('/api/notes/lesson-off'), {status:404});
  data.settings.reviewModeEnabled = false;
  assert.deepEqual(Array.from((await list()).list, n=>n.id), ['lesson-on']);
  assert.ok((await list()).filters.some(f=>f.key === '老师甲'));
});
