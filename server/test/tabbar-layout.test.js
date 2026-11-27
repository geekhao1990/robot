const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = file => fs.readFileSync(path.join(__dirname, '../../miniprogram', file), 'utf8');
test('加号反复点击展开关闭；遮罩期间不能误切页面；离开页面关闭菜单', () => {
  let def;
  const routes = [];
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => def = value,
    require: name => name.endsWith('/function-entries') ? { quickEntries: () => [] } : {},
    wx: { switchTab: args => routes.push(args.url) },
    clearInterval, clearTimeout,
  });
  const bar = { ...def.methods, data: { ...def.data }, setData(patch) { Object.assign(this.data, patch); } };
  assert.equal(bar.data.list[2].plus, true);
  bar.applySettings({reviewModeEnabled:false});
  const tap = index => bar.switchTab({ currentTarget: { dataset: { index } } });
  tap(2); assert.equal(bar.data.quickVisible, true);
  tap(2); assert.equal(bar.data.quickVisible, false);
  tap(2); tap(1); assert.equal(bar.data.quickVisible, false); assert.equal(routes.length, 0);
  tap(2); def.pageLifetimes.hide.call(bar); assert.equal(bar.data.quickVisible, false);
});
test('底栏固定到底、安全区有高度；菜单不覆盖加号、无模糊', () => {
  const css = read('custom-tab-bar/index.wxss');
  const bar = css.match(/\.tab-bar \{([\s\S]*?)\}/)[1];
  assert.match(bar, /position: fixed/);
  assert.match(bar, /bottom: 0/);
  assert.match(bar, /min-height: 112rpx/);
  assert.match(bar, /box-sizing: content-box/);
  assert.match(bar, /padding-bottom: env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.tab-bar.menu-open \{ z-index: 1502/);
  assert.match(css, /\.quick-mask \{[^}]*z-index: 1500/);
  assert.match(css, /\.quick-mask \{[^}]*padding-bottom: calc\(120rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\.tab-dimmer \{[^}]*rgba\(32,34,40,\.38\)/);
  assert.doesNotMatch(css, /backdrop-filter|blur\(/);
  assert.match(read('pages/index/index.wxss'), /\.feed-scroll \{[^}]*bottom: calc\(120rpx \+ env\(safe-area-inset-bottom\)\)/);
  const app = JSON.parse(read('app.json'));
  assert.equal(app.tabBar.custom, true);
  assert.deepEqual(app.tabBar.list.map(v => v.pagePath), ['pages/index/index','pages/tutorials/tutorials','pages/message-center/message-center','pages/profile/profile']);
  assert.equal(JSON.parse(read('pages/detail/detail.json')).usingComponents['persistent-tab-bar'], '/custom-tab-bar/index');
});

test('底部加号固定展示五项快捷菜单，审核模式关闭入口', () => {
  const entries = require('../../miniprogram/utils/function-entries');
  let def;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => {def=value;}, require:id=>id.endsWith('/function-entries') ? entries : {},
  });
  const bar = {...def.methods, data:{...def.data}, setData(patch){Object.assign(this.data,patch);}};
  bar.applySettings({});
  bar.openQuickEntry();
  assert.equal(bar.data.quickVisible,true);
  assert.deepEqual(bar.data.quickEntries.map(e=>e.id),['dark','gold','video','gift','service']);
  bar.applySettings({reviewModeEnabled:true});
  assert.equal(bar.data.list[2].plus,true);
  assert.equal(bar.data.quickEntries.length,0);
});
