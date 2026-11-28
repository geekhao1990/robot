const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = path.join(__dirname, '../../miniprogram');
const read = file => fs.readFileSync(path.join(base, file), 'utf8');

function page(api) {
  let definition, stops = 0;
  vm.runInNewContext(read('pages/gold-finger/gold-finger.js'), {
    Page: value => { definition = value; },
    require: name => name.endsWith('/api') ? api : name.endsWith('/gold-market') ? require('../../miniprogram/utils/gold-market') : name.endsWith('/paid-access') ? { ensureAccess: async () => true } : {},
    wx: { showLoading() {}, hideLoading() {}, showToast() {}, stopPullDownRefresh() { stops++; } },
    setTimeout, clearTimeout,
  });
  const instance = { ...definition, data: { ...definition.data, loading: false },
    setData(patch) { Object.assign(this.data, patch); },
    decorateRecord: value => value, reserveRefreshAttempt: () => true, showGoldInterstitialForRefresh: async () => true,
    showGoldRewardedAd: async () => {throw Error('refresh must not show rewarded video');},
  };
  return { instance, definition, stops: () => stops };
}

test('interstitial refresh continues after close, and skips unavailable/failed interstitials', async () => {
  const {instance, definition} = page({});
  await definition.showGoldInterstitialForRefresh.call(instance);
  instance._goldInterstitialAd = {show: async () => {}};
  let finished = false;
  const waiting = definition.showGoldInterstitialForRefresh.call(instance).then(() => {finished=true;});
  await Promise.resolve();assert.equal(finished,false);
  instance._goldInterstitialRefreshDone(true);await waiting;assert.equal(finished,true);
  instance._goldInterstitialShowing = false;
  instance._goldInterstitialAd = {show: async () => {throw Error('no fill');}};
  assert.equal(await definition.showGoldInterstitialForRefresh.call(instance),true);
});

test('trend response populates chart and table; refresh error preserves previous cards', async () => {
  let failed = false;
  const {instance} = page({getGoldMarket: async () => {
    if (failed) throw Error('offline');
    return {trend: {data: {charts: {point_list: [[1794533400000,2784,1783,6,1],[1794553200000,765,4748,38,34]]}}}};
  }});
  await instance.loadMarket();
  const previous = instance.data.marketCards;
  assert.equal(previous[2].empty, false);
  assert.deepEqual(previous[2].series[0].values, [2784,765]);
  assert.equal(previous[2].rows[0].down, 4748);
  failed = true;
  await assert.rejects(instance.loadMarket({reportFailure: true}), /offline/);
  assert.equal(instance.data.marketCards, previous);
  assert.equal(instance.data.marketLoading, false);
});

test('page uses home-style pull refresh with no history refresh button', () => {
  assert.equal(JSON.parse(read('pages/gold-finger/gold-finger.json')).enablePullDownRefresh, false);
  const wxml = read('pages/gold-finger/gold-finger.wxml');
  assert.doesNotMatch(wxml, /<scroll-view class="body"|bindtap="refreshGoldFinger"/);
  assert.match(wxml, /<persistent-tab-bar/);
  assert.match(wxml, /<page-refresher/);
});

test('pull refresh reloads history and market even before next source slot, waits for both', async () => {
  let history = 0, market = 0, finish;
  const { instance, stops } = page({getGoldFinger: async () => { history++; return { records: [] }; }});
  instance.data.nextRefreshAt = Date.now() + 3600000;
  instance.loadMarket = () => { market++; return new Promise(resolve => { finish = resolve; }); };
  const pending = instance.onPullDownRefresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(history, 1); assert.equal(market, 1); assert.equal(stops(), 0);
  finish(); await pending;
  assert.equal(stops(), 1); assert.equal(instance.data.refreshing, false);
});

test('history failure still refreshes market; disposed interstitial flow stops indicator', async () => {
  let market = 0;
  const {instance, stops} = page({getGoldFinger: async () => {throw Error('offline');}});
  instance.loadMarket = async () => {market++;};
  await instance.onPullDownRefresh();
  assert.equal(market, 1); assert.equal(stops(), 1); assert.equal(instance.data.refreshing, false);
  instance.showGoldInterstitialForRefresh = async () => false;
  await instance.onPullDownRefresh();
  assert.equal(market, 1); assert.equal(stops(), 2);
});

test('chart redraws when scrolled into view and disconnects observer on leaving', () => {
  let definition, visible, draws = 0, disconnected = false;
  vm.runInNewContext(read('components/market-chart/index.js'), {require:()=>({}),Component: value => {definition = value;}, clearTimeout});
  const instance = {draw() {draws++;}, createIntersectionObserver() {return {
    relativeToViewport() {return this;}, observe(selector, fn) {visible = fn;}, disconnect() {disconnected = true;}
  };}};
  definition.lifetimes.ready.call(instance);
  visible({intersectionRatio: 0}); assert.equal(draws, 1);
  visible({intersectionRatio: 0.3}); assert.equal(draws, 2);
  definition.lifetimes.detached.call(instance); assert.equal(disconnected, true);
  assert.match(read('components/market-chart/index.wxml'), /canvas type="2d" id="plot"/);
  assert.doesNotMatch(read('components/market-chart/index.wxml'), /canvas-id=/);
});
