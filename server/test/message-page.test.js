const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mini = path.resolve(__dirname, '../../miniprogram');
function page(api) {
  let p;
  const routes = [];
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'pages/message-center/message-center.js'), 'utf8'), {
    Page: value => p = value,
    require: id => id.endsWith('/api') ? api : id.endsWith('/gold-entry') ? { openGoldEntry: value => routes.push(value) } : {},
    wx: { navigateTo: value => routes.push(value), stopPullDownRefresh() {} },
  });
  p.setData = value => Object.assign(p.data, value);
  p.getTabBar = () => ({ setUnread: value => p.badge = value });
  return { p, routes };
}
test('消息图标复用功能入口，历史金手指通知也显示新文案', async () => {
  const { p } = page({ getSystemNotifications: async () => ({ unread: 2, list: [
    { id: 'a', type: 'gold_changed', title: '旧标题', content: '旧正文', readAt: 0 },
    { id: 'b', type: 'dark_ready', title: '查询完成', content: '测试', readAt: 0 },
    { id: 'c', type: 'system', title: '系统通知', readAt: 1 },
  ] }) });
  await p.load();
  assert.equal(p.data.list[0].content, '金手指数据已发生变化，请及时查看');
  assert.equal(p.data.list[0].icon, '/images/market-gold.svg');
  assert.equal(p.data.list[1].icon, '/images/market-dark.svg');
  for (const item of p.data.list) assert.ok(fs.existsSync(path.join(mini, item.icon)));
  assert.equal(p.data.list[2].unread, false);
  assert.equal(p.badge, 2);
});
test('下拉重复加载合并请求，失败保留原列表并可重试', async () => {
  let reject, calls = 0;
  const { p } = page({ getSystemNotifications: () => { calls++; return new Promise((_, no) => reject = no); } });
  p.data.list = [{ id: 'cached' }];
  const first = p.load(); p.load();
  assert.equal(calls, 1);
  reject(new Error('offline')); await first;
  assert.equal(p.data.list[0].id, 'cached');
  assert.ok(p.data.error); assert.equal(p.data.loading, false);
  const retry = p.retry(); assert.equal(calls, 2);
  reject(new Error('offline')); await retry;
});
test('点击金手指消息仍走原权益入口，已读后同步底栏红点', async () => {
  const { p, routes } = page({ readSystemNotification: async () => ({ unread: 0 }) });
  p.data.list = [{ id: 'gold', targetType: 'gold', unread: true }];
  p.openMessage({ currentTarget: { dataset: { id: 'gold' } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.badge, 0);
  assert.equal(routes[0].source, 'goldNotification');
  assert.equal(p.data.list[0].unread, false);
});
test('不再渲染文字头像、金色渐变或消息页广告', () => {
  const read = ext => fs.readFileSync(path.join(mini, 'pages/message-center/message-center.' + ext), 'utf8');
  assert.doesNotMatch(read('wxml'), /iconText|<ad\b/);
  assert.match(read('wxml'), /src="\{\{item.icon\}\}"/);
  assert.doesNotMatch(read('wxss'), /linear-gradient|font-weight: [78]00/);
});

test('通知页停留期间，底栏更新能隐藏和恢复列表，过期请求不能恢复旧通知', async () => {
  const visible = { hidden: false, list: [{ id: 'old', targetType: 'dark_home', readAt: 0 }], unread: 1, total: 1 };
  let listRequest = Promise.resolve(visible), resolveOld, resolveRead, hidden = false;
  const api = {
    getSystemNotifications: () => listRequest,
    getSystemNotificationSummary: async () => ({ hidden, unread: hidden ? 0 : 1 }),
    readSystemNotification: () => new Promise(resolve => { resolveRead = resolve; }),
  };
  const { p, routes } = page(api);
  let barDef;
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'custom-tab-bar/index.js'), 'utf8'), {
    Component: def => { barDef = def; }, getCurrentPages: () => [p],
    require: id => id.endsWith('/api') ? api : id.endsWith('/store') ? {isLogin: () => true, getUser: () => ({id:'u1'})}
      : id.endsWith('/function-entries') ? {quickEntries: () => []} : {},
  });
  const bar = { ...barDef.methods, data: { ...barDef.data }, setData(patch) { Object.assign(this.data, patch); } };
  p.getTabBar = () => bar;
  await p.load();
  assert.equal(bar.data.unreadLabel, '1');
  p.openMessage({ currentTarget: { dataset: { id: 'old' } } });
  listRequest = new Promise(resolve => { resolveOld = resolve; });
  const pending = p.load();
  hidden = true;
  await bar.refreshBadge();
  resolveOld(visible);
  resolveRead({ unread: 0 });
  await pending;
  assert.equal(p.data.list.length, 0);
  assert.equal(bar.data.unreadLabel, '');
  assert.equal(routes.length, 0);
  hidden = false;
  listRequest = Promise.resolve(visible);
  await bar.refreshBadge();
  await p._loadingPromise;
  assert.equal(p.data.list[0].id, 'old');
  assert.equal(p.data.list[0].unread, true);
  assert.equal(bar.data.unreadLabel, '1');
});
