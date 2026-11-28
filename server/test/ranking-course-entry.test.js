const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mini = path.resolve(__dirname, '../../miniprogram');
const read = file => fs.readFileSync(path.join(mini, file), 'utf8');
const { courseState } = require('../src/live-course');

test('暗盘榜默认隐藏；后台开启后只在个人页显示入口，加号始终不显示', () => {
  const entries = require(path.join(mini, 'utils/function-entries'));
  assert.ok(!entries.profileEntries().some(e => e.id === 'rank'));
  assert.ok(!entries.quickEntries().some(e => e.id === 'rank'));
  assert.equal(entries.profileEntries({ darkFundRankingEnabled: true }).find(e => e.id === 'rank').title, '暗盘榜');
  assert.ok(!entries.quickEntries({ darkFundRankingEnabled: true }).some(e => e.id === 'rank'));
  assert.ok(!entries.profileEntries({ darkFundRankingEnabled: true }).some(e => e.title === '热股榜'));
  assert.match(read('pages/profile/profile.js'), /id === 'rank'[^\n]+dark-funds\?tab=ranking/);
  assert.doesNotMatch(read('custom-tab-bar/index.js'), /id === '(rank|calendar|hot)'/);
  const enabled = { darkFundRankingEnabled: true, calendarEnabled: true, tonghuaHotEnabled: true };
  assert.deepEqual(entries.quickEntries(enabled).map(e => e.id), ['dark', 'gold', 'video', 'gift', 'service']);
  const wxml = read('pages/dark-funds/dark-funds.wxml');
  assert.doesNotMatch(wxml, /data-tab="ranking"/);
  assert.match(wxml, /wx:if="\{\{!rankingOnly\}\}" class="tabs"/);
});

test('独立榜单只加载榜单，不查询额度、交易日期、工单；下拉刷新仍可用', async () => {
  let page;
  const calls = [];
  vm.runInNewContext(read('pages/dark-funds/dark-funds.js'), {
    Page: p => page = p,
    require: id => id.endsWith('/api') ? { getCachedAppSettings: () => ({ darkFundRankingEnabled: true }), getAppSettings: async () => ({ darkFundRankingEnabled: true }) }
      : id.endsWith('/store') ? { isLogin: () => true, getUser: () => ({}), syncMe: async () => ({}) } : {},
    wx: { setNavigationBarTitle: ({ title }) => calls.push(title), stopPullDownRefresh: () => calls.push('stop') },
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.loadRanking = async () => calls.push('ranking');
  page.loadTradeDate = () => assert.fail('不应查询交易日期');
  page.loadOrders = () => assert.fail('不应查询工单');
  page.onLoad({ tab: 'ranking' });
  await page.onShow();
  assert.equal(page.data.rankingOnly, true);
  assert.deepEqual(calls, ['暗盘榜', 'ranking']);
  page.switchTab({ currentTarget: { dataset: { tab: 'query' } } });
  assert.equal(page.data.tab, 'ranking');
  await page.onPullDownRefresh();
  assert.deepEqual(calls.slice(-2), ['ranking', 'stop']);
});
test('暗盘榜关闭时旧直链接不再请求数据', async () => {
  let page;
  const calls = [];
  vm.runInNewContext(read('pages/dark-funds/dark-funds.js'), {
    Page: p => page = p,
    require: id => id.endsWith('/api') ? { getCachedAppSettings: () => ({ darkFundRankingEnabled: false }), getAppSettings: async () => ({ darkFundRankingEnabled: false }) }
      : id.endsWith('/store') ? { isLogin: () => true, getUser: () => ({}), syncMe: async () => ({}) } : {},
    wx: { setNavigationBarTitle: ({ title }) => calls.push(title) },
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.loadRanking = () => assert.fail('关闭后不应请求榜单');
  page.onLoad({ tab: 'ranking' });
  await page.onShow();
  assert.equal(page.data.rankingEnabled, false);
  assert.deepEqual(calls, ['暗盘榜']);
  assert.match(read('pages/dark-funds/dark-funds.wxml'), /暗盘榜已关闭/);
});

test('直播课领取依据夸克回填，未就绪保留禁用按钮并显示录制上传中', () => {
  const now = Date.parse('2026-11-13T12:00:00+08:00');
  const note = { type: 'live', liveStartTime: '2026-11-13 10:00' };
  for (const fields of [{}, { liveStartTime: '2026-11-13 19:00' }, { liveHasReplay: true }, { baiduUrl: 'https://pan.baidu.com/s/test' }]) {
    assert.equal(courseState({ ...note, ...fields }, now).livePlaybackAvailable, false);
  }
  assert.equal(courseState({ ...note, quarkUrl: 'https://pan.quark.cn/s/test' }, now).livePlaybackAvailable, true);
  const wxml = read('pages/detail/detail.wxml');
  assert.doesNotMatch(wxml, /wx:if="\{\{!note.isLiveCourse \|\| note.livePlaybackAvailable\}\}" class="course-btn/);
  assert.match(wxml, /<view class="course-btn/);
  assert.match(wxml, /\? '录制上传中' : \(resourceClaiming \? '加载中…' : resourceLabel\)/);
  assert.match(wxml, /aria-disabled="\{\{resourceClaiming \|\| \(note.isLiveCourse/);
  assert.match(read('pages/detail/detail.js'), /!this.data.note.livePlaybackAvailable \|\| !this.data.note.hasResource/);
});

test('录制上传中点击无动作，回填后及普通笔记继续原领取流程', () => {
  let page, loggedIn = false;
  const calls = [];
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: p => page = p,
    require: id => id.endsWith('/store') ? { isLogin: () => loggedIn } : {},
  });
  page.requireLogin = () => calls.push('login');
  page.handleGetResource = free => calls.push(['claim', free]);
  page.handlePaidCourseResource = () => calls.push(['paid-ad']);
  for (const note of [{ isLiveCourse: true }, { isLiveCourse: true, livePlaybackAvailable: true, hasResource: false }]) {
    page.data.note = note;
    page.onGetResource();
  }
  assert.equal(calls.length, 0);
  loggedIn = true;
  page.data.note = { isLiveCourse: true, livePlaybackAvailable: true, hasResource: true, free: true };
  page.onGetResource();
  assert.deepEqual(calls.pop(), ['claim', false]);
  page.data.note = { type: 'normal' };
  page.onGetResource();
  assert.deepEqual(calls.pop(), ['paid-ad']);
  page.data.resourceClaiming = true;
  page.onGetResource();
  assert.equal(calls.length, 0);
});

test('移除夸克标题旁关闭按钮，保留底部完成按钮与遮罩关闭', () => {
  const wxml = read('pages/detail/detail.wxml');
  assert.doesNotMatch(wxml, /quark-guide-dismiss/);
  assert.match(wxml, /quark-guide-close" bindtap="closeResourceModal">我知道了/);
  assert.match(wxml, /quark-guide-mask"[^>]+bindtap="closeResourceModal"/);
});
