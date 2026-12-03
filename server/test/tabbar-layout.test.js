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

test('服务器开关决定底部加号、已经展开的菜单和个人页入口，缓存保留相同状态', async () => {
  const entries = require('../../miniprogram/utils/function-entries');
  let config = {reviewModeEnabled:false, goldFingerEntryEnabled:false, tonghuaHotEnabled:true, calendarEnabled:false, darkFundRankingEnabled:true};
  let cached;
  const mod = {exports:{}};
  vm.runInNewContext(read('utils/api.js'), {
    module:mod, require:()=>({}), wx:{
      request: req => req.success({statusCode:200, data:config}),
      getStorageSync:()=>cached, setStorageSync:(_key,value)=>{cached=value;},
    },
  });
  let def;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => {def=value;}, require:id=>id.endsWith('/function-entries') ? entries : {},
  });
  const bar = {...def.methods, data:{...def.data}, setData(patch){Object.assign(this.data,patch);}};
  const settings = await mod.exports.getAppSettings();
  bar.applySettings(settings);
  bar.openQuickEntry();
  assert.equal(bar.data.quickVisible,true);
  assert.deepEqual(bar.data.quickEntries.map(e=>e.id),['dark','gold','video','gift','service']);
  const marketEntries = () => entries.profileEntries(mod.exports.getCachedAppSettings()).filter(item=>['hot','calendar','rank'].includes(item.id)).map(item=>item.id);
  assert.deepEqual(marketEntries(),['hot','rank']);
  config = {reviewModeEnabled:true, goldFingerEntryEnabled:true, tonghuaHotEnabled:false, calendarEnabled:true, darkFundRankingEnabled:false};
  bar.applySettings(await mod.exports.getAppSettings());
  assert.notEqual(bar.data.list[2].spacer,true);
  assert.equal(bar.data.list[2].plus,true);
  assert.equal(bar.data.quickVisible,true);
  bar.switchTab({currentTarget:{dataset:{index:2}}});
  assert.equal(bar.data.quickVisible,false);
  bar.switchTab({currentTarget:{dataset:{index:2}}});
  assert.equal(bar.data.quickVisible,true);
  assert.deepEqual(bar.data.quickEntries.map(e=>e.id),['gift','service']);
  assert.deepEqual(marketEntries(),[]);
  config.reviewModeEnabled=false;
  config.goldFingerEntryEnabled=false;
  bar.applySettings(await mod.exports.getAppSettings());
  assert.equal(bar.data.list[2].plus,true);
  assert.notEqual(bar.data.list[2].spacer,true);
  assert.deepEqual(marketEntries(),['calendar']);
});

test('底栏定时同步使打开的快捷菜单、个人页和更多功能一起切换直播课入口', async () => {
  const entries = require('../../miniprogram/utils/function-entries');
  let barDef, profile, linksDef, tick;
  let settings = {reviewModeEnabled:false};
  const api = {getAppSettings: async () => settings, getCachedAppSettings: () => settings};
  const deps = name => name.endsWith('/api') ? api : name.endsWith('/function-entries') ? entries :
    name.endsWith('/store') ? {isLogin: () => false} : {};
  const bind = definition => ({...definition, data:{...definition.data}, setData(patch){Object.assign(this.data,patch);}});
  vm.runInNewContext(read('components/module-links/index.js'), {Component: d => {linksDef = d;}, require: deps});
  const links = bind({...linksDef.methods, data:{entries:[], current:'dark'}});
  vm.runInNewContext(read('pages/profile/profile.js'), {Page: d => {profile=bind(d);}, require:deps});
  profile.selectComponent = id => id === '#module-shortcuts' ? links : null;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component:d=>{barDef=d;},require:deps,getCurrentPages:()=>[profile],
    setInterval:fn=>{tick=fn;return 1;},clearInterval,clearTimeout,
  });
  const bar=bind({...barDef.methods,data:barDef.data});
  bar.startBadgeRefresh();
  for (const reviewModeEnabled of [false,true,false]) {
    settings = {reviewModeEnabled};
    if (reviewModeEnabled) bar.openQuickEntry();
    tick();await new Promise(resolve => setImmediate(resolve));
    for (const list of [bar.data.quickEntries, profile.data.functionEntries, links.data.entries]) {
      assert.equal(list.some(item=>item.id==='video'), !reviewModeEnabled);
    }
    if (reviewModeEnabled) assert.equal(bar.data.quickVisible,true);
  }
  bar.stopBadgeRefresh();
});
