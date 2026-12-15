const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ensureProfileSignature } = require('../src/profile-signature');
const entries = require('../../miniprogram/utils/function-entries');
const giftCardFocus = require('../../miniprogram/utils/gift-card-focus');
const read = relative => fs.readFileSync(path.join(__dirname, '../../miniprogram', relative), 'utf8');
function deps(name) {
  if (name.endsWith('/function-entries')) return entries;
  if (name.endsWith('/gift-card-focus')) return giftCardFocus;
  return {};
}
function component(extra = {}) {
  let definition;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => definition = value, require: deps, setInterval, clearInterval,
    wx: {}, ...extra,
  });
  return { data: definition.data, ...definition.methods, setData(value) { Object.assign(this.data, value); } };
}

test('彻底删除签名及自定义标记，不留空字段', () => {
  for (const desc of ['自己的签名', '', '这个人很懒，什么都没留下']) {
    const user = { id: 'u1', desc, profileDescCustomized: true };
    assert.equal(ensureProfileSignature(user), true);
    assert.deepEqual(user, { id: 'u1' });
    assert.equal(ensureProfileSignature(user), false);
  }
  const { pubUser } = require('../src/util');
  assert.equal(Object.hasOwn(pubUser({ id: 'u1', desc: '旧签名' }), 'desc'), false);
});

test('本地旧缓存及新资料提交都不再存签名', async () => {
  const storage = { xhs_user: { id: 'u1', name: '用户', desc: '缓存签名', profileDescCustomized: true } };
  const app = { globalData: {} }, module = { exports: {} };
  vm.runInNewContext(read('utils/store.js'), {
    module, require: () => ({}), getApp: () => app,
    wx: { getStorageSync: key => storage[key], setStorageSync: (key, value) => storage[key] = value },
  });
  module.exports.init();
  assert.equal(Object.hasOwn(storage.xhs_user, 'desc'), false);
  await module.exports.updateProfile({ name: '新昵称', desc: '不应保存', profileDescCustomized: true });
  assert.equal(Object.hasOwn(storage.xhs_user, 'desc'), false);
  assert.equal(Object.hasOwn(storage.xhs_user, 'profileDescCustomized'), false);
  assert.equal(app.globalData.userInfo.name, '新昵称');
});

test('阅读消息立即同步底栏气泡', async () => {
  let page, badge;
  vm.runInNewContext(read('pages/message-center/message-center.js'), {
    Page: value => page = value,
    require: name => name.endsWith('/api') ? { readSystemNotification: () => Promise.resolve({ unread: 0 }) } : {},
    wx: {},
  });
  page.setData = value => Object.assign(page.data, value);
  page.getTabBar = () => ({ setUnread: value => badge = value });
  page.data.list = [{ id: 'n1', unread: true }];
  page.openMessage({ currentTarget: { dataset: { id: 'n1' } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(badge, 0);
  assert.equal(page.data.list[0].unread, false);
});

test('资料编辑器不展示或提交签名', async () => {
  let page, submitted;
  const user = { id: 'u1', name: '股友', avatar: 'https://example.com/a.jpg', desc: '旧数据' };
  vm.runInNewContext(read('pages/profile/profile.js'), {
    Page: value => page = value,
    require: name => name.endsWith('/store') ? { getUser: () => user, updateProfile: value => { submitted = value; return Promise.resolve(value); } } : deps(name),
    wx: { showLoading() {}, hideLoading() {}, showToast() {}, showModal() {} },
  });
  page.setData = value => Object.assign(page.data, value);
  page.openProfileEditor(); page.saveProfile();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(Object.hasOwn(submitted, 'desc'), false);
  assert.equal(Object.hasOwn(page.data, 'draftDesc'), false);
  assert.doesNotMatch(read('pages/profile/profile.wxml'), /个性签名|draftDesc|user.desc|signature-input/);
  assert.match(read('pages/profile/profile.wxml'), /编辑资料/);
});

test('个人页每行六项，隐藏三个暂停板块，礼品卡及订单末尾，金手指双行', () => {
  const list = entries.profileEntries();
  assert.deepEqual(list.map(item => item.id), ['dark', 'gold', 'video', 'service', 'gift', 'orders']);
  assert.ok(list.every(item => !['ladder', 'watch', 'risk'].includes(item.id)));
  assert.ok(list.every(item => !['hot', 'calendar', 'rank'].includes(item.id)));
  assert.deepEqual(list.slice(-2).map(item => item.id), ['gift', 'orders']);
  assert.deepEqual(list.find(item => item.id === 'gold'), { id: 'gold', title: '金手指', subtitle: '阴阳谱', icon: '/images/market-gold.svg' });
  const enabled = entries.profileEntries({ tonghuaHotEnabled: true, calendarEnabled: true, darkFundRankingEnabled: true });
  assert.equal(enabled.length, 9);
  assert.deepEqual(enabled.filter(item => ['hot', 'calendar', 'rank'].includes(item.id)).map(item => item.id), ['hot', 'calendar', 'rank']);
  for (const item of list) assert.match(read(item.icon.slice(1)), /stroke-width="2.5"/);
  assert.match(read('pages/profile/profile.wxss'), /\.function-item \{[^}]*flex: 0 0 16\.666666%/);
  assert.match(read('pages/profile/profile.wxss'), /\.function-grid \{[^}]*flex-wrap: nowrap/);
  assert.match(read('pages/profile/profile.wxml'), /class="function-scroll" scroll-x/);
  assert.doesNotMatch(read('pages/profile/profile.wxml'), /bindtap="(?:goMessageCenter|openEnterpriseWechat)"|加企微领暗盘/);
  assert.deepEqual(entries.profileEntries({ reviewModeEnabled: true }).map(item => item.id), ['service', 'gift', 'orders']);
  assert.deepEqual(entries.quickEntries({ reviewModeEnabled: true }).map(item => item.id), ['gift', 'service']);
});

test('快捷入口中的礼品卡和联系客服在当前页弹窗，不跳转到个人页', () => {
  const list = entries.quickEntries();
  assert.equal(list.length, 5);
  assert.ok(list.every(item => !['ladder', 'watch', 'risk'].includes(item.id)));
  assert.equal(list.find(item => item.id === 'video').title, '同花直播课');
  assert.deepEqual(list.slice(-2).map(item => item.id), ['gift', 'service']);
  assert.ok(list.every(item => item.id !== 'orders'));
  const restricted = entries.quickEntries({ reviewModeEnabled: true });
  assert.deepEqual(restricted.map(item => item.id), ['gift', 'service']);
  const app = { globalData: {} };
  const routes = [];
  const tab = component({ getApp: () => app, wx: { switchTab: args => routes.push(args.url) } });
  tab.applySettings({ reviewModeEnabled: false });
  tab.data.quickEntries = list;
  tab.openQuickEntry(); assert.equal(tab.data.quickVisible, true);
  tab.closeQuickEntry(); assert.equal(tab.data.quickVisible, false);
  tab.chooseQuickEntry({ currentTarget: { dataset: { id: 'gift' } } });
  assert.equal(tab.data.giftModalVisible, true);
  assert.equal(tab.data.customerServiceVisible, false);
  tab.chooseQuickEntry({ currentTarget: { dataset: { id: 'service' } } });
  assert.equal(tab.data.customerServiceVisible, true);
  assert.equal(tab.data.giftModalVisible, false);
  assert.equal(app.globalData.pendingProfileAction, undefined);
  assert.deepEqual(routes, []);
  assert.match(read('custom-tab-bar/index.wxss'), /width: 33.333333%/);
  assert.doesNotMatch(read('custom-tab-bar/index.js'), /showActionSheet/);
  const markup = read('custom-tab-bar/index.wxml');
  assert.match(markup, /templates\/customer-service\.wxml/);
  assert.match(markup, /templates\/gift-card\.wxml/);
  assert.doesNotMatch(markup, /<text>快捷入口<\/text>/);
  assert.match(markup, /class="tab-dimmer" catchtap="closeQuickEntry"/);
  const css = read('custom-tab-bar/index.wxss');
  assert.match(css, /\.quick-sheet \{[^}]*background: #fff/);
  assert.match(css, /\.quick-grid \{[^}]*justify-content: center/);
  assert.doesNotMatch(css, /backdrop-filter|blur\(/);
  assert.doesNotMatch(css.match(/\.quick-sheet \{[^}]*\}/)[0], /(?:^|;)\s*opacity:/);
});

test('通知角标显示数字并封顶99+，清零隐藏，旧请求不得覆盖已读结果', async () => {
  let resolve, user = { id: 'u1' };
  const tab = component({ require: name => name.endsWith('/store') ? { isLogin: () => !!user, getUser: () => user } : name.endsWith('/api') ? { getSystemNotificationSummary: () => new Promise(done => resolve = done) } : deps(name) });
  let request = tab.refreshBadge(); resolve({ unread: 6 }); await request;
  assert.equal(tab.data.unread, 6);
  assert.equal(tab.data.unreadLabel, '6');
  tab.setUnread(99); assert.equal(tab.data.unreadLabel, '99');
  tab.setUnread(120); assert.equal(tab.data.unread, 120); assert.equal(tab.data.unreadLabel, '99+');
  assert.match(read('custom-tab-bar/index.wxml'), /unread > 99 \? 'unread-badge-overflow'/);
  assert.match(read('custom-tab-bar/index.wxss'), /\.unread-badge-overflow \{[^}]*transform: translateY\(-60%\);[^}]*min-width: 54rpx;[^}]*height: 34rpx;/);
  request = tab.refreshBadge(); tab.setUnread(0); resolve({ unread: 6 }); await request;
  assert.equal(tab.data.unread, 0);
  request = tab.refreshBadge(); user = null; resolve({ unread: 9 }); await request;
  assert.equal(tab.data.unread, 0);
  assert.match(read('custom-tab-bar/index.wxml'), /item.text === '通知' && unreadLabel/);
  assert.match(read('pages/message-center/message-center.js'), /this.updateUnreadBadge\(\)/);
});

test('五个导航位置固定，AI自媒体和视频课快捷入口可用', () => {
  const routes = [], notices = [];
  const app = { globalData: {} };
  const tab = component({ getApp: () => app, wx: { switchTab: value => routes.push(value.url), navigateTo: value => routes.push(value.url), showToast: value => notices.push(value.title) } });
  tab.applySettings({ reviewModeEnabled: false });
  assert.deepEqual(Array.from(tab.data.list, item => item.text), ['首页', 'AI自媒体', '功能入口', '通知', '我']);
  tab.switchTab({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(tab.data.selected, 1);
  tab.switchTab({ currentTarget: { dataset: { index: 3 } } });
  assert.deepEqual(routes, ['/pages/ai-media/index', '/pages/message-center/message-center']);
  tab.chooseQuickEntry({ currentTarget: { dataset: { id: 'video' } } });
  assert.equal(app.globalData.pendingFeedTab, 'live');
  assert.deepEqual(notices, []);
  assert.match(read('pages/profile/profile.js'), /refreshTabBar\(this, 4\)/);
});

test('视频课入口在首页和其他tab都切到直播课筛选', () => {
  const app = { globalData: {} };
  let page, loaded = 0;
  vm.runInNewContext(read('pages/index/index.js'), { Page: value => page = value, require: () => ({}), getApp: () => app });
  page.setData = value => Object.assign(page.data, value);
  page.loadFeed = () => loaded++;
  page._liveCoursesVisible = true;
  const tab = component({ getApp: () => app, getCurrentPages: () => [page], wx: { switchTab: ({ success }) => success() } });
  tab.applySettings({ reviewModeEnabled: false });
  tab.chooseQuickEntry({ currentTarget: { dataset: { id: 'video' } } });
  assert.equal(page.data.tab, 'live');
  assert.equal(loaded, 1);
  assert.equal(page.consumeFeedIntent(), false);
});

test('个人页直播课图标进入首页直播课，客服与笔记共用可长按识别的弹窗', () => {
  let page;
  const app = { globalData: {} };
  const destinations = [];
  vm.runInNewContext(read('pages/profile/profile.js'), {
    Page: value => page = value, require: deps, getApp: () => app, getCurrentPages: () => [],
    wx: { switchTab: value => { destinations.push(value.url); value.success(); } },
  });
  page.setData = value => Object.assign(page.data, value);
  page.applyModuleSettings({reviewModeEnabled:false});
  const click = id => page.onFunctionEntry({ currentTarget: { dataset: { id } } });
  click('video');
  assert.deepEqual(destinations, ['/pages/index/index']);
  assert.equal(app.globalData.pendingFeedTab, 'live');
  click('service');
  assert.equal(page.data.customerServiceVisible, true);
  page.closeCustomerService();
  assert.equal(page.data.customerServiceVisible, false);
  app.globalData.pendingProfileAction = 'gift';
  page.consumePendingProfileAction();
  assert.equal(page.data.giftModalVisible, true);
  assert.equal(app.globalData.pendingProfileAction, undefined);
  for (const location of ['profile/profile', 'detail/detail']) {
    assert.match(read('pages/' + location + '.wxml'), /is="customer-service"/);
  }
  assert.match(read('templates/customer-service.wxml'), /enterprise-wechat\.jpg[^>]+show-menu-by-longpress="true"/);
});

test('首页随过审模式收起直播课，清除旧跳转，并在关闭后恢复入口', async () => {
  let page, enabled = false, resolveSettings;
  const app = {globalData:{}};
  const api = {getAppSettings:async () => ({reviewModeEnabled:enabled})};
  vm.runInNewContext(read('pages/index/index.js'), {
    Page:value=>{page=value;}, getApp:()=>app, require:id=>id.endsWith('/api')?api:{}, clearInterval,
  });
  page.setData=patch=>Object.assign(page.data,patch);
  const loads=[];
  page.loadFeed=()=>loads.push(page.data.tab);
  app.globalData.pendingFeedTab='live';
  assert.equal(page.consumeFeedIntent(),false);
  await page.refreshCourseMode();
  assert.equal(page.data.tab,'live');
  assert.ok(page.data.navTabs.some(tab=>tab.key==='live'));
  page.data.left=[{id:'lesson'}];page.data.liveFilters=[{key:'free'}];
  enabled=true;
  await page.refreshCourseMode();
  assert.deepEqual(Array.from(page.data.navTabs,t=>t.key),['following','discover']);
  assert.equal(page.data.tab,'discover');
  assert.equal(page.data.left.length+page.data.right.length+page.data.liveFilters.length,0);
  app.globalData.pendingFeedTab='live';app.globalData.pendingLiveFilter='free';
  assert.equal(page.consumeFeedIntent(),false);
  assert.equal(app.globalData.pendingFeedTab,undefined);
  page.onTabChange({currentTarget:{dataset:{tab:'live'}}});
  assert.deepEqual(loads,['live','discover']);
  enabled=false;
  await page.refreshCourseMode();
  assert.deepEqual(Array.from(page.data.navTabs,t=>t.key),['following','discover','live']);
  page.onTabChange({currentTarget:{dataset:{tab:'live'}}});
  assert.equal(page.data.tab,'live');
  api.getAppSettings=()=>new Promise(resolve=>{resolveSettings=resolve;});
  const stale=page.refreshCourseMode();
  page.onHide();
  resolveSettings({reviewModeEnabled:true});
  await stale;
  assert.equal(page.data.tab,'live');
});
