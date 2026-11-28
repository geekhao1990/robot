const test = require('node:test');
const assert = require('node:assert/strict');
const { slot, createSynchronizer } = require('../src/market-sync');
const model = require('../../miniprogram/utils/market-board');
const at = time => Date.parse('2026-11-12T' + time + ':00+08:00');
test('暂停三个板块的缓存读取与接口，保留旧缓存且不再发起同步', async () => {
  const h = harness();
  h.state.marketSnapshots = { ladder: {value:{old:true}}, watch:{value:{old:true}}, risk:{value:{old:true}} };
  await h.service.tick();
  for (const name of ['ladder', 'watch', 'risk']) {
    assert.throws(() => h.service.read(name), /已暂停/);
    assert.deepEqual(h.state.marketSnapshots[name], {value:{old:true}});
  }
  assert.ok(h.calls.every(p => !/sctdpool|\/api\/yd|\/api\/ljy|bilei/.test(p)));
  const {createRouter, HttpError} = require('../src/router'), router=createRouter(), module={exports:{}};
  require('vm').runInNewContext(require('fs').readFileSync(require.resolve('../src/routes/market'),'utf8'), {
    module, require: name => name === '../auth' ? {userIdFor:()=> 'user'} : {read:()=> assert.fail('暂停板块不读取缓存')},
  });
  module.exports(router,HttpError);
  for (const name of ['ladder','watch','risk']) {
    const r=router.match('GET','/api/market/'+name);
    assert.throws(()=>r.handler({headers:{},params:r.params}), {status:410});
  }
});
test('北京时间06点至22点整点窗口，夜间不入槽', () => {
  assert.equal(slot(at('05:59')), null);
  assert.equal(slot(at('06:00')), '2026-11-12T06');
  assert.equal(slot(at('21:59')), '2026-11-12T21');
  assert.equal(slot(at('22:00')), '2026-11-12T22');
  assert.equal(slot(at('22:01')), null);
  assert.equal(slot(at('23:59')), null);
});
function harness() {
  const state = { settings: { tonghuaHotEnabled: true, calendarEnabled: true } }, calls = [];
  let now = at('06:00'), fail = false;
  const fetchSource = async path => {
    calls.push(path);
    if (fail) throw new Error('upstream unavailable');
    if (path.includes('sctdpool')) return { date: '20261112', zt: { data: { pool: [] } } };
    if (path.includes('/api/yd')) return { date: '2026-11-12', index: [], zdjk: [] };
    if (path.includes('/api/ljy')) return { w46: [], hot: [] };
    if (path.includes('bilei')) return { items: [] };
    if (path.includes('action=days')) return { days: ['2026-11-12'] };
    if (path.includes('action=day')) return { items: [] };
    if (path.includes('event_list')) return { status_code: 0, data: [{ date: '2026-11-12', eventList: [{ eventId: 'event1' }] }] };
    if (path.includes('event_detail')) return { status_code: 0, data: { summary: '题材说明' } };
    return { status_code: 0, data: [] };
  };
  const deps = { storage: { get: () => state, save: async () => {} }, fetchSource, getSettings: () => ({ baseUrl: 'http://example.test', username: 'user', password: 'pass' }), clock: () => now };
  return { service: createSynchronizer(deps), state, calls, deps, setTime: v => now = v, fail: () => fail = true };
}
test('同花热点和潜伏日历默认关闭时不请求源站，接口与缓存读取同时关闭', async () => {
  const state = { settings: { tonghuaHotEnabled: false, calendarEnabled: false } };
  const calls = [];
  const service = createSynchronizer({
    storage: { get: () => state, save: async () => {} },
    fetchSource: async path => { calls.push(path); throw new Error('should not fetch'); },
    getSettings: () => ({ baseUrl: 'http://example.test', username: 'u', password: 'p' }),
    clock: () => at('10:00'),
  });
  await service.tick();
  assert.deepEqual(calls, []);
  assert.throws(() => service.read('hot'), /已关闭/);
  assert.throws(() => service.read('calendar'), /已关闭/);
});
test('每小时只同步一次，前台读缓存；重启同小时不重复；下一小时更新', async () => {
  const h = harness();
  await Promise.all([h.service.tick(), h.service.tick()]);
  assert.equal(h.calls.filter(p => p.includes('action=days')).length, 1);
  assert.ok(h.calls.every(p => !/sctdpool|\/api\/yd|\/api\/ljy|bilei/.test(p)));
  assert.equal(h.service.read('hot').details.event1.summary, '题材说明');
  const count = h.calls.length;
  h.service.read('calendar'); await h.service.tick();
  await createSynchronizer(h.deps).tick();
  assert.equal(h.calls.length, count);
  h.setTime(at('07:00')); await h.service.tick();
  assert.equal(h.calls.length, count * 2);
  h.setTime(at('23:00')); await h.service.tick();
  assert.equal(h.calls.length, count * 2);
});
test('失败保留上次成功数据和时间，并提示更新失败', async () => {
  const h = harness(); await h.service.tick();
  const old = h.service.read('calendar');
  h.fail(); h.setTime(at('07:00')); await h.service.tick();
  const actual = h.service.read('calendar');
  assert.equal(actual.updatedAt, old.updatedAt);
  assert.deepEqual(actual.days, old.days);
  assert.match(actual.updateError, /失败/);
  assert.equal(harness().service.read('calendar').pending, true);
});

test('夜间首次安装也补取缺失缓存，成功后夜间不重复更新，重启保留', async () => {
  const h = harness(); h.setTime(at('23:00'));
  assert.equal(h.service.read('hot').pending, true);
  await h.service.tick();
  const snapshot = h.service.read('hot'), count = h.calls.length;
  assert.equal(snapshot.details.event1.summary, '题材说明');
  await h.service.tick();
  const restarted = createSynchronizer(h.deps); await restarted.tick();
  assert.deepEqual(restarted.read('hot'), snapshot);
  assert.equal(h.calls.length, count);
  h.setTime(Date.parse('2026-11-13T05:59:00+08:00')); await restarted.tick();
  assert.equal(h.calls.length, count);
  h.setTime(Date.parse('2026-11-13T06:00:00+08:00')); await restarted.tick();
  assert.ok(h.calls.length > count);
});

test('本小时失败五分钟后重试，不因全局slot已写入而锁死；成功板块不重复', async () => {
  const h = harness(); let failed = true;
  const original = h.deps.fetchSource;
  h.deps.fetchSource = async (path, config) => {
    if (path.includes('action=days') && failed) throw new Error('temporary');
    return original(path, config);
  };
  h.state.marketSnapshots = { slot: '2026-11-12T06' };
  const service = createSynchronizer(h.deps);
  await service.tick();
  assert.equal(service.read('calendar').pending, true);
  const count = h.calls.length;
  failed = false; h.setTime(at('06:04')); await service.tick();
  assert.equal(h.calls.length, count);
  h.setTime(at('06:05')); await service.tick();
  assert.equal(service.read('calendar').pending, undefined);
  assert.equal(h.calls.length, count + 2);
});

test('22点缓存跨夜读取且下一次更新失败仍保留成功数据', async () => {
  const h = harness(); h.setTime(at('22:00')); await h.service.tick();
  const snapshot = h.service.read('calendar'); h.fail();
  h.setTime(at('23:50')); await h.service.tick();
  assert.deepEqual(h.service.read('calendar'), snapshot);
  h.setTime(Date.parse('2026-11-13T06:00:00+08:00')); await h.service.tick();
  assert.deepEqual(h.service.read('calendar').days, snapshot.days);
  assert.equal(h.service.read('calendar').updatedAt, snapshot.updatedAt);
});
test('风险保留解除状态，不误当新增；梯队按板数降序并正确换算价格', () => {
  const risks = { items: [{ code: 'a', action: 'del', ts: 2 }, { code: 'b', action: 'add', ts: 1 }] };
  assert.equal(model.rows('risk', risks, 0)[0].tag, '解除预警');
  assert.equal(model.rows('risk', risks, 1)[0].code, 'b');
  const ladder = model.rows('ladder', { zt: { data: { pool: [{ c: 'a', lbc: 1, p: 4350 }, { c: 'b', lbc: 3, p: 5000 }] } } });
  assert.equal(ladder[0].code, 'b');
  assert.equal(ladder[1].lines[1], '最新价 4.35');
});
test('潜伏日历去掉HTML；监管分组不混淆', () => {
  const rows = model.rows('calendar', { days: [{ items: [{ title: '事件', stocks: [{ detail: 'a<br>b<b>c</b>', change: '2' }] }] }] });
  assert.equal(rows[0].stocks[0].detail, 'a\nbc');
  assert.equal(model.rows('watch', { index: [{ code: 'current' }], zdjk: [{ code: 'past' }] }, 2)[0].code, 'past');
});
