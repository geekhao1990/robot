const api = require('../../utils/api');
const config = require('../../utils/config');

const { decorateGoldRecord } = require('../../utils/gold-finger-record');
const store = require('../../utils/store');
const marketModel = require('../../utils/gold-market');
const accessPolicy = require('../../utils/access-policy');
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
    entryAdNotice: false,
    rewardedAdRetryVisible: false,
    goldShareVisible: false,
    goldShareLoading: false,
    goldShareImage: '',
    goldShareDate: '',
    marketCards: [],
    marketLoading: false,
    marketError: '',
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

      const user = await store.syncMe();
      if (this._disposed) return;
      if (!user) {
        this.goBack();
        return;
      }

      this._rewardedAdExempt = accessPolicy.rewardedAdExempt(user);
      this._paintedCharts = new Set();

      const interstitialId = String(
        (settings && settings.goldFingerInterstitialAdUnitId)
        || config.goldFingerInterstitialAdUnitId
        || '',
      );
      const rewardedId = String(
        (settings && settings.goldRewardedVideoAdUnitId)
        || config.goldRewardedVideoAdUnitId
        || '',
      );

      if (!this._rewardedAdExempt) {
        if (/^adunit-/i.test(interstitialId)) this.createGoldInterstitialAd(interstitialId);
        if (/^adunit-/i.test(rewardedId)) this.createGoldRewardedAd(rewardedId);
      }

      // Charts stay mounted behind the opaque entry gate so Canvas 2D can measure
      // and paint while the rewarded ad is playing. wx:if/display:none would prevent it.
      const preload = this.loadData({ silent: true }).then(
        () => ({ ok: true }),
        (error) => ({ ok: false, error }),
      );
      this._goldPreloadPromise = preload;

      if (!this._rewardedAdExempt) {
        await this.waitForEntryAdConfirmation();
        if (this._disposed) return;
        const allowed = await this.showGoldRewardedAd();
        if (this._disposed) return;
        if (!allowed) {
          this.setData({ rewardedAdRetryVisible: true, accessLocked: true, entryAdNotice: false });
          return;
        }
      }

      const result = await preload;
      if (this._disposed) return;
      if (!result.ok) wx.showToast({ title: '部分数据加载失败，可下拉重试', icon: 'none' });
      await this.waitForChartPaint();
      if (!this._disposed) this.setData({ accessLocked: false });
    }).catch((error) => {
      if (this._disposed) return;
      console.error('[GoldFinger:load]', error);
      wx.showToast({ title: '数据暂时无法加载，请稍后重试', icon: 'none' });
      this.setData({ accessLocked: false, loading: false, refreshing: false });
    });
  },

  waitForEntryAdConfirmation() {
    return new Promise((resolve) => {
      this._confirmEntryAd = resolve;
      this.setData({ entryAdNotice: true }, () => this.startEntryAdTimer());
    });
  },

  startEntryAdTimer() {
    clearTimeout(this._entryAdTimer);
    if (this._confirmEntryAd && !this._pageHidden) {
      this._entryAdTimer = setTimeout(() => this.confirmEntryAd(), 3000);
    }
  },

  confirmEntryAd() {
    const resolve = this._confirmEntryAd;
    if (!resolve) return;
    this._confirmEntryAd = null;
    clearTimeout(this._entryAdTimer);
    if (!this._disposed) this.setData({ entryAdNotice: false });
    resolve();
  },

  retryGoldEntryAd() {
    if (this._retryingEntryAd || this._disposed) return Promise.resolve(false);
    this._retryingEntryAd = true;
    this.setData({ rewardedAdRetryVisible: false, accessLocked: true });
    return this.showGoldRewardedAd()
      .then(async (allowed) => {
        if (!allowed || this._disposed) {
          if (!this._disposed) this.setData({ rewardedAdRetryVisible: true });
          return false;
        }
        await (this._goldPreloadPromise || Promise.resolve());
        if (this._disposed) return false;
        await this.waitForChartPaint();
        if (!this._disposed) this.setData({ accessLocked: false, rewardedAdRetryVisible: false });
        return true;
      })
      .finally(() => {
        this._retryingEntryAd = false;
      });
  },

  onHide() {
    this._pageHidden = true;
    clearTimeout(this._entryAdTimer);
  },

  onShow() {
    this._pageHidden = false;
    if (this._confirmEntryAd) this.startEntryAdTimer();
  },

  loadData(options = {}) {
    const silent = options.silent === true;
    if (this.data.refreshing && options.force !== true) return Promise.resolve();
    this.setData(silent ? { refreshing: true } : { loading: true, refreshing: true });

    const historyRequest = api.getGoldFinger().then((result) => {
      if (this._disposed) return;
      const record = result && result.record;
      const records = ((result && result.records) || (record ? [record] : []))
        .map((item) => this.decorateRecord(item));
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
      if (!this._disposed) this.setData({ loading: false });
      if (!silent && !this._disposed) {
        wx.showToast({ title: '点金历史加载失败', icon: 'none' });
      }
      throw error;
    });

    return Promise.allSettled([
      historyRequest,
      this.loadMarket({ reportFailure: silent }),
    ]).then((results) => {
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }).finally(() => {
      if (!this._disposed) this.setData({ refreshing: false });
    });
  },

  showHistoryInfo() {
    wx.showModal({
      title: '点金历史说明',
      content: '非实时更新，每半小时更新一次。\n\n阴阳谱接近20时，关注反转机会/风险，不代表必然反转。',
      showCancel: false,
      confirmText: '我知道了',
    });
  },

  shareGoldPoster() {
    if (this.data.goldShareLoading) return;
    this.setData({ goldShareLoading: true });
    api.getGoldFingerShare()
      .then((result) => {
        const imageUrl = String(result && result.imageUrl || '');
        if (!imageUrl) throw new Error('分享图暂未生成');
        this.setData({
          goldShareVisible: true,
          goldShareImage: imageUrl,
          goldShareDate: String(result && result.date || ''),
        });
      })
      .catch(() => wx.showToast({ title: '分享图暂未生成，请稍后再试', icon: 'none' }))
      .finally(() => this.setData({ goldShareLoading: false }));
  },

  closeGoldShare() {
    this.setData({ goldShareVisible: false });
  },

  previewGoldShare() {
    const imageUrl = this.data.goldShareImage;
    if (imageUrl) wx.previewImage({ current: imageUrl, urls: [imageUrl] });
  },

  noop() {},

  onChartPainted(event) {
    if (!this._paintedCharts) this._paintedCharts = new Set();
    const key = event && event.detail && event.detail.key;
    if (key) this._paintedCharts.add(key);
    if (this._finishChartWait
      && (this.data.marketCards || []).every((card) => this._paintedCharts.has(card.key))) {
      this._finishChartWait();
    }
  },

  waitForChartPaint() {
    if ((this.data.marketCards || []).every((card) => (
      this._paintedCharts && this._paintedCharts.has(card.key)
    ))) return Promise.resolve();

    return new Promise((resolve) => {
      this._finishChartWait = () => {
        clearTimeout(this._chartWaitTimer);
        this._finishChartWait = null;
        resolve();
      };
      const charts = this.selectAllComponents ? this.selectAllComponents('market-chart') : [];
      charts.forEach((component) => component.draw());
      // Some Android webviews pause Canvas work under a native ad. Never trap entry
      // behind a canvas event that the device may omit.
      this._chartWaitTimer = setTimeout(() => {
        if (this._finishChartWait) this._finishChartWait();
      }, 2500);
    });
  },

  loadMarket(options = {}) {
    if (this._disposed) return Promise.resolve();
    if (this._marketRetryTimer) {
      clearTimeout(this._marketRetryTimer);
      this._marketRetryTimer = null;
    }
    if (this._marketRequest) return this._marketRequest;

    this.setData({ marketLoading: true, marketError: '' });
    this._marketRequest = api.getGoldMarket()
      .then((result) => {
        if (this._disposed) return;
        const cards = marketModel.cards(result);
        this.setData({ marketCards: cards });
        if (cards.some((card) => !card.empty)) {
          this._marketRetryCount = 0;
          return;
        }

        this._marketRetryCount = (this._marketRetryCount || 0) + 1;
        if (this._marketRetryCount <= 3) {
          this._marketRetryTimer = setTimeout(() => {
            this._marketRetryTimer = null;
            this.loadMarket();
          }, 5000);
        }
      })
      .catch((error) => {
        if (!this._disposed) {
          this.setData({ marketError: '市场数据暂不可用，点击重试' });
        }
        if (options.reportFailure) throw error;
      })
      .finally(() => {
        this._marketRequest = null;
        if (!this._disposed) this.setData({ marketLoading: false });
      });

    return this._marketRequest;
  },

  createGoldInterstitialAd(adUnitId) {
    if (this._goldInterstitialAd || !wx.createInterstitialAd) return;
    this._goldInterstitialAd = wx.createInterstitialAd({ adUnitId });
    this._goldInterstitialAd.onClose(() => {
      this._goldInterstitialShowing = false;
      const done = this._goldInterstitialRefreshDone;
      this._goldInterstitialRefreshDone = null;
      if (done) done(true);
    });
    this._goldInterstitialAd.onError((error) => {
      this._goldInterstitialShowing = false;
      console.error('[GoldInterstitialAd]', error);
      const done = this._goldInterstitialRefreshDone;
      this._goldInterstitialRefreshDone = null;
      // Ad fill failures do not block the underlying refresh.
      if (done) done(true);
    });
  },

  showGoldInterstitialAd() {
    if (!this._goldInterstitialAd || this._goldInterstitialShowing) return Promise.resolve(false);
    this._goldInterstitialShowing = true;
    return this._goldInterstitialAd.show().then(() => true).catch((error) => {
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
    if (this._goldRewardedAd || !wx.createRewardedVideoAd) return;
    this._goldRewardedAd = wx.createRewardedVideoAd({ adUnitId });
    this._goldRewardedAd.onClose((result) => {
      this.finishGoldRewardedAd(!!result && result.isEnded === true);
      if (this._goldRewardedAd) this._goldRewardedAd.load().catch(() => {});
    });
    this._goldRewardedAd.onError((error) => {
      console.error('[GoldRewardedVideoAd]', error);
      this.finishGoldRewardedAd(false);
    });
    this._goldRewardedAd.load().catch((error) => {
      console.error('[GoldRewardedVideoAd:load]', error);
    });
  },

  finishGoldRewardedAd(allowed = false) {
    if (this._goldRewardedAdTimer) clearTimeout(this._goldRewardedAdTimer);
    this._goldRewardedAdTimer = null;
    const done = this._goldRewardedAdDone;
    this._goldRewardedAdDone = null;
    if (done) done(allowed);
  },

  showGoldRewardedAd() {
    if (this._rewardedAdExempt) return Promise.resolve(true);
    if (!this._goldRewardedAd && /^adunit-/i.test(String(config.goldRewardedVideoAdUnitId || ''))) {
      this.createGoldRewardedAd(String(config.goldRewardedVideoAdUnitId));
    }
    if (!this._goldRewardedAd) {
      wx.showToast({ title: '激励广告暂不可用，请稍后再试', icon: 'none' });
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      let finished = false;
      const done = (allowed) => {
        if (finished) return;
        finished = true;
        resolve(allowed !== false);
      };
      this._goldRewardedAdDone = done;
      // SDK no-response must not unlock the page.
      this._goldRewardedAdTimer = setTimeout(() => this.finishGoldRewardedAd(false), 8000);
      this._goldRewardedAd.show().then(() => {
        if (this._goldRewardedAdTimer) clearTimeout(this._goldRewardedAdTimer);
        this._goldRewardedAdTimer = null;
      }).catch((error) => {
        console.error('[GoldRewardedVideoAd:show]', error);
        this.finishGoldRewardedAd(false);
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
    try {
      wx.setStorageSync(key, history);
    } catch (error) {}
    return true;
  },

  onPullDownRefresh() {
    return Promise.resolve(this.refreshGoldFinger()).finally(() => wx.stopPullDownRefresh());
  },

  refreshGoldFinger() {
    if (this.data.loading || this.data.refreshing) return Promise.resolve();
    if (!this.reserveRefreshAttempt()) {
      wx.showToast({ title: '操作频繁，请稍后再试', icon: 'none' });
      return Promise.resolve();
    }

    this.setData({ refreshing: true });
    const adGate = this._rewardedAdExempt
      ? Promise.resolve(true)
      : this.showGoldInterstitialForRefresh();

    return adGate
      .then((shouldRefresh) => {
        if (!shouldRefresh || this._disposed) {
          this.setData({ refreshing: false });
          return false;
        }
        return this.loadData({ silent: true, force: true }).then(() => true);
      })
      .then((refreshed) => {
        if (!refreshed || this._disposed) return;
        this.setData({ refreshing: false });
        wx.showToast({ title: '页面已刷新', icon: 'success', duration: 1200 });
      })
      .catch(() => {
        if (!this._disposed) this.setData({ refreshing: false });
        wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' });
      });
  },

  decorateRecord(record) {
    return decorateGoldRecord(record);
  },

  loadMoreHistory() {
    this.loadHistoryPage(1);
  },

  changeHistoryPage(event) {
    this.loadHistoryPage(Number(event.currentTarget.dataset.page));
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

  goBannerNote(event) {
    const id = event.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: `/pages/detail/detail?id=${encodeURIComponent(id)}` });
  },

  onUnload() {
    this._disposed = true;
    this.confirmEntryAd();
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
