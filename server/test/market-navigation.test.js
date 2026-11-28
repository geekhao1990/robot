const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mini = path.resolve(__dirname, '../../miniprogram');
function loadTab() {
  let component;
  const calls = [], app = { globalData: {} };
  const context = { require: name => name.includes('function-entries') ? require(path.join(mini, 'utils/function-entries')) : {}, Component: value => component = value, getApp: () => app,
    getCurrentPages: () => [{ consumeFeedIntent: () => calls.push(['consume', app.globalData.pendingFeedTab]) }],
    wx: { switchTab: args => { calls.push(['switchTab', args.url]); args.success?.(); }, navigateTo: args => calls.push(['navigateTo', args.url]) } };
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'custom-tab-bar/index.js'), 'utf8'), context);
  const instance = { data: component.data, ...component.methods, setData: update => Object.assign(instance.data, update) };
  return { instance, app, calls };
}
test('首页显式传递发现意图；怎么用是原生tab而非旧量子入口', () => {
  const { instance, calls } = loadTab();
  instance.switchTab({ currentTarget: { dataset: { index: 0 } } });
  assert.deepEqual(calls, [['switchTab', '/pages/index/index'], ['consume', 'discover']]);
  calls.length = 0;
  instance.switchTab({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(calls[0][1], '/pages/tutorials/tutorials');
  assert.equal(instance.data.list[1].text, '怎么用');
  const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json')));
  assert.ok(app.tabBar.list.some(p => p.pagePath === 'pages/tutorials/tutorials'));
});
test('加号固定五个入口，旧市场榜单不再混入快捷菜单', () => {
  const { instance, calls } = loadTab();
  assert.deepEqual(instance.data.quickEntries.map(item => item.id), ['dark', 'gold', 'video', 'gift', 'service']);
  for (const id of ['ladder', 'watch', 'calendar', 'rank', 'risk']) instance.chooseQuickEntry({ currentTarget: { dataset: { id } } });
  assert.equal(calls.length, 0);
  instance.chooseQuickEntry({ currentTarget: { dataset: { id: 'dark' } } });
  assert.equal(calls[0][1], '/pages/dark-funds/dark-funds');
});
test('注册页面都有完整资源；怎么用不放假视频', () => {
  const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json')));
  for (const name of app.pages) for (const ext of ['.js','.json','.wxml','.wxss']) assert.ok(fs.existsSync(path.join(mini, name + ext)), name + ext);
  let page;
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'pages/tutorials/tutorials.js'), 'utf8'), { Page: p => page = p, require: () => ({}) });
  assert.equal(page.data.videos.length, 0);
});
