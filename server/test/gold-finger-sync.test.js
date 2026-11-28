const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sessionFile = path.join(os.tmpdir(), `gold-finger-sessions-${process.pid}.json`);
process.env.GOLD_FINGER_SESSION_FILE = sessionFile;
test.after(() => fs.rmSync(sessionFile, { force: true }));
const {
  dueSlot, parseSchedule, refreshPolicy, normalizeSourceList, applySourceRecords,
  friendlySourceError, deliverFinalShare, tickFinalShare,
} = require('../src/gold-finger-sync');

test('scheduler uses all eight requested Beijing trading-day slots', () => {
  const saved=process.env.GOLD_FINGER_SYNC_SCHEDULE;
  delete process.env.GOLD_FINGER_SYNC_SCHEDULE;
  try {
    const slots=['10:00','10:30','11:00','12:00','13:30','14:00','14:30','15:00'];
    assert.equal(dueSlot(Date.parse('2026-10-15T09:59:00+08:00')),undefined);
    slots.forEach((time,i)=>{
      const [h,m]=time.split(':').map(Number),at=Date.parse('2026-10-15T'+time+':00+08:00');
      assert.equal(dueSlot(at),h*60+m);
      if(i)assert.equal(dueSlot(at-1),Number(slots[i-1].slice(0,2))*60+Number(slots[i-1].slice(3)));
    });
    assert.equal(refreshPolicy(Date.parse('2026-10-15T10:00:00+08:00')).scheduleVersion,slots.join(','));
  } finally { if(saved===undefined)delete process.env.GOLD_FINGER_SYNC_SCHEDULE;else process.env.GOLD_FINGER_SYNC_SCHEDULE=saved; }
});

test('source account conflicts are hidden behind a recoverable message', () => {
  assert.equal(
    friendlySourceError('金手指源站登录失败：该账号已在其他设备登录（111.229.35.85），请先退出'),
    '数据源会话正在自动恢复，请稍后重试',
  );
});

test('only the 15:00 gold sync automatically sends one share image', async () => {
  const data = { goldFingerSyncState: { date: '2026-11-23', completedSlots: [] } };
  let saves = 0;
  const calls = [];
  const store = {
    get: () => data,
    save: async () => { saves += 1; },
  };
  const shareService = {
    send: async (options) => {
      calls.push(options);
      return {
        state: 'sent',
        error: '',
        updatedAt: 123,
        posterUrl: 'https://app.nankaitechschool.com/uploads/gold-share-2026-11-23.png',
        channels: {
          dingTalk: { state: 'sent' },
          feishu: { state: 'sent' },
        },
      };
    },
  };
  assert.equal(await deliverFinalShare({
    slot: '14:30', now: 100, store, shareService,
  }), null);
  assert.equal(calls.length, 0);
  const delivery = await deliverFinalShare({
    slot: '15:00', now: 123, store, shareService,
  });
  assert.equal(delivery.state, 'sent');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].manual, false);
  assert.equal(calls[0].autoKey, '2026-11-23:15:00');
  assert.equal(saves, 1);
  assert.equal(data.goldFingerSyncState.share.state, 'sent');
  assert.equal(data.goldFingerSyncState.share.automatic, true);
  assert.equal(data.goldFingerSyncState.share.posterUrl, delivery.posterUrl);

  data.settings = { reviewModeEnabled: true };
  assert.equal(await deliverFinalShare({
    slot: '15:00', now: 124, store, shareService,
  }), null);
  assert.equal(calls.length, 1);
});
test('15:00 watchdog sends today\'s close share even when the data was synchronized manually', async () => {
  const closeAt = Date.parse('2026-11-23T15:00:00+08:00');
  const data = {
    settings: { replayRobotToken: 'ding-token', replayFeishuToken: 'feishu-token' },
    goldFingerSyncState: { date: '2026-11-23', completedSlots: [] },
    goldFingerRecords: [{ date: '2026-11-23', yang: 50, finger: 'gold', trend: 'up', position: 60, updatedAt: closeAt }],
    goldShareBotDeliveries: { '2026-11-23': { state: 'pending' } },
  };
  const store = { get: () => data, save: async () => {} };
  const calls = [];
  const shareService = {
    robotConfiguration: () => ({ dingTalk: true, feishu: true }),
    latestRecord: () => data.goldFingerRecords[0],
    send: async options => {
      calls.push(options);
      data.goldShareBotDeliveries['2026-11-23'] = { state: 'sent', updatedAt: Date.now() };
      return { state: 'sent', updatedAt: Date.now(), channels: {} };
    },
  };
  assert.equal(await tickFinalShare(Date.parse('2026-11-23T14:59:59+08:00'), { store, shareService }), null);
  const delivery = await tickFinalShare(Date.parse('2026-11-23T15:00:00+08:00'), { store, shareService });
  assert.equal(delivery.state, 'sent');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].autoKey, '2026-11-23:15:00');
  assert.equal(await tickFinalShare(Date.parse('2026-11-23T15:01:00+08:00'), { store, shareService }), null);
  assert.equal(calls.length, 1);
});

test('client refresh policy follows the server supplied schedule instead of fixed mini-program times', () => {
  const schedule = parseSchedule('09:45, 12:05,16:10');
  assert.deepEqual(schedule, [585, 725, 970]);
  const policy = refreshPolicy(Date.parse('2026-09-30T04:10:00Z'), schedule); // 北京时间 12:10
  assert.equal(policy.slotKey, '2026-09-30:12:05');
  assert.equal(policy.scheduleVersion, '09:45,12:05,16:10');
  assert.equal(policy.nextRefreshAt, Date.parse('2026-09-30T08:12:00Z'));
});

test('source percentages round yang and derive yin while dashes inherit finger', () => {
  const data = { goldFingerRecords: [] };
  const result = applySourceRecords(data, [
    { date: '2026-09-17', finger: '金', position: 60, trend: '上涨', yang: 47.4, yin: 52.6 },
    { date: '2026-09-18', finger: '-', position: 80, trend: '下跌', yang: 67.5, yin: 32.5 },
  ], 123);
  assert.deepEqual(result, { created: 2, updated: 0, skipped: 0, latestDate: '2026-09-18', total: 2 });
  assert.equal(data.goldFingerRecords[1].finger, 'gold');
  assert.equal(data.goldFingerRecords[1].yang, 68);
  assert.equal(data.goldFingerRecords[1].yin, 32);
});

test('later sync only fills missing history and updates newest date', () => {
  const data = { goldFingerRecords: [
    { id: 'old', date: '2026-09-17', finger: 'silver', yang: 10, yin: 90, trend: 'down', position: 10 },
    { id: 'latest', date: '2026-09-18', finger: 'gold', yang: 20, yin: 80, trend: 'up', position: 20 },
  ] };
  const result = applySourceRecords(data, [
    { date: '2026-09-17', finger: '金', position: 99, trend: '上涨', yang: 99, yin: 1 },
    { date: '2026-09-18', finger: '-', position: 80, trend: '下跌', yang: 67.1, yin: 32.9 },
  ], 456);
  assert.equal(result.skipped, 1);
  assert.equal(data.goldFingerRecords[0].finger, 'silver');
  assert.equal(data.goldFingerRecords[1].finger, 'silver');
  assert.equal(data.goldFingerRecords[1].yang, 67);
  assert.equal(data.goldFingerRecords[1].position, 80);
});

const newRecord = { id: 'sys-2026-10-19', date: '2026-10-19', yang: 13, finger: 'silver', position: '30%', trend: '下跌' };

test('new source derives yin and parses percentage without changing internal schema', () => {
  const data = {};
  applySourceRecords(data, [newRecord], 123);
  assert.deepEqual(data.goldFingerRecords[0], {
    id: 'gf_20261019', date: '2026-10-19', yang: 13, yin: 87,
    finger: 'silver', position: 30, trend: 'down', updatedAt: 123,
  });
});

test('descending source updates newest date and preserves existing historical corrections', () => {
  const data = { goldFingerRecords: [
    { ...newRecord, yang: 9 },
    { ...newRecord, date: '2026-10-16', yang: 55 },
  ] };
  const result = applySourceRecords(data, [newRecord, { ...newRecord, date: '2026-10-16' }]);
  assert.equal(result.latestDate, '2026-10-19');
  assert.equal(result.updated, 1);
  assert.equal(result.skipped, 1);
  assert.equal(data.goldFingerRecords[0].yang, 13);
  assert.equal(data.goldFingerRecords[1].yang, 55);
});

test('missing or invalid percentages are not silently treated as zero', () => {
  for (const position of [null, '', 'abc%', '101%', true]) {
    assert.throws(() => normalizeSourceList([{ ...newRecord, position }]), /无效/);
  }
  assert.throws(() => normalizeSourceList([{ ...newRecord, yang: null }]), /无效/);
});

test('fetch uses new endpoint with existing login and accepts both response shapes', async () => {
  const { fetchSourceData } = require('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  let originIndex = 0;
  try {
    for (const sourcePath of ['/', '/api/yyp/yang-records']) {
      for (const payload of [[newRecord], { list: [newRecord] }]) {
        const origin = `http://example-${originIndex++}.test`;
        const baseUrl = `${origin}${sourcePath}`;
        const calls = [];
        global.fetch = async (url, options) => {
          calls.push({ url, options });
          if (calls.length === 1) return new Response(null, { status: 302, headers: { 'set-cookie': 'session=test; HttpOnly' } });
          return new Response(JSON.stringify(payload));
        };
        assert.deepEqual(await fetchSourceData({ baseUrl, username: 'test', password: 'test' }), [newRecord]);
        assert.equal(calls[0].url, `${origin}/login`);
        assert.equal(calls[1].url, `${origin}/api/gold/data`);
        assert.equal(calls[1].options.headers.Cookie, 'session=test');
        assert.equal(calls[1].options.redirect, 'manual');
      }
    }
    const forbiddenOrigin = `http://forbidden-${originIndex++}.test`;
    global.fetch = async (url) => url.endsWith('/login')
      ? new Response(null, { status: 302, headers: { 'set-cookie': 'session=test' } })
      : new Response('Forbidden', { status: 403 });
    await assert.rejects(fetchSourceData({ baseUrl: forbiddenOrigin, username: 'test', password: 'test' }), /接口请求失败（HTTP 403）/);
  } finally { global.fetch = originalFetch; }
});

test('HTTP 200 login with a cookie succeeds and the session is reused across requests', async () => {
  const { fetchAuthenticatedJson } = require('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  const calls = [];
  try {
    global.fetch = async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/login')) {
        return new Response('<html>dashboard</html>', { status: 200, headers: { 'set-cookie': 'session=shared; Path=/' } });
      }
      return new Response(JSON.stringify({ ok: url.endsWith('/first') }), { status: 200 });
    };
    const settings = { baseUrl: 'http://cache-session.test', username: 'test', password: 'test' };
    assert.deepEqual(await fetchAuthenticatedJson('/first', settings), { ok: true });
    assert.deepEqual(await fetchAuthenticatedJson('/second', settings), { ok: false });
    assert.equal(calls.filter((call) => call.url.endsWith('/login')).length, 1);
    assert.equal(calls[1].options.headers.Cookie, 'session=shared');
    assert.equal(calls[2].options.headers.Cookie, 'session=shared');
  } finally { global.fetch = originalFetch; }
});

test('source login cookie survives a service module restart', async () => {
  const modulePath = require.resolve('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  const origin = `http://persisted-${Date.now()}.test`;
  const settings = { baseUrl: origin, username: 'persisted-user', password: 'persisted-pass' };
  try {
    global.fetch = async (url) => {
      if (String(url).endsWith('/login')) {
        return new Response('<html>dashboard</html>', { status: 200, headers: { 'set-cookie': 'session=persisted' } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    await require('../src/gold-finger-sync').fetchAuthenticatedJson('/first', settings);
    const saved = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.ok(Object.values(saved).some((session) => session.cookie === 'session=persisted'));

    delete require.cache[modulePath];
    const calls = [];
    global.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    await require('../src/gold-finger-sync').fetchAuthenticatedJson('/after-restart', settings);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.headers.Cookie, 'session=persisted');
  } finally {
    global.fetch = originalFetch;
  }
});

test('an occupied source session is logged out with the saved cookie and then renewed once', async () => {
  const { fetchAuthenticatedJson } = require('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  const origin = `http://occupied-${Date.now()}.test`;
  const calls = [];
  let logins = 0;
  try {
    global.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith('/login')) {
        logins++;
        if (logins === 2) return new Response('<div class="err">该账号已在其他设备登录（111.229.35.85）</div>', { status: 200 });
        return new Response('<html>dashboard</html>', {
          status: 200,
          headers: { 'set-cookie': `session=${logins === 1 ? 'old' : 'new'}` },
        });
      }
      if (String(url).endsWith('/logout')) return new Response(null, { status: 302, headers: { location: '/login' } });
      if (options.headers.Cookie === 'session=old' && String(url).endsWith('/second')) {
        return new Response(null, { status: 302, headers: { location: '/login?next=/second' } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const settings = { baseUrl: origin, username: 'occupied-user', password: 'occupied-pass' };
    await fetchAuthenticatedJson('/first', settings);
    await fetchAuthenticatedJson('/second', settings);
    const logout = calls.find((call) => call.url.endsWith('/logout'));
    assert.equal(logout.options.headers.Cookie, 'session=old');
    assert.equal(calls.at(-1).options.headers.Cookie, 'session=new');
    assert.equal(logins, 3);
  } finally { global.fetch = originalFetch; }
});

test('HTTP 200 login failure exposes the source site message', async () => {
  const { fetchAuthenticatedJson } = require('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => new Response(
      '<form><div class="err">该账号已在其他设备登录（111.229.35.85），请先退出</div></form>',
      { status: 200 },
    );
    await assert.rejects(
      fetchAuthenticatedJson('/api/gold/data', { baseUrl: 'http://conflict.test', username: 'test', password: 'test' }),
      /该账号已在其他设备登录（111\.229\.35\.85），请先退出/,
    );
  } finally { global.fetch = originalFetch; }
});

test('an expired data session is renewed once', async () => {
  const { fetchAuthenticatedJson } = require('../src/gold-finger-sync');
  const originalFetch = global.fetch;
  const calls = [];
  try {
    global.fetch = async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) return new Response(null, { status: 302, headers: { 'set-cookie': 'session=old' } });
      if (calls.length === 2) return new Response(null, { status: 302, headers: { location: '/login?next=/api/gold/data' } });
      if (calls.length === 3) return new Response('<html>dashboard</html>', { status: 200, headers: { 'set-cookie': 'session=new' } });
      return new Response(JSON.stringify({ list: [newRecord] }), { status: 200 });
    };
    const result = await fetchAuthenticatedJson('/api/gold/data', { baseUrl: 'http://renew.test', username: 'test', password: 'test' });
    assert.deepEqual(result, { list: [newRecord] });
    assert.equal(calls.length, 4);
    assert.equal(calls[2].url, 'http://renew.test/login');
    assert.equal(calls[3].options.headers.Cookie, 'session=new');
  } finally { global.fetch = originalFetch; }
});

test('normalization rejects inconsistent fund percentages', () => {
  assert.throws(() => normalizeSourceList([
    { date: '2026-09-18', finger: '金', position: 80, trend: '上涨', yang: 60, yin: 50 },
  ]), /不等于100/);
});

test('gold and course replay share one renewal even when the old replay response arrives late', async () => {
  const { fetchAuthenticatedJson } = require('../src/gold-finger-sync');
  const { session } = require('../src/replay-media');
  const originalFetch = global.fetch;
  const settings = { baseUrl: 'https://shared-renewal.test', username: 'shared', password: 'shared' };
  const replayArrived = Promise.withResolvers();
  const releaseReplay = Promise.withResolvers();
  let logins = 0;
  try {
    global.fetch = async (value, options) => {
      const url = new URL(value);
      if (url.pathname === '/login') {
        logins += 1;
        return new Response(null, { status: 302, headers: { 'set-cookie': `session=v${logins}` } });
      }
      if (url.pathname === '/logout') assert.fail('unexpected source logout');
      if (url.pathname === '/forbidden.m3u8') return new Response(null, { status: 403 });
      if (options.headers.Cookie === 'session=v1') {
        if (url.pathname === '/livetable/play') {
          replayArrived.resolve();
          await releaseReplay.promise;
        }
        return new Response(null, { status: 302, headers: { location: '/login' } });
      }
      assert.equal(options.headers.Cookie, 'session=v2');
      return Response.json({ ok: true });
    };
    const client = await session(new AbortController().signal, settings);
    const replay = client.get('/livetable/play');
    try {
      await replayArrived.promise;
      assert.deepEqual(await fetchAuthenticatedJson('/api/gold/data', settings), { ok: true });
    } finally {
      releaseReplay.resolve();
      await replay;
    }
    assert.deepEqual(await (await replay).response.json(), { ok: true });
    await assert.rejects(client.get('/forbidden.m3u8'), /HTTP 403/);
    assert.equal(logins, 2);
  } finally {
    global.fetch = originalFetch;
  }
});
