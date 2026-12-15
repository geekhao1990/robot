const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');
process.env.APP_ENCRYPTION_KEY ||= 'admin-users-test-encryption-key';
const { decryptSecret, isEncryptedSecret } = require('../src/secret-store');

function setup() {
  const data = {
    users: [{ id: 'u1', name: '测试用户', goldExpire: 0 }],
    admins: [], notes: [], categories: [], userState: {}, withdrawals: [],
    pointAnomalies: [], paymentOrders: [], darkFundOrders: [], giftCards: [], adminOperationLogs: [],
  };
  const shareCalls = [];
  const sessionCalls = [];
  const db = { get: () => data, save: () => {} };
  const mod = { exports: {} };
  const dependencyMap = {
    '../dark-fund-midday-ranking': require('../src/dark-fund-midday-ranking'),
    '../live-table-sync': { ...require('../src/live-table-sync'), getStatus: () => ({enabled:false,configured:false}) },
    '../live-replay': {
      ...require('../src/live-replay').createWorker({ store: db, adapters: { environment: async () => ({ ok: false, checks: [{ name: '夸克授权', ok: false, message: '未授权' }] }) } }),
      // Keep this route test independent of the singleton sync service/database.
      list: () => ({ enabled: false, running: false, items: [] }),
      setTaskPaused: async (noteId, paused) => {
        const room = Object.values(data.liveTableRooms || {}).find(item => item.noteId === noteId);
        const job = room && data.liveReplayJobs?.[room.room];
        if (!job) throw new Error('该课程尚未入队');
        job.paused = paused === true;
        job.state = 'queued';
        return { paused: job.paused, state: 'queued' };
      },
    },
    '../live-course': require('../src/live-course'),
    '../course-policy': require('../src/course-policy'),
    '../db': db,
    '../auth': { isAdmin: (token) => token === 'admin', issueAdmin: () => 'admin' },
    '../util': require('../src/util'),
    '../content-types': require('../src/content-types'),
    '../membership': require('../src/membership'),
    '../resource-links': require('../src/resource-links'),
    '../dark-fund-orders': require('../src/dark-fund-orders'),
    '../gold-finger-sync': {
      getStatus: () => ({ enabled: false, configured: false, running: false, schedule: [], state: null }),
      manualSync: async () => ({}),
      validateSourceCredentials: async (settings) => {
        if (settings.username === 'bad') throw new Error('账号或密码错误');
        return true;
      },
      sourceSessionStatus: () => ({ configured: true, loggedIn: true, sessions: 1 }),
      loginSourceSessions: async () => {
        sessionCalls.push(['gold-live', true]);
        return { configured: true, loggedIn: true, sessions: 1 };
      },
      logoutSourceSessions: async () => {
        sessionCalls.push(['gold-live', false]);
        return { sessions: 1, remote: 1 };
      },
    },
    '../gold-share': {
      latestRecord: source => source.goldFingerRecords?.[0] || null,
      poster: async () => {
        shareCalls.push({ type: 'poster' });
        return {
          record: { date: data.goldFingerRecords?.[0]?.date || '2026-11-23' },
          url: 'https://app.nankaitechschool.com/uploads/gold-share-test.png',
          generatedAt: 123,
        };
      },
      send: async (options) => {
        shareCalls.push({ type: 'send', options });
        return {
          record: { date: data.goldFingerRecords?.[0]?.date || '2026-11-23' },
          state: 'sent',
          error: '',
          updatedAt: 456,
          channels: { dingTalk: { state: 'sent' }, feishu: { state: 'sent' } },
          posterUrl: 'https://app.nankaitechschool.com/uploads/gold-share-test.png',
          generatedAt: 456,
        };
      },
      deliveryStatus: () => ({ state: 'sent', error: '', updatedAt: 456, channels: { dingTalk: { state: 'sent' }, feishu: { state: 'sent' } } }),
      robotConfiguration: () => ({ dingTalk: true, feishu: true }),
    },
    '../notifications': require('../src/notifications'),
    '../dark-fund-close': {
      ...require('../src/dark-fund-close'),
      closeSessionStatus: () => ({ configured: true, loggedIn: true, sessions: 1 }),
      loginCloseSession: async () => {
        sessionCalls.push(['fundflow', true]);
        return { configured: true, loggedIn: true, sessions: 1 };
      },
      logoutCloseSession: async () => {
        sessionCalls.push(['fundflow', false]);
        return { sessions: 1, remote: 1, loggedIn: false };
      },
    },
    '../dark-fund-ranking': require('../src/dark-fund-ranking'),
    '../dark-fund-ranking-sync': { getStatus: () => ({ enabled: data.settings?.darkFundRankingEnabled !== false, running: false, schedule: '15:30', state: null }), manualSync: async () => ({ tradeDate: '2026-09-30' }) },
    '../trading-date': require('../src/trading-date'),
    '../monitoring-stats': require('../src/monitoring-stats'),
    '../user-password': require('../src/user-password'),
    '../payment-orders': require('../src/payment-orders'),
    '../secret-store': require('../src/secret-store'),
    '../feishu-webhooks': require('../src/feishu-webhooks'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/admin.js'), 'utf8'), {
    module: mod,
    require: (id) => dependencyMap[id] || require(id),
    process,
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, token = 'admin') => Promise.resolve().then(() => {
    const match = router.match(method, url);
    return match.handler({ body, headers: { authorization: token }, query: {}, params: match.params });
  });
  return { data, call, shareCalls, sessionCalls };
}

test('admin gold share card can preview and resend even after a successful delivery', async () => {
  const { data, call, shareCalls } = setup();
  data.goldFingerRecords = [{ date: '2026-11-23', yang: 68, finger: 'gold', trend: 'up', position: 80 }];
  data.goldShareBotDeliveries = {
    '2026-11-23': {
      posterUrl: 'https://app.nankaitechschool.com/uploads/gold-share-test.png',
      generatedAt: 123,
    },
  };
  await assert.rejects(call('GET', '/api/admin/gold-finger/share', {}, ''), /未登录/);
  const share = await call('GET', '/api/admin/gold-finger/share');
  assert.equal(share.imageUrl, 'https://app.nankaitechschool.com/uploads/gold-share-test.png');
  assert.equal(share.delivery.state, 'sent');
  const resent = await call('POST', '/api/admin/gold-finger/share/resend');
  assert.equal(resent.delivery.state, 'sent');
  assert.equal(shareCalls.length, 1);
  assert.equal(shareCalls[0].type, 'send');
  assert.equal(shareCalls[0].options.manual, true);
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  assert.match(html, /resendGoldShareFromAdmin/);
  assert.match(html, /补发到机器人/);
});

test('replay management endpoints require admin and cannot enable an unconfigured uploader', async () => {
  const { data, call } = setup();
  for (const [method, url] of [['GET','/api/admin/live-replay/status'], ['POST','/api/admin/live-replay/check'], ['POST','/api/admin/live-replay/config'], ['POST','/api/admin/live-replay/n1/pause'], ['POST','/api/admin/live-replay/n1/retry']]) {
    await assert.rejects(call(method, url, {}, ''), /未登录/);
  }
  assert.equal((await call('GET', '/api/admin/live-replay/status')).enabled, false);
  assert.equal((await call('POST', '/api/admin/live-replay/check')).ok, false);
  await assert.rejects(call('POST', '/api/admin/live-replay/config', { enabled: true }), /未授权/);
  await assert.rejects(call('POST', '/api/admin/live-replay/config', { enabled: 'true' }), /请选择/);
  data.notes = [{ id: 'n1', type: 'live', title: '测试课程', liveStartTime: '2026-11-24 09:00' }];
  data.liveTableRooms = { 123: { room: '123', noteId: 'n1', status: 3, hasReplay: true, future: false, play: '/livetable/play?room=123' } };
  data.liveReplayJobs = { 123: { room: '123', noteId: 'n1', state: 'queued', attempts: 0 } };
  assert.equal((await call('POST', '/api/admin/live-replay/n1/pause', { paused: true })).paused, true);
  assert.equal(data.liveReplayJobs['123'].paused, true);
  await assert.rejects(call('POST', '/api/admin/live-replay/n1/pause', { paused: 'true' }), /请选择停止或恢复此课程/);
});
test('deleting a live note removes its queued replay job but keeps the room tombstone', async () => {
  const { data, call } = setup();
  data.notes = [{ id: 'live-note', type: 'live', title: '测试课程' }];
  data.liveTableRooms = { 123: { room: '123', noteId: 'live-note', play: '/livetable/play?room=123' } };
  data.liveReplayJobs = { 123: { room: '123', noteId: 'live-note', state: 'queued' } };
  data.liveReplaySources = { 'live-note': { room: '123', noteId: 'live-note' } };
  await call('DELETE', '/api/admin/notes/live-note');
  assert.equal(data.notes.length, 0);
  assert.equal(data.liveReplayJobs['123'], undefined);
  assert.equal(data.liveReplaySources['live-note'], undefined);
  assert.ok(data.liveTableRooms['123']);
});

test('ordinary monthly admin grant renew cancel preserves quotas and other entitlements', async () => {
  const { data, call } = setup();
  const url = '/api/admin/users/u1/dark-funds/monthly';
  Object.assign(data.users[0], { darkFundManualRemaining: 8, goldExpire: 123, serviceExpire: 456 });
  await assert.rejects(call('PUT', url, { action: 'open' }, ''), { status: 401 });
  await assert.rejects(call('PUT', url, { action: 'invalid' }), { status: 400 });
  const before = Date.now();
  await call('PUT', url, { action: 'open' });
  const expires = data.users[0].darkFundCloseExpire;
  assert(expires >= before + 30 * 86400000 && expires <= Date.now() + 30 * 86400000);
  assert.equal(data.users[0].darkFundEnabled, true);
  await assert.rejects(call('PUT', url, { action: 'open' }), { status: 409 });
  await call('PUT', url, { action: 'renew' });
  assert.equal(data.users[0].darkFundCloseExpire, expires + 30 * 86400000);
  await call('PUT', url, { action: 'cancel' });
  assert.equal(data.users[0].darkFundCloseExpire, 0);
  assert.equal(data.users[0].darkFundManualRemaining, 8);
  assert.equal(data.users[0].goldExpire, 123);
  assert.equal(data.users[0].serviceExpire, 456);
  assert.equal(data.users[0].decisionPioneerEnabled, undefined);
});

test('admin can upgrade and cancel an internal purchase agent without changing other roles', async () => {
  const { data, call } = setup();
  const url = '/api/admin/users/u1/agent';
  await assert.rejects(call('PUT', url, { action: 'open' }, ''), { status: 401 });
  await assert.rejects(call('PUT', url, { action: 'invalid' }), { status: 400 });
  data.users[0].official = true;
  const opened = await call('PUT', url, { action: 'open' });
  assert.equal(opened.isAgent, true);
  assert.equal(data.users[0].official, true);
  assert(Number(data.users[0].agentSince) > 0);
  const cancelled = await call('PUT', url, { action: 'cancel' });
  assert.equal(cancelled.isAgent, false);
  assert.equal(data.users[0].official, true);
  assert(Number(data.users[0].agentDisabledAt) > 0);
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  assert.match(html, /升级为代理/);
  assert.match(html, /\/agent/);
});

test('generic user edits cannot bypass the dedicated agent role endpoint', async () => {
  const { data, call } = setup();
  const before = { isAgent: false, agentSince: 0, agentDisabledAt: 0 };
  Object.assign(data.users[0], before);
  await call('PUT', '/api/admin/users/u1', {
    remark: '普通备注',
    isAgent: true,
    agentSince: Date.now(),
    agentDisabledAt: Date.now(),
  });
  assert.equal(data.users[0].remark, '普通备注');
  assert.deepEqual({
    isAgent: data.users[0].isAgent,
    agentSince: data.users[0].agentSince,
    agentDisabledAt: data.users[0].agentDisabledAt,
  }, before);
});

test('only admin can unlock an active monthly plan for today without changing other entitlements', async () => {
  const { data, call } = setup();
  const url = '/api/admin/users/u1/dark-funds/monthly';
  await assert.rejects(call('PUT', url, { action: 'unlock' }, ''), { status: 401 });
  await assert.rejects(call('PUT', url, { action: 'unlock' }), { status: 409 });
  await call('PUT', url, { action: 'open' });
  const expiry = data.users[0].darkFundCloseExpire;
  await call('PUT', url, { action: 'unlock' });
  assert.equal(data.users[0].darkFundCloseUnlockedDate, require('../src/membership').closeDarkFundDay());
  assert.equal(data.users[0].darkFundCloseExpire, expiry);
  assert.equal(data.users[0].goldExpire, 0);
});

test('admin course month/year extends matching gold expiry, validates auth and closes course only', async () => {
  const {data,call}=setup(),url='/api/admin/users/u1/course',day=86400000;
  await assert.rejects(call('PUT',url,{action:'open',days:30},''),{status:401});
  await assert.rejects(call('PUT',url,{action:'open',days:360}),{status:400});
  await assert.rejects(call('PUT',url,{action:'invalid'}),{status:400});
  const before=Date.now();await call('PUT',url,{action:'open',days:30});
  const expires=data.users[0].courseExpire;
  assert.ok(expires>=before+30*day && expires<=Date.now()+30*day);
  assert.equal(data.users[0].goldExpire,0);
  await call('PUT',url,{action:'open',days:365});
  assert.equal(data.users[0].courseExpire,expires+365*day);
  assert.equal(data.users[0].goldExpire,0);
  const gold=data.users[0].goldExpire;
  await call('PUT',url,{action:'cancel'});
  assert.equal(data.users[0].courseExpire,0);assert.equal(data.users[0].courseAccessPermanent,false);
  assert.equal(data.users[0].goldExpire,gold);
  await call('PUT',url,{action:'open',days:30});assert.equal(data.users[0].goldExpire,gold);
});

test('admin can fill a live course with normal cloud resources and later sync preserves them', async () => {
  const { data, call } = setup();
  data.users[0].official = true;
  data.users[0].name = 'THS复盘课';
  data.categories.push('直播课');
  const note = await call('POST', '/api/admin/notes', {
    authorId: 'u1', type: 'live', category: '直播课', title: '测试课程', liveStartTime: '2026-11-04 09:00',
    quarkUrl: 'https://pan.quark.cn/s/test', content: '', tags: ['复盘', '人工智能', '复盘'],
  });
  assert.equal(note.quarkUrl, 'https://pan.quark.cn/s/test');
  assert.deepEqual(Array.from(note.tags), ['复盘', '人工智能']);
  const updated = await call('PUT', `/api/admin/notes/${note.id}`, { quarkUrl: 'https://pan.quark.cn/s/new', tags: ['#AI', ' 复盘 ', 'AI', ''] });
  assert.equal(updated.quarkUrl, 'https://pan.quark.cn/s/new');
  assert.deepEqual(Array.from(updated.tags), ['AI', '复盘']);
  assert.equal(require('../src/util').pubNote(updated).liveTags[0].label, '可回放');
});

test('admin can batch change selected note authors with one save', async () => {
  const { data, call } = setup();
  data.users.push(
    { id: 'vip', name: 'VIP服务包', official: true },
    { id: 'normal', name: '普通用户', official: false },
  );
  data.notes = [
    { id: 'note-a', authorId: 'u1', author: { id: 'u1', name: '测试用户' }, title: 'A' },
    { id: 'note-b', authorId: 'u1', author: { id: 'u1', name: '测试用户' }, title: 'B' },
    { id: 'note-c', authorId: 'u1', author: { id: 'u1', name: '测试用户' }, title: 'C' },
  ];
  const endpoint = '/api/admin/notes/bulk-author';
  await assert.rejects(call('PUT', endpoint, { noteIds: ['note-a'], authorId: 'vip' }, ''), { status: 401 });
  await assert.rejects(call('PUT', endpoint, { noteIds: [], authorId: 'vip' }), { status: 400 });
  await assert.rejects(call('PUT', endpoint, { noteIds: ['note-a'], authorId: 'normal' }), { status: 400 });
  const result = await call('PUT', endpoint, {
    noteIds: ['note-a', 'note-b', 'missing', 'note-a'],
    authorId: 'vip',
  });
  assert.equal(result.updated, 2);
  assert.deepEqual(Array.from(result.missingIds), ['missing']);
  assert.equal(result.author.name, 'VIP服务包');
  assert.equal(data.notes[0].authorId, 'vip');
  assert.equal(data.notes[0].author.name, 'VIP服务包');
  assert.equal(data.notes[1].authorId, 'vip');
  assert.equal(data.notes[2].authorId, 'u1');
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  assert.match(html, /selectAllFilteredNotes/);
  assert.match(html, /changeSelectedNoteAuthors/);
  assert.match(html, /notePageSelectAll/);
});

test('admin gold entitlement enforces open and cancel states', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/gold', { action: 'open' }, ''), { status: 401 });
  const before = Date.now();
  const opened = await call('PUT', '/api/admin/users/u1/gold', { action: 'open' });
  assert(opened.goldExpire >= before + 360 * 24 * 3600 * 1000);
  assert.equal(opened.darkFundManualRemaining, 5);
  await assert.rejects(call('PUT', '/api/admin/users/u1/gold', { action: 'open' }), { status: 409 });
  const cancelled = await call('PUT', '/api/admin/users/u1/gold', { action: 'cancel' });
  assert.equal(cancelled.goldExpire, 0);
  assert.equal(data.users[0].goldExpire, 0);
  await assert.rejects(call('PUT', '/api/admin/users/u1/gold', { action: 'cancel' }), { status: 409 });
});

test('gold accepts date-picker expiry at Beijing end of day and rejects invalid dates', async () => {
  const { data, call } = setup();
  for (const expireDate of ['', '2027-02-30', '2000-01-01', 'invalid']) {
    await assert.rejects(call('PUT', '/api/admin/users/u1/gold', { action: 'open', expireDate }), { status: 400 });
    assert.equal(data.users[0].goldExpire, 0);
  }
  const expireDate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0,10);
  await call('PUT', '/api/admin/users/u1/gold', { action: 'open', expireDate });
  assert.equal(data.users[0].goldExpire, Date.parse(expireDate + 'T23:59:59.999+08:00'));
  await call('PUT', '/api/admin/users/u1/gold', { action: 'set', expireDate });
  assert.equal(data.users[0].darkFundManualRemaining, 5);
});

test('admin can open one month and adjust custom duration without duplicate gifts', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/gold', { action: 'open', days: 0 }), { status: 400 });
  const before = Date.now();
  await call('PUT', '/api/admin/users/u1/gold', { action: 'open', days: 30 });
  assert(data.users[0].goldExpire >= before + 30 * 86400000);
  assert(data.users[0].goldExpire <= Date.now() + 30 * 86400000);
  await call('PUT', '/api/admin/users/u1/gold', { action: 'set', days: 45 });
  assert(data.users[0].goldExpire >= before + 45 * 86400000);
  assert.equal(data.users[0].darkFundManualRemaining, 5);
});

test('admin dark-fund ranking uses direct automatic source without JSON input', async () => {
  const { call } = setup();
  const status = await call('GET', '/api/admin/dark-fund-ranking');
  assert.equal(status.ranking, null);
  assert.equal(status.sync.schedule, '15:30');
  const generated = await call('POST', '/api/admin/dark-fund-ranking/generate');
  assert.equal(generated.tradeDate, '2026-09-30');
});

test('admin payment order management returns customer and payment details', async () => {
  const { data, call } = setup();
  data.paymentOrders.push({
    id: 'DF1000-order', userId: 'u1', product: 'dark_fund_1000', amount: 24000,
    status: 'SUCCESS', createdAt: 100, paidAt: 200, transactionId: 'wx-order',
  });
  await assert.rejects(call('GET', '/api/admin/payment-orders', {}, ''), { status: 401 });
  const orders = await call('GET', '/api/admin/payment-orders');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].orderId, 'DF1000-order');
  assert.equal(orders[0].productName, '暗盘查询次数 · 1000次');
  assert.equal(orders[0].amount, 24000);
  assert.equal(orders[0].paidAt, 200);
  assert.equal(orders[0].statusLabel, '已付款');
  assert.equal(orders[0].user.name, '测试用户');
});

test('admin creates a phone Web account with a temporary password that must be changed', async () => {
  const { data, call } = setup();
  const created = await call('POST', '/api/admin/users', {
    name: 'Web测试用户',
    phone: '13900139000',
    temporaryPassword: 'temporary-pass-123',
  });
  assert.equal(created.phone, '13900139000');
  assert.equal(created.webPasswordSet, true);
  assert.equal(created.mustChangeWebPassword, true);
  assert.equal('webPasswordHash' in created, false);
  assert.equal(data.users.at(-1).mustChangeWebPassword, true);
  await assert.rejects(call('POST', '/api/admin/users', {
    phone: '13900139000', temporaryPassword: 'another-pass-123',
  }), { status: 409 });
});

test('temporary passwords are generated server-side and reset for both phone and legacy users', async () => {
  const { data, call } = setup();
  const { verifyPassword } = require('../src/user-password');
  const created = await call('POST', '/api/admin/users', { phone: '13900139001' });
  assert(created.temporaryPassword.length >= 12);
  assert(verifyPassword(data.users.at(-1), created.temporaryPassword));
  for (const id of ['u1', created.id]) {
    await assert.rejects(call('POST', `/api/admin/users/${id}/temporary-password`, {}, ''), { status: 401 });
    const first = await call('POST', `/api/admin/users/${id}/temporary-password`);
    const second = await call('POST', `/api/admin/users/${id}/temporary-password`);
    const user = data.users.find((item) => item.id === id);
    assert.notEqual(first.temporaryPassword, second.temporaryPassword);
    assert(!verifyPassword(user, first.temporaryPassword));
    assert(verifyPassword(user, second.temporaryPassword));
    assert.equal(user.mustChangeWebPassword, true);
    assert.equal(user.temporaryPassword, undefined);
  }
  const listed = await call('GET', '/api/admin/users');
  assert(listed.every((user) => !user.temporaryPassword && !user.webPasswordHash));
});

test('user list reload retains current pagination and search', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  const source = html.match(/function renderUsers\(\) \{[\s\S]*?\n\}/)[0];
  const context = {
    _userPage: 3, _userKeyword: '用户', drawUsers: () => {},
    loadAdminView: (_view, load, render) => load(async () => [{ id: 'u1' }]).then(render),
  };
  await vm.runInNewContext(source + '\nrenderUsers();', context);
  assert.equal(context._users[0].id, 'u1');
  assert.equal(context._userPage, 3);
  assert.equal(context._userKeyword, '用户');
});

test('admin can set a custom service package expiry date for legacy subscribers', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/service', { action: 'set', expireDate: '2099-12-31' }, ''), { status: 401 });
  const service = await call('PUT', '/api/admin/users/u1/service', { action: 'set', expireDate: '2099-12-31' });
  assert.equal(service.servicePlan, 'service_custom');
  assert.equal(service.serviceExpire, Date.parse('2099-12-31T23:59:59.999+08:00'));
  assert.equal(service.darkFundServiceRemaining, 15);
  assert.equal(service.darkFundEnabled, true);
  assert.equal(data.users[0].servicePlan, 'service_custom');
  await assert.rejects(call('PUT', '/api/admin/users/u1/service', { action: 'set', expireDate: '2099-02-31' }), { status: 400 });
  const cancelled = await call('PUT', '/api/admin/users/u1/service', { action: 'cancel' });
  assert.equal(cancelled.serviceExpire, 0);
  assert.equal(cancelled.servicePlan, '');
  assert.equal(cancelled.darkFundServiceRemaining, 0);
});

test('admin can mark a manually dated service package as an annual plan', async () => {
  const { data, call } = setup();
  const service = await call('PUT', '/api/admin/users/u1/service', {
    action: 'set',
    expireDate: '2099-12-31',
    plan: 'service_year',
  });
  assert.equal(service.servicePlan, 'service_year');
  assert.equal(service.darkFundServiceRemaining, 15);
  assert.equal(data.users[0].servicePlan, 'service_year');
  await assert.rejects(call('PUT', '/api/admin/users/u1/service', {
    action: 'set',
    expireDate: '2099-12-31',
    plan: 'calendar_month',
  }), { status: 400 });
});

test('legacy VIP administration endpoint is removed', async () => {
  const { call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/vip', { plan: 'month' }), /handler/);
});

test('admin can maintain close data source without exposing or clearing its password', async () => {
  const { data, call } = setup();
  data.notes.push({ id: 'gold-entry', type: 'gold' });
  data.settings = { featuredNoteId: 'gold-entry' };
  const payload = {
    rewardedAdEnabled: true,
    reviewModeEnabled: true,
    goldFingerEntryEnabled: false,
    tonghuaHotEnabled: true,
    calendarEnabled: false,
    darkFundRankingEnabled: false,
    featuredNoteId: 'gold-entry',
    hotSearch: [],
    darkFundCloseApiUrl: 'https://fundflow.shiluan.space/',
    darkFundCloseUsername: ' test15 ',
    darkFundClosePassword: 'test-password',
  };
  await assert.rejects(call('PUT', '/api/admin/settings', payload, ''), { status: 401 });
  const saved = await call('PUT', '/api/admin/settings', payload);
  assert.equal(data.settings.darkFundCloseApiUrl, 'https://fundflow.shiluan.space');
  assert.equal(data.settings.darkFundCloseUsername, 'test15');
  assert.equal(isEncryptedSecret(data.settings.darkFundClosePassword), true);
  assert.equal(decryptSecret(data.settings.darkFundClosePassword, 'darkFundClosePassword'), 'test-password');
  assert.equal(Object.hasOwn(data.settings, 'goldFingerEntryEnabled'), false);
  assert.equal(data.settings.tonghuaHotEnabled, true);
  assert.equal(data.settings.calendarEnabled, false);
  assert.equal(data.settings.darkFundRankingEnabled, false);
  assert.equal(data.settings.reviewModeEnabled, true);
  assert.equal(saved.goldFingerEntryEnabled, false);
  assert.equal(saved.tonghuaHotEnabled, true);
  assert.equal(saved.calendarEnabled, false);
  assert.equal(saved.darkFundRankingEnabled, false);
  assert.equal(data.settings.reviewModeEnabled, true);
  assert.equal(saved.reviewModeEnabled, true);
  const futureLocal = '2099-12-31T23:59';
  const freeWindow = await call('PUT', '/api/admin/settings', {
    ...payload, liveCoursesAllFreeEnabled: true, liveCoursesAllFreeUntil: futureLocal,
  });
  assert.equal(freeWindow.liveCoursesAllFreeEnabled, true);
  assert.equal(freeWindow.liveCoursesAllFreeUntilLocal, futureLocal);
  assert.equal(data.settings.liveCoursesAllFreeEnabled, true);
  assert.ok(data.settings.liveCoursesAllFreeUntil > Date.now());
  await assert.rejects(call('PUT', '/api/admin/settings', {
    ...payload, liveCoursesAllFreeEnabled: true, liveCoursesAllFreeUntil: '2020-01-01T00:00',
  }), /未来的结束时间/);
  const restored = await call('PUT', '/api/admin/settings', {
    ...payload, liveCoursesAllFreeEnabled: false, liveCoursesAllFreeUntil: '',
  });
  assert.equal(restored.liveCoursesAllFreeEnabled, false);
  assert.equal(data.settings.liveCoursesAllFreeUntil, 0);
  assert.equal(saved.darkFundClosePasswordConfigured, true);
  assert.equal(Object.prototype.hasOwnProperty.call(saved, 'darkFundClosePassword'), false);

  const kept = await call('PUT', '/api/admin/settings', { ...payload, darkFundClosePassword: '' });
  assert.equal(decryptSecret(data.settings.darkFundClosePassword, 'darkFundClosePassword'), 'test-password');
  assert.equal(kept.darkFundClosePasswordConfigured, true);
  const fetched = await call('GET', '/api/admin/settings');
  assert.equal(fetched.darkFundCloseUsername, 'test15');
  assert.equal(Object.prototype.hasOwnProperty.call(fetched, 'darkFundClosePassword'), false);
});

test('admin can switch gold/live and fundflow source sessions on and off', async () => {
  const { data, call, sessionCalls } = setup();
  const status = await call('GET', '/api/admin/source-sessions/status');
  assert.equal(status.goldLive.loggedIn, true);
  assert.equal(status.fundflow.loggedIn, true);
  await assert.rejects(call('PUT', '/api/admin/source-sessions/gold-live', { loggedIn: false }, ''), { status: 401 });
  const goldLogout = await call('PUT', '/api/admin/source-sessions/gold-live', { loggedIn: false });
  assert.equal(goldLogout.configured, true);
  assert.equal(goldLogout.remote, 1);
  assert.equal(goldLogout.sessionsBefore, 1);
  assert.equal(data.settings.goldLiveSourceSessionEnabled, false);
  assert.deepEqual(await call('PUT', '/api/admin/source-sessions/fundflow', { loggedIn: true }), {
    configured: true, loggedIn: true, sessions: 1,
  });
  assert.equal(data.settings.fundflowSourceSessionEnabled, true);
  assert.deepEqual(sessionCalls, [['gold-live', false], ['fundflow', true]]);
});

test('source accounts are validated before settings are saved', async () => {
  const { data, call } = setup();
  data.notes.push({ id: 'gold-entry', type: 'gold' });
  data.settings = { featuredNoteId: 'gold-entry' };
  const base = {
    rewardedAdEnabled: true,
    reviewModeEnabled: false,
    goldFingerEntryEnabled: true,
    featuredNoteId: 'gold-entry',
    hotSearch: [],
  };
  await assert.rejects(call('PUT', '/api/admin/settings', {
    ...base,
    goldFingerSourceUsername: 'bad',
    goldFingerSourcePassword: 'wrong',
  }), /金手指源站账号校验失败/);
  assert.equal(data.settings.goldFingerSourceUsername, undefined);
  await call('PUT', '/api/admin/settings', {
    ...base,
    goldFingerSourceUsername: 'gold-user',
    goldFingerSourcePassword: 'gold-pass',
    liveCourseSourceUsername: 'live-user',
    liveCourseSourcePassword: 'live-pass',
  });
  assert.equal(data.settings.goldFingerSourceUsername, 'gold-user');
  assert.equal(isEncryptedSecret(data.settings.goldFingerSourcePassword), true);
  assert.equal(decryptSecret(data.settings.goldFingerSourcePassword, 'goldFingerSourcePassword'), 'gold-pass');
  assert.equal(data.settings.liveCourseSourceUsername, 'live-user');
  assert.equal(isEncryptedSecret(data.settings.liveCourseSourcePassword), true);
  assert.equal(decryptSecret(data.settings.liveCourseSourcePassword, 'liveCourseSourcePassword'), 'live-pass');
});

test('admin can save a trimmed user remark with a length limit', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1', { remark: '重点客户' }, ''), { status: 401 });
  const updated = await call('PUT', '/api/admin/users/u1', { remark: '  历史订阅客户  ' });
  assert.equal(updated.remark, '历史订阅客户');
  assert.equal(data.users[0].remark, '历史订阅客户');
  await assert.rejects(call('PUT', '/api/admin/users/u1', { remark: 'a'.repeat(201) }), { status: 400 });
});

test('admin can bind a unique phone number for SaaS SMS login', async () => {
  const { data, call } = setup();
  const updated = await call('PUT', '/api/admin/users/u1', { phone: '138 0013 8000' });
  assert.equal(updated.phone, '13800138000');
  assert.equal(data.users[0].phone, '13800138000');
  await assert.rejects(call('PUT', '/api/admin/users/u1', { phone: '123' }), { status: 400 });
});

test('only admin can inspect dark fund query records', async () => {
  const { data, call } = setup();
  data.darkFundOrders.push({ id: 'DF1', userId: 'u1', status: 'SUCCESS', snapshot: { note: { title: '私有快照' } }, createdAt: 1 });
  await assert.rejects(call('GET', '/api/admin/dark-fund-orders', {}, ''), { status: 401 });
  const rows = await call('GET', '/api/admin/dark-fund-orders');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].snapshot.note.title, '私有快照');
});

test('admin controls dark fund entry and can set exact remaining quota', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/dark-funds', { action: 'open' }, ''), { status: 401 });
  const opened = await call('PUT', '/api/admin/users/u1/dark-funds', { action: 'open' });
  assert.equal(opened.darkFundEnabled, true);
  assert.equal(opened.darkFundRemaining, 10);
  await assert.rejects(call('PUT', '/api/admin/users/u1/dark-funds', { action: 'open' }), { status: 409 });
  const quota = await call('PUT', '/api/admin/users/u1/dark-funds/quota', { remaining: 23 });
  assert.equal(quota.darkFundRemaining, 23);
  assert.equal(data.users[0].darkFundRemaining, 23);
  await assert.rejects(call('PUT', '/api/admin/users/u1/dark-funds/quota', { remaining: -1 }), { status: 400 });
  const closed = await call('PUT', '/api/admin/users/u1/dark-funds', { action: 'cancel' });
  assert.equal(closed.darkFundEnabled, false);
});

test('admin controls decision pioneer independently from close queries', async () => {
  const { data, call } = setup();
  await assert.rejects(call('PUT', '/api/admin/users/u1/decision-pioneer', { action: 'open' }, ''), { status: 401 });
  const opened = await call('PUT', '/api/admin/users/u1/decision-pioneer', { action: 'open' });
  assert.equal(opened.decisionPioneerEnabled, true);
  assert.notEqual(data.users[0].darkFundEnabled, true);
  await assert.rejects(call('PUT', '/api/admin/users/u1/decision-pioneer', { action: 'open' }), { status: 409 });
  const closed = await call('PUT', '/api/admin/users/u1/decision-pioneer', { action: 'cancel' });
  assert.equal(closed.decisionPioneerEnabled, false);
});

test('过审开关批量改变笔记显示状态，仅在模式切换时执行', async () => {
  const { data, call } = setup();
  data.categories.push('金手指', '资料');
  data.notes = [{ id: 'g', type: 'gold', visible: true }, { id: 'old', type: 'material', visible: false }, { id: 'legacy', type: 'material' }];
  const save = enabled => call('PUT', '/api/admin/settings', { reviewModeEnabled: enabled, rewardedAdEnabled: false, featuredNoteId: 'g', hotSearch: [] });
  const visibility = () => data.notes.map(note => note.visible);
  await save(true);
  assert.deepEqual(visibility(), [false, false, false]);
  await call('PUT', '/api/admin/notes/g', { visible: true });
  await save(true);
  assert.deepEqual(visibility(), [true, false, false]);
  await save(false);
  assert.deepEqual(visibility(), [true, true, true]);
  await call('PUT', '/api/admin/notes/g', { visible: false });
  await save(false);
  assert.deepEqual(visibility(), [false, true, true]);
  await save(true);
  assert.deepEqual(visibility(), [false, false, false]);
});

test('点击过审开关直接更新管理列表并保留逐篇设置', async () => {
  const { data, call } = setup();
  data.categories.push('资料');
  data.notes = [{id:'a',type:'material',visible:true}, {id:'b',type:'material',visible:true}];
  data.settings = {reviewModeEnabled:false, calendarEnabled:true};
  const url = '/api/admin/settings/review-mode';
  const toggle = enabled => call('PUT', url, {reviewModeEnabled:enabled});
  const flags = async () => Array.from(await call('GET','/api/admin/notes'), n => n.visible);
  await assert.rejects(call('PUT', url, {reviewModeEnabled:true}, ''), {status:401});
  await assert.rejects(toggle('true'), {status:400});
  assert.equal((await toggle(true)).hidden, 2);
  assert.deepEqual(await flags(), [false, false]);
  await call('PUT','/api/admin/notes/a', {visible:true});
  assert.equal((await toggle(true)).hidden, 1);
  assert.deepEqual(await flags(), [true, false]);
  assert.equal((await toggle(false)).visible, 2);
  assert.deepEqual(await flags(), [true, true]);
  assert.equal(data.settings.calendarEnabled, true);
});

test('功能开关只保存点击的一项，普通表单保存保留最新开关值', async () => {
  const {data, call} = setup();
  data.notes = [{id: 'entry', type: 'gold'}];
  data.settings = {reviewModeEnabled: false, darkFundRankingEnabled: true};
  const url = '/api/admin/settings/feature-switch';
  const toggle = (key, enabled) => call('PUT', url, {key, enabled});
  await assert.rejects(call('PUT', url, {key:'calendarEnabled', enabled:true}, ''), {status:401});
  await assert.rejects(toggle('reviewModeEnabled', true), {status:400});
  await assert.rejects(toggle('goldFingerEntryEnabled', false), {status:400});
  await assert.rejects(toggle('calendarEnabled', 'false'), {status:400});
  for (const enabled of [true, false]) {
    for (const key of ['tonghuaHotEnabled', 'calendarEnabled']) {
      assert.equal((await toggle(key, enabled)).enabled, enabled);
      assert.equal((await call('GET','/api/admin/settings'))[key], enabled);
      assert.equal(require('../src/util').pubSettings(data)[key], enabled);
    }
  }
  const form = call('PUT', '/api/admin/settings', {featuredNoteId:'entry', rewardedAdEnabled:false, hotSearch:[], goldFingerSourceUsername:'new-source'});
  await toggle('calendarEnabled', true);
  await form;
  assert.equal(data.settings.calendarEnabled, true);
  assert.equal(data.settings.tonghuaHotEnabled, false);
  assert.equal(data.settings.darkFundRankingEnabled, true);
});

test('admin can change the platform daily free teacher', async () => {
  const { data, call } = setup();
  const date = require('../src/trading-date').latestTradingDate();
  data.notes = [
    {id:'free-a',type:'live',title:'A',visible:true,liveDate:date,liveStartTime:date+' 19:00',liveAnchors:['朱胜国']},
    {id:'free-b',type:'live',title:'B',visible:true,liveDate:date,liveStartTime:date+' 20:00',liveAnchors:['杨光松']},
  ];
  data.courseFreeRotation = {date,teacher:'朱胜国'};
  data.courseFreeRotationHistory = {[date]:'朱胜国'};
  const result = await call('PUT','/api/admin/course-free-teacher',{teacher:'杨光松'});
  assert.equal(result.teacher,'杨光松');
  assert.equal(data.courseFreeRotation.teacher,'杨光松');
  assert.equal(data.courseFreeRotationHistory[date],'杨光松');
  await assert.rejects(call('PUT','/api/admin/course-free-teacher',{teacher:'今天无课'}),/没有可选择/);
});

test('功能设置分别保存和保留钉钉、飞书地址，公开及后台设置均不回显凭据', async () => {
  const {data,call} = setup();
  const form = {rewardedAdEnabled:false, featuredNoteId:'', hotSearch:[]};
  const endpoint = '/api/admin/settings';
  const dingWebhook = 'https://oapi.dingtalk.com/robot/send?access_token=test_ding_credential';
  const feishuWebhook = 'https://open.feishu.cn/open-apis/bot/v2/hook/test-feishu-credential';
  const saved = await call('PUT',endpoint,{
    ...form,replayDingTalkWebhookToken:dingWebhook,replayFeishuWebhookToken:feishuWebhook,
  });
  assert.equal(saved.replayDingTalkConfigured,true);
  assert.equal(saved.replayFeishuConfigured,true);
  assert.equal(data.settings.replayRobotToken,'test_ding_credential');
  assert.deepEqual(Array.from(data.settings.replayFeishuTokens),['test-feishu-credential']);
  await call('PUT',endpoint,{...form,replayDingTalkWebhookToken:'',replayFeishuWebhookToken:''});
  assert.equal(data.settings.replayRobotToken,'test_ding_credential');
  assert.deepEqual(Array.from(data.settings.replayFeishuTokens),['test-feishu-credential']);
  await assert.rejects(call('PUT',endpoint,{...form,replayDingTalkWebhookToken:'https://example.com/robot/send?access_token=invalid'}),{status:400});
  await assert.rejects(call('PUT',endpoint,{...form,replayFeishuWebhookToken:'https://example.com/bot/v2/hook/invalid'}),{status:400});
  assert.equal(data.settings.replayRobotToken,'test_ding_credential');
  assert.deepEqual(Array.from(data.settings.replayFeishuTokens),['test-feishu-credential']);
  for (const value of [saved, await call('GET',endpoint),require('../src/util').pubSettings(data)]) {
    const json=JSON.stringify(value);
    assert.doesNotMatch(json,/test_ding_credential/);
    assert.doesNotMatch(json,/test-feishu-credential/);
  }
  await assert.rejects(call('POST','/api/admin/live-replay/n1/send-robot',{},''),{status:401});
});

test('管理员回填夸克才进入推送队列，原链接再次保存不会重发', async () => {
  const {data,call} = setup();
  data.categories = ['直播课','资料'];
  data.notes=[{id:'live',type:'live',category:'直播课',title:'示例'},{id:'material',type:'material',category:'资料'}];
  const link = {quarkUrl:'https://pan.quark.cn/s/test123'};
  await call('PUT','/api/admin/notes/material',link);
  assert.equal(data.replayDingTalkDeliveries,undefined);
  assert.equal(data.replayFeishuDeliveries,undefined);
  await call('PUT','/api/admin/notes/live',link);
  await new Promise(setImmediate);
  assert.equal(data.replayDingTalkDeliveries.live.state,'failed');
  assert.equal(data.replayFeishuDeliveries.live.state,'failed');
  assert.match(data.replayDingTalkDeliveries.live.error,/尚未配置钉钉/);
  assert.match(data.replayFeishuDeliveries.live.error,/尚未配置飞书/);
  data.replayDingTalkDeliveries.live.state = 'sent';
  data.replayFeishuDeliveries.live.state = 'sent';
  await call('PUT','/api/admin/notes/live',link);
  assert.equal(data.replayDingTalkDeliveries.live.state,'sent');
  assert.equal(data.replayFeishuDeliveries.live.state,'sent');
  assert.equal((await call('POST','/api/admin/live-replay/live/send-robot')).state,'sent');
});


test('only authenticated admins can reveal the effective Fundflow password without altering encrypted storage', async () => {
  const {data,call}=setup();
  const {encryptSecret}=require('../src/secret-store');
  data.settings={darkFundClosePassword:encryptSecret('saved-test-password','darkFundClosePassword')};
  const stored=data.settings.darkFundClosePassword;
  await assert.rejects(call('POST','/api/admin/settings/fundflow-password',{},''),{status:401});
  const result=await call('POST','/api/admin/settings/fundflow-password');
  assert.equal(result.password,'saved-test-password');
  assert.equal(data.settings.darkFundClosePassword,stored);
  const settings=await call('GET','/api/admin/settings');
  assert.equal(settings.darkFundClosePassword,undefined);
  assert.doesNotMatch(JSON.stringify(settings),/saved-test-password/);
  const old=process.env.DARK_FUND_CLOSE_PASSWORD;
  try {
    process.env.DARK_FUND_CLOSE_PASSWORD='env-test-password';
    data.settings.darkFundClosePassword='';
    assert.equal((await call('POST','/api/admin/settings/fundflow-password')).password,'env-test-password');
    delete process.env.DARK_FUND_CLOSE_PASSWORD;
    assert.equal((await call('POST','/api/admin/settings/fundflow-password')).password,'');
  } finally {
    if(old===undefined)delete process.env.DARK_FUND_CLOSE_PASSWORD;else process.env.DARK_FUND_CLOSE_PASSWORD=old;
  }
});

test('Fundflow password button reveals saved values and toggles masking without re-reading', async () => {
  const html=fs.readFileSync(path.join(__dirname,'../public/admin/index.html'),'utf8');
  const source=html.match(/async function toggleFundflowPassword\(button\) \{[\s\S]*?\n\}/)[0];
  const field={value:'',type:'password',dataset:{}};
  const button={setAttribute(){}};let calls=0;
  const context={document:{getElementById:()=>field},api:async()=>{calls++;return {password:'test-password'};},showAdminToast(){}};
  vm.runInNewContext(source,context);
  await context.toggleFundflowPassword(button);
  assert.equal(field.type,'text');assert.equal(field.value,'test-password');assert.equal(field.dataset.savedReveal,'1');
  await context.toggleFundflowPassword(button);
  assert.equal(field.type,'password');assert.equal(calls,1);
  field.value='new-password';delete field.dataset.savedReveal;
  await context.toggleFundflowPassword(button);
  assert.equal(field.value,'new-password');assert.equal(calls,1);
});


test('admin can edit and clear course disclaimer; oversized text is rejected',async()=>{
 const {data,call}=setup();data.categories=['直播课'];data.notes=[{id:'lesson',type:'live',category:'直播课',title:'测试课'}];
 await assert.rejects(call('PUT','/api/admin/notes/lesson',{riskDisclaimerText:'说明'},''),{status:401});
 const edited=await call('PUT','/api/admin/notes/lesson',{riskDisclaimerText:' 自定义说明 '});
 assert.equal(edited.riskDisclaimerText,'自定义说明');
 await assert.rejects(call('PUT','/api/admin/notes/lesson',{riskDisclaimerText:'a'.repeat(2001)}),{status:400});
 assert.equal(data.notes[0].riskDisclaimerText,'自定义说明');
 await call('PUT','/api/admin/notes/lesson',{title:'新标题'});assert.equal(data.notes[0].riskDisclaimerText,'自定义说明');
 await call('PUT','/api/admin/notes/lesson',{riskDisclaimerText:''});assert.equal(data.notes[0].riskDisclaimerText,'');
});
