const test = require('node:test');
const assert = require('node:assert/strict');
const { createService, dayOf, sourceData } = require('../src/tonghua-hot');
test('保留上游实际日期，不伪装为请求日', () => {
  assert.deepEqual(dayOf([{ date: '2026-11-06', eventList: [] }], '20261108'), { date: '2026-11-06', events: [] });
  assert.throws(() => sourceData({ status_code: 1, data: [] }));
  assert.throws(() => dayOf({}, '20261108'));
});
test('风口使用实际数据日，并按涨停数量排序；重复请求合并缓存', async () => {
  const paths = [];
  const service = createService(async path => {
    paths.push(path);
    return { status_code: 0, data: path.includes('event_list') ? [{ date: '2026-11-06', eventList: [] }] : [{ code: 'a', limit_up_num: 1 }, { code: 'b', limit_up_num: 3 }] };
  });
  await Promise.all([service.list(), service.list()]);
  const result = await service.blocks();
  assert.equal(paths.length, 2);
  assert.match(paths[1], /date=20261106$/);
  assert.equal(result.blocks[0].code, 'b');
});
test('详情合并两个接口；非法编号不访问源站', async () => {
  const paths = [];
  const service = createService(async path => {
    paths.push(path);
    return { status_code: 0, data: path.includes('event_detail') ? { summary: '详情' } : [] };
  });
  await assert.rejects(service.detail('../login'));
  assert.equal(paths.length, 0);
  assert.deepEqual(await service.detail('abc123'), { summary: '详情', themes: [] });
});
test('失败请求不永久缓存', async () => {
  let count = 0;
  const service = createService(async () => { if (!count++) throw new Error('temporary'); return { status_code: 0, data: [] }; });
  await assert.rejects(service.list());
  assert.deepEqual(await service.list(), { date: '', events: [] });
});
