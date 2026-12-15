const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));

function pageHarness(options = {}) {
  const filename = require.resolve('../../miniprogram/pages/gold-finger/gold-finger');
  const callbacks = {};
  const timers = new Map();
  const calls = { rewarded: 0, interstitial: 0, back: 0, modal: 0, toast: [] };
  let timerId = 0;
  let page;
  const settings = {
    reviewModeEnabled: false,
    goldRewardedVideoAdUnitId: 'adunit-gold-rewarded',
    goldFingerInterstitialAdUnitId: '',
    _remoteFailed: false,
    ...options.settings,
  };
  const api = { getAppSettings: async () => settings };
  const store = { isLogin: () => true, syncMe: async () => options.user || { id: 'u1' } };
  const rewardedAd = {
    onClose: fn => { callbacks.close = fn; },
    onError: fn => { callbacks.error = fn; },
    load: () => {
      if (options.loadReject) return Promise.reject(new Error('no fill'));
      return Promise.resolve();
    },
    show: () => {
      if (options.showReject) return Promise.reject(new Error('show failed'));
      if (options.showPending) return new Promise(() => {});
      return Promise.resolve();
    },
    destroy: () => {},
  };
  const wx = {
    createRewardedVideoAd: () => {
      calls.rewarded++;
      if (options.rewardedCreateThrows) throw new Error('create failed');
      return options.noRewardedReturn ? null : rewardedAd;
    },
    createInterstitialAd: () => {
      calls.interstitial++;
      if (options.interstitialCreateThrows) throw new Error('interstitial create failed');
      return options.interstitial || {
        onClose: fn => { callbacks.interstitialClose = fn; },
        onError: fn => { callbacks.interstitialError = fn; },
        show: () => Promise.resolve(),
        destroy: () => {},
      };
    },
    showToast: value => { calls.toast.push(value.title); },
    showModal: () => { calls.modal++; },
    navigateBack: () => { calls.back++; },
    switchTab: () => { calls.back++; },
  };
  if (options.noRewardedSdk) delete wx.createRewardedVideoAd;
  if (options.noInterstitialSdk) delete wx.createInterstitialAd;
  const deps = {
    '../../utils/api': api,
    '../../utils/config': { goldRewardedVideoAdUnitId: '', goldFingerInterstitialAdUnitId: '' },
    '../../utils/gold-finger-record': { decorateGoldRecord: record => record },
    '../../utils/store': store,
    '../../utils/gold-market': { cards: () => [] },
    '../../utils/paid-access': { ensureAccess: async () => true },
    '../../utils/access-policy': { rewardedAdExempt: () => false },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    wx,
    require: name => deps[name],
    console: { error: () => {}, log: () => {} },
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => { timers.delete(id); },
  });
  page.setData = data => Object.assign(page.data, data);
  page.loadData = async () => {};
  page.waitForChartPaint = async () => {};
  return { page, calls, callbacks, timers };
}

test('金手指没有激励广告 SDK、创建抛错、无填充、展示失败或超时都直接放行', async () => {
  for (const options of [
    { noRewardedSdk: true },
    { rewardedCreateThrows: true },
    { noRewardedReturn: true },
    { loadReject: true },
    { showReject: true },
  ]) {
    const { page, calls } = pageHarness(options);
    await page.onLoad();
    assert.equal(page.data.accessLocked, false);
    assert.equal(calls.back, 0);
    assert.equal(calls.modal, 0);
  }

  const timed = pageHarness({ showPending: true });
  const pending = timed.page.onLoad();
  await tick();
  assert.equal(timed.page.data.accessLocked, true);
  [...timed.timers.values()][0]();
  await pending;
  assert.equal(timed.page.data.accessLocked, false);
  assert.equal(timed.calls.back, 0);
});

test('激励广告回调错误时放行；用户主动提前关闭仍不授予访问', async () => {
  const errored = pageHarness();
  const pendingError = errored.page.onLoad();
  await tick();
  errored.callbacks.error(new Error('no advertisement'));
  await pendingError;
  assert.equal(errored.page.data.accessLocked, false);
  assert.equal(errored.calls.back, 0);

  const skipped = pageHarness();
  const pendingSkip = skipped.page.onLoad();
  await tick();
  skipped.callbacks.close({ isEnded: false });
  await pendingSkip;
  assert.equal(skipped.page.data.accessLocked, true);
  assert.equal(skipped.calls.back, 1);
});

test('完整观看后可进入；广告位为空时不创建广告', async () => {
  const completed = pageHarness();
  const pendingCompleted = completed.page.onLoad();
  await tick();
  completed.callbacks.close({ isEnded: true });
  await pendingCompleted;
  assert.equal(completed.page.data.accessLocked, false);
  assert.equal(completed.calls.rewarded, 1);

  const empty = pageHarness({ settings: { goldRewardedVideoAdUnitId: '' } });
  await empty.page.onLoad();
  assert.equal(empty.calls.rewarded, 0);
  assert.equal(empty.page.data.accessLocked, false);
});

test('刷新插屏创建或展示失败不阻断刷新', async () => {
  const created = pageHarness({
    settings: { goldRewardedVideoAdUnitId: '', goldFingerInterstitialAdUnitId: 'adunit-gold-interstitial' },
    interstitialCreateThrows: true,
  });
  await created.page.onLoad();
  assert.equal(created.page.data.accessLocked, false);
  assert.equal(created.calls.back, 0);

  const throwingShow = pageHarness({
    settings: { goldRewardedVideoAdUnitId: '', goldFingerInterstitialAdUnitId: 'adunit-gold-interstitial' },
    interstitial: {
      onClose: fn => { throwingShow.callbacks.close = fn; },
      onError: fn => { throwingShow.callbacks.error = fn; },
      show: () => { throw new Error('show failed'); },
      destroy: () => {},
    },
  });
  await throwingShow.page.onLoad();
  assert.equal(await throwingShow.page.showGoldInterstitialForRefresh(), true);
});
