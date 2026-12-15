const api = require('../../utils/api');
const config = require('../../utils/config');

const { decorateGoldRecord } = require('../../utils/gold-finger-record');
const store = require('../../utils/store');
const marketModel = require('../../utils/gold-market');
const REFRESH_WINDOW_MS = 5 * 60 * 1000;
const REFRESH_LIMIT = 2;
const REFRESH_HISTORY_KEY = 'gold_finger_manual_refresh_history';

Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    headerHeight: 64,
    loading: true,
    accessLocked: true,
    marketCards: [], marketLoading: false, marketError: '',
    record: null,
    records: [],
    banners: [],
    historyExpanded: false,
    historyLoading: false,
    refreshing: false,
    hasMoreHistory: false,
    historyPage: 1,
    historyTotalPages: 1,
    refreshSlotKey: '',
    nextRefreshAt: 0,
  },

  onLoad() {
    const app = getApp();
    this.setData({
      statusBarHeight: app.globalData.statusBarHeight,
      navBarHeight: app.globalData.navBarHeight,
      headerHeight: app.globalData.statusBarHeight + app.globalData.navBarHeight,
    });
    if (!store.isLogin()) return wx.redirectTo({ url: '/pages/login/login' });
    return api.getAppSettings().then(async (settings) => {
      if (settings && settings.reviewModeEnabled === true) {
        wx.showModal({
          title: '提示',
          content: '功能暂未开放',
          showCancel: false,
          success: () => wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) }),
        });
        return;
      }
      if (!await require('../../utils/paid-access').ensureAccess('gold')) { this.goBack(); return; }
      const user = await store.syncMe();
      if (this._disposed) return;
      const adExempt = require('../../utils/access-policy').rewardedAdExempt(user);
      const remoteSettings = settings && settings._remoteFailed !== true;
      const interstitialId = String(remoteSettings && typeof settings.goldFingerInterstitialAdUnitId === 'string'
        ? settings.goldFingerInterstitialAdUnitId : config.goldFingerInterstitialAdUnitId || '');
      const rewardedId = String(remoteSettings && typeof settings.goldRewardedVideoAdUnitId === 'string'
        ? settings.goldRewardedVideoAdUnitId : config.goldRewardedVideoAdUnitId || '');
      if (/^adunit-/i.test(interstitialId)) this.createGoldInterstitialAd(interstitialId);
      // 服务包有效用户直接进入，不创建、预加载或播放金手指激励广告。
      const rewardedRequired = !adExempt && /^adunit-/i.test(rewardedId);
      if (rewardedRequired) this.createGoldRewardedAd(rewardedId);
      this._paintedCharts = new Set();
      // Mount and paint charts behind an opaque gate while the video is playing.
      // Do not use wx:if/display:none: those prevent canvas node measurement.
      const preload = this.loadData({ silent: true }).then(() => ({ok:true}), error => ({ok:false,error}));
      const allowed = !rewardedRequired || await this.showGoldRewardedAd();
      if (this._disposed) return;
      if (!allowed) { this.goBack(); return; }
      const result = await preload;
      if (this._disposed) return;
      if (!result.ok) wx.showToast({title:'部分数据加载失败，可下拉重试',icon:'none'});
      await this.waitForChartPaint();
      if (!this._disposed) this.setData({accessLocked:false});
    }).catch(() => {
      if (this._disposed) return;
      wx.showModal({title:'暂时无法进入',content:'权益或广告配置获取失败，请稍后重试。',showCancel:false,success:()=>this.goBack()});
    });
  },

  loadData(options = {}) {
    const silent = options.silent === true;
    if (this.data.refreshing && options.force !== true) return Promise.resolve();
    this.setData(silent ? { refreshing: true } : { loading: true, refreshing: true });
    const historyRequest = api.getGoldFinger().then((result) => {
      if (this._disposed) return;
      const record = result && result.record;
      const records = ((result && result.records) || (record ? [record] : [])).map((item) => this.decorateRecord(item));
      this.setData({
        loading: false,
        record: record || null,
        records,
        banners: (result && result.banners) || [],
        historyExpanded: false,
        hasMoreHistory: result && result.hasMoreHistory === true,
        historyPage: 1,
        historyTotalPages: 1,
        refreshSlotKey: String(result && result.refreshPolicy && result.refreshPolicy.slotKey || ''),
        nextRefreshAt: Number(result && result.refreshPolicy && result.refreshPolicy.nextRefreshAt) || 0,
      });
    }).catch((error) => {
      if (this._disposed) return;
      this.setData({ loading: false });
      if (silent) throw error;
      const statusCode = error && error.statusCode;
      wx.showModal({
        title: '加载失败',
        content: statusCode === 401 ? '请先登录后查看。' : '数据暂时无法加载，请稍后重试。',
        showCancel: false,
        success: () => this.goBack(),
      });
    });
    // Both sections refresh independently; wait for both before stopping the pull indicator.
    return Promise.allSettled([historyRequest, this.loadMarket({ reportFailure: silent })]).then(results => {
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }).finally(() => { if (!this._disposed) this.setData({ refreshing: false }); });
  },

  showHistoryInfo() { wx.showModal({title:'点金历史说明',content:'非实时更新，每半小时更新一次。\n\n阴阳谱接近20时，关注反转机会/风险，不代表必然反转。',showCancel:false,confirmText:'我知道了'}); },
  onChartPainted(event) {
    if (!this._paintedCharts) this._paintedCharts = new Set();
    this._paintedCharts.add(event.detail.key);
    if (this._finishChartWait && (this.data.marketCards || []).every(c => this._paintedCharts.has(c.key))) this._finishChartWait();
  },
  waitForChartPaint() {
    if ((this.data.marketCards || []).every(c => this._paintedCharts && this._paintedCharts.has(c.key))) return Promise.resolve();
    return new Promise(resolve => {
      this._finishChartWait = () => { clearTimeout(this._chartWaitTimer); this._finishChartWait=null; resolve(); };
      // Some devices suspend canvas work while a native ad is on top; redraw on return.
      const charts = this.selectAllComponents ? this.selectAllComponents('market-chart') : [];
      charts.forEach(c => c.draw());
      this._chartWaitTimer = setTimeout(() => { if (this._finishChartWait) this._finishChartWait(); }, 2500);
    });
  },
  loadMarket(options = {}) {
    if(this._disposed)return Promise.resolve();
    if (this._marketRetryTimer) {
      clearTimeout(this._marketRetryTimer);
      this._marketRetryTimer = null;
    }
    if(this._marketRequest)return this._marketRequest;
    this.setData({marketLoading:true,marketError:''});
    this._marketRequest = api.getGoldMarket()
      .then(result=>{
        if(this._disposed)return;
        const cards=marketModel.cards(result);
        this.setData({marketCards:cards});
        if(cards.some(card=>!card.empty)) {
          this._marketRetryCount=0;
          return;
        }
        this._marketRetryCount=(this._marketRetryCount||0)+1;
        if(this._marketRetryCount<=3) {
          this._marketRetryTimer=setTimeout(()=>{
            this._marketRetryTimer=null;
            this.loadMarket();
          },5000);
        }
      })
      .catch(error=>{if(!this._disposed)this.setData({marketError:'市场数据暂不可用，点击重试'});if(options.reportFailure)throw error;})
      .finally(()=>{this._marketRequest=null;if(!this._disposed)this.setData({marketLoading:false});});
    return this._marketRequest;
  },

  createGoldInterstitialAd(adUnitId) {
    if (this._goldInterstitialAd || typeof wx.createInterstitialAd !== 'function') return;
    try {
      const ad = wx.createInterstitialAd({ adUnitId });
      if (!ad) return;
      this._goldInterstitialAd = ad;
      ad.onClose(() => {
        this._goldInterstitialShowing = false;
        const done = this._goldInterstitialRefreshDone;
        this._goldInterstitialRefreshDone = null;
        if (done) done(true);
      });
      ad.onError((error) => {
        this._goldInterstitialShowing = false;
        console.error('[GoldInterstitialAd]', error);
        const done = this._goldInterstitialRefreshDone;
        this._goldInterstitialRefreshDone = null;
        // 广告拉取失败不阻断业务刷新。
        if (done) done(true);
      });
    } catch (error) {
      this._goldInterstitialAd = null;
      console.error('[GoldInterstitialAd:create]', error);
    }
  },

  showGoldInterstitialAd() {
    const ad = this._goldInterstitialAd;
    if (!ad || this._goldInterstitialShowing) return Promise.resolve(false);
    this._goldInterstitialShowing = true;
    return Promise.resolve()
      .then(() => ad.show())
      .then(() => true)
      .catch((error) => {
        this._goldInterstitialShowing = false;
        console.error('[GoldInterstitialAd:show]', error);
        return false;
      });
  },

  showGoldInterstitialForRefresh() {
    if (!this._goldInterstitialAd) return Promise.resolve(true);
    return new Promise((resolve) => {
      let finished = false;
      const done = (allowed) => {
        if (finished) return;
        finished = true;
        resolve(allowed !== false);
      };
      this._goldInterstitialRefreshDone = done;
      this.showGoldInterstitialAd().then((shown) => {
        if (!shown) {
          this._goldInterstitialRefreshDone = null;
          done(true);
        }
      });
    });
  },

  createGoldRewardedAd(adUnitId) {
    if (this._goldRewardedAd || this._goldRewardedAdUnavailable
      || typeof wx.createRewardedVideoAd !== 'function') return;
    try {
      const ad = wx.createRewardedVideoAd({ adUnitId });
      if (!ad) {
        this._goldRewardedAdUnavailable = true;
        return;
      }
      this._goldRewardedAd = ad;
      ad.onClose((result) => {
        // 用户主动提前关闭时仍不授予访问；只有 SDK 明确确认完整播放才可查看。
        this.finishGoldRewardedAd(!!result && result.isEnded === true);
      });
      ad.onError((error) => {
        console.error('[GoldRewardedVideoAd]', error);
        // 广告位无填充或 SDK 异常时直接放行，避免把用户退回上一页。
        this._goldRewardedAdUnavailable = true;
        this.finishGoldRewardedAd(true);
      });
    } catch (error) {
      console.error('[GoldRewardedVideoAd:create]', error);
      this._goldRewardedAd = null;
      this._goldRewardedAdUnavailable = true;
    }
  },

  finishGoldRewardedAd(shouldRefresh = true) {
    if (this._goldRewardedAdTimer) clearTimeout(this._goldRewardedAdTimer);
    this._goldRewardedAdTimer = null;
    const done = this._goldRewardedAdDone;
    this._goldRewardedAdDone = null;
    if (done) done(shouldRefresh);
  },

  showGoldRewardedAd() {
    // 没有可用广告位或无法创建 SDK 实例时直接放行。
    const ad = this._goldRewardedAd;
    if (this._goldRewardedAdUnavailable || !ad) return Promise.resolve(true);
    return new Promise((resolve) => {
      let finished = false;
      const done = (shouldRefresh) => {
        if (finished) return;
        finished = true;
        resolve(shouldRefresh !== false);
      };
      this._goldRewardedAdDone = done;
      // SDK 没有响应时同样视为无广告可用，直接放行。
      this._goldRewardedAdTimer = setTimeout(() => this.finishGoldRewardedAd(true), 8000);
      Promise.resolve()
        .then(() => (typeof ad.load === 'function' ? ad.load() : undefined))
        .then(() => {
          if (finished) return;
          return ad.show();
        })
        .then(() => {
          if (this._goldRewardedAdTimer) clearTimeout(this._goldRewardedAdTimer);
          this._goldRewardedAdTimer = null;
        })
        .catch((error) => {
          console.error('[GoldRewardedVideoAd:unavailable]', error);
          this._goldRewardedAdUnavailable = true;
          this.finishGoldRewardedAd(true);
        });
    });
  },

  reserveRefreshAttempt() {
    const user = store.getUser() || {};
    const now = Date.now();
    const key = `${REFRESH_HISTORY_KEY}_${user.id || 'unknown'}`;
    let history = [];
    try {
      const saved = wx.getStorageSync(key);
      history = Array.isArray(saved) ? saved : [];
    } catch (error) {}
    history = history.filter((time) => Number(time) > now - REFRESH_WINDOW_MS);
    if (history.length >= REFRESH_LIMIT) return false;
    history.push(now);
    try { wx.setStorageSync(key, history); } catch (error) {}
    return true;
  },

  onPullDownRefresh() {
    return Promise.resolve(this.refreshGoldFinger()).finally(() => wx.stopPullDownRefresh());
  },

  refreshGoldFinger() {
    if (this.data.loading || this.data.refreshing) return;
    if (!this.reserveRefreshAttempt()) {
      wx.showToast({ title: '操作频繁，请稍后再试', icon: 'none' });
      return;
    }
    // 下拉刷新只展示插屏；首次进入仍走激励视频。
    this.setData({ refreshing: true });
    return require('../../utils/paid-access').ensureAccess('gold')
      .then(allowed => allowed ? this.showGoldInterstitialForRefresh() : false)
      .then((shouldRefresh) => {
        if (!shouldRefresh || this._disposed) {
          wx.hideLoading();
          this.setData({ refreshing: false });
          return false;
        }
        return this.loadData({ silent: true, force: true }).then(() => true);
      })
      .then((refreshed) => {
        if (!refreshed) return;
        wx.hideLoading();
        this.setData({ refreshing: false });
        wx.showToast({ title: '页面已刷新', icon: 'success', duration: 1200 });
      })
      .catch(() => {
        wx.hideLoading();
        this.setData({ refreshing: false });
        wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' });
      });
  },

  decorateRecord(record) {
    return decorateGoldRecord(record);
  },

  loadMoreHistory() {
    this.loadHistoryPage(1);
  },

  changeHistoryPage(e) {
    this.loadHistoryPage(Number(e.currentTarget.dataset.page));
  },

  loadHistoryPage(page) {
    if (this.data.historyLoading || !Number.isInteger(page) || page < 1) return;
    if (this.data.historyExpanded && page > this.data.historyTotalPages) return;
    this.setData({ historyExpanded: true, historyLoading: true });
    api.getGoldFingerHistory(page).then((result) => {
      const records = ((result && result.records) || []).map((item) => this.decorateRecord(item));
      this.setData({
        records,
        historyLoading: false,
        historyPage: Number(result && result.page) || 1,
        historyTotalPages: Number(result && result.totalPages) || 1,
      });
    }).catch(() => {
      this.setData({ historyLoading: false });
      wx.showToast({ title: '历史数据加载失败', icon: 'none' });
    });
  },

  goBannerNote(e) {
    const id = e.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: `/pages/detail/detail?id=${encodeURIComponent(id)}` });
  },

  onUnload() {
    this._disposed = true;
    clearTimeout(this._marketRetryTimer);
    if (this._finishChartWait) this._finishChartWait();
    if (this._goldInterstitialRefreshDone) this._goldInterstitialRefreshDone(false);
    this._goldInterstitialRefreshDone = null;
    this.finishGoldRewardedAd(false);
    if (this._goldRewardedAd && this._goldRewardedAd.destroy) this._goldRewardedAd.destroy();
    this._goldRewardedAd = null;
    if (this._goldInterstitialAd && this._goldInterstitialAd.destroy) this._goldInterstitialAd.destroy();
    this._goldInterstitialAd = null;
  },

  goBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) });
  },
});
