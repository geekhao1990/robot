const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { createRouter, HttpError } = require('../src/router');
function setup() {
  const state = {}, saved = [];
  const module = { exports: {} }, router = createRouter();
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/routes/tutorials'), 'utf8'), {
    module, URL, require: name => name === '../db' ? { get: () => state, save: async () => saved.push(JSON.stringify(state)) } : name === '../auth' ? { isAdmin: value => value === 'admin' } : require(name),
  });
  module.exports(router, HttpError);
  const call = async (method, url, body, authorization = 'admin') => {
    const found = router.match(method, url);
    return found.handler({ params: found.params, body, headers: { authorization } });
  };
  return { state, saved, call };
}
const example = { title: '如何查询暗盘', cover: '/uploads/tutorial.jpg', url: 'https://video.example.com/tutorial.mp4', sort: 0, enabled: true };
test('教程保存在现有数据库通用状态中，不需要建表迁移', () => {
  const source = { tutorials: [example] };
  assert.deepEqual(require('../src/db')._testing.appStateSnapshot(source).tutorials, [example]);
});
test('管理员维护教程并保存；公开列表仅上架、排序并限制返回字段', async () => {
  const { call, state, saved } = setup();
  const first = await call('POST', '/api/admin/tutorials', example);
  const second = await call('POST', '/api/admin/tutorials', { ...example, title: '先看这一节', sort: -1 });
  await call('POST', '/api/admin/tutorials', { ...example, title: '草稿', enabled: false });
  const pub = await call('GET', '/api/tutorials', null, '');
  assert.deepEqual(Array.from(pub.list, v => v.id), [second.id, first.id]);
  assert.deepEqual(Object.keys(pub.list[0]).sort(), ['cover', 'id', 'title', 'url']);
  await call('PUT', '/api/admin/tutorials/' + first.id, { ...example, enabled: false });
  assert.equal((await call('GET', '/api/tutorials')).list.length, 1);
  assert.equal((await call('GET', '/api/admin/tutorials')).length, 3);
  await call('DELETE', '/api/admin/tutorials/' + second.id);
  assert.equal((await call('GET', '/api/tutorials')).list.length, 0);
  assert.deepEqual(JSON.parse(saved.at(-1)), JSON.parse(JSON.stringify(state)));
  assert.equal(saved.length, 5);
});
test('增删改查需要管理权限，无效字段不写入；不存在返回404', async () => {
  const { call, saved } = setup();
  for (const [method, suffix] of [['GET', ''], ['POST', ''], ['PUT', '/missing'], ['DELETE', '/missing']]) {
    await assert.rejects(call(method, '/api/admin/tutorials' + suffix, example, ''), { status: 401 });
  }
  for (const changed of [{ title: '' }, { url: 'javascript:alert(1)' }, { url: 'http://example.com/a.mp4' }, { url: 'https://user:password@example.com/a.mp4' }, { cover: '//evil.test' }, { sort: 1.5 }, { enabled: 'true' }]) {
    await assert.rejects(call('POST', '/api/admin/tutorials', { ...example, ...changed }), { status: 400 });
  }
  assert.equal(saved.length, 0);
  await assert.rejects(call('PUT', '/api/admin/tutorials/missing', example), { status: 404 });
  await assert.rejects(call('DELETE', '/api/admin/tutorials/missing'), { status: 404 });
});
test('小程序加载真实列表、播放、下架移除当前视频及失败重试', async () => {
  let page, result = { list: [{ ...example, id: 'a' }] }, fail = false;
  vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/tutorials/tutorials'), 'utf8'), {
    Page: value => page = value,
    require: name => name.includes('api') ? { getTutorials: async () => { if (fail) throw Error('offline'); return result; } } : { baseUrl: 'https://app.example.com' },
  });
  page.setData = update => Object.assign(page.data, update);
  await page.load();
  assert.equal(page.data.videos[0].cover, 'https://app.example.com/uploads/tutorial.jpg');
  page.play({ currentTarget: { dataset: { id: 'a' } } });
  assert.equal(page.data.current.id, 'a');
  result = { list: [] }; await page.load();
  assert.equal(page.data.current, null);
  fail = true; await page.load();
  assert.ok(page.data.error); assert.equal(page.data.loading, false);
  fail = false; await page.load(); assert.equal(page.data.error, '');
});
test('后台入口、页面脚本及小程序接口均已接通且语法正确', () => {
  const html = fs.readFileSync(require.resolve('../public/admin/index.html'), 'utf8');
  assert.match(html, /data-view="tutorials"/);
  assert.match(html, /if \(v === 'tutorials'\).*renderTutorials\(\)/);
  assert.ok(html.indexOf('src="tutorials.js?') < html.indexOf('</body>'));
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(match[1]);
  new vm.Script(fs.readFileSync(require.resolve('../public/admin/tutorials'), 'utf8'));
  assert.match(fs.readFileSync(require.resolve('../src/index'), 'utf8'), /require\('\.\/routes\/tutorials'\)/);
  assert.match(fs.readFileSync(require.resolve('../../miniprogram/utils/api'), 'utf8'), /getTutorials.*\/api\/tutorials/);
});
