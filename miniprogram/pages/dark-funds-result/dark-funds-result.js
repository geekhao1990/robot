const api = require('../../utils/api');
const config = require('../../utils/config');
const store = require('../../utils/store');
const { darkFundError } = require('../../utils/dark-fund-error');
const { rollingHistory, snapshotLabel, sessionLabel, snapshotDataTime, historyChart, historySummary, historyFor } = require('../../utils/dark-fund-history');
const { exportPeriodFlow } = require('../../utils/period-flow-image');
const { exactAmount, posterMetrics } = require('../../utils/dark-fund-poster');
const { showRewardedPreview } = require('../../utils/rewarded-preview');
const { decorateGoldRecord } = require('../../utils/gold-finger-record');

const YELLOW = '#ffe50a';
const TREND_AREA_RED = '#ff3833';
const TREND_AREA_GREEN = '#00b65b';

function chooseUnit(values) {
  return values.some((value) => Math.abs(Number(value) || 0) >= 100000000)
    ? { divisor: 100000000, label: '亿元', suffix: '亿', digits: 2 }
    : { divisor: 10000, label: '万元', suffix: '万', digits: 1 };
}

function formatByUnit(value, unit, suffix = false) {
  return formatRoundedUnit(roundedUnitValue(value, unit), unit, suffix);
}

function roundedUnitValue(value, unit) {
  const factor = 10 ** unit.digits;
  const number = Number(value) || 0;
  const scaled = Math.abs(number) / unit.divisor * factor;
  const rounded = Math.sign(number) * Math.round(scaled + Number.EPSILON * scaled) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatRoundedUnit(value, unit, suffix = false) {
  const text = value.toFixed(unit.digits).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
  return `${text}${suffix ? unit.suffix : ''}`;
}

function independentMainGroup(row, unit, suffix = false) {
  const main = roundedUnitValue(row.main, unit);
  const listed = roundedUnitValue(row.listed, unit);
  const grey = roundedUnitValue(row.grey, unit);
  return {
    mainValue: main,
    listedValue: listed,
    greyValue: grey,
    mainText: formatRoundedUnit(main, unit, suffix),
    listedText: formatRoundedUnit(listed, unit, suffix),
    greyText: formatRoundedUnit(grey, unit, suffix),
  };
}

function formatGroup(row, keys) {
  const unit = chooseUnit(keys.map((key) => row[key]));
  const output = {};
  keys.forEach((key) => { output[`${key}Text`] = formatByUnit(row[key], unit, true); });
  return output;
}

function withBars(items) {
  const max = Math.max(...items.map((item) => Math.abs(item.value)), 1);
  return items.map((item) => ({
    ...item,
    height: Math.max(12, Math.round(Math.abs(item.value) / max * 120)),
    positive: item.value >= 0,
  }));
}

// The reference has two separate panels: the main-fund pair and retail flow.
// All period tabs use this geometry; historical sheets keep withBars.
function withDayBars(items) {
  const mainMaximum = Math.max(...items.slice(0, 2).map((item) => Math.abs(item.value)), 1);
  const centers = [12.5, 37.5, 75];
  return items.map((item, index) => {
    const maximum = index < 2 ? mainMaximum : Math.max(Math.abs(item.value), 1);
    const height = item.value === 0 ? 0 : Math.max(0.4, Math.abs(item.value) / maximum * 26.4);
    const positive = item.value >= 0;
    return { ...item, positive, height, center: centers[index], labelOffset: (positive ? 53 : 47) + height };
  });
}

function marketStockCode(code) {
  const value = String(code || '').replace(/^(sh|sz)/i, '');
  return `${/^[569]/.test(value) ? 'sh' : 'sz'}${value}`;
}

function periodFlow(result, size) {
  const end = result.days[result.days.length - 1].tradeDate;
  const rows = historyFor(result).filter(row => row.tradeDate <= end).slice(-size);
  const fields = ['main', 'listed', 'grey'];
  if (rows.length !== size || rows.some(row => fields.some(key => row[key] == null || !Number.isFinite(Number(row[key]))))) {
    return { flowHasData: false, unitLabel: '', summary: [], dayBars: [] };
  }
  // Sum source precision first. Never reconstruct main from the two components.
  const totals = Object.fromEntries(fields.map(key => [key, rows.reduce((sum, row) => sum + Number(row[key]), 0)]));
  const unit = chooseUnit(Object.values(totals));
  return {
    flowHasData: true, unitLabel: unit.label,
    summary: [{ label: `${size > 1 ? size + '日' : ''}主力净流入`, value: totals.main }, { label: `${size > 1 ? size + '日' : ''}散户流入`, value: -totals.main }]
      .map(item => ({ ...item, text: formatByUnit(item.value, unit), positive: item.value >= 0 })),
    dayBars: withDayBars([{ label: '主力明盘', value: totals.listed }, { label: '主力暗盘', value: totals.grey }, { label: '散户流入', value: -totals.main }]
      .map(item => ({ ...item, text: formatByUnit(item.value, unit) }))),
  };
}

function hybridStockName(name, initials) {
  const stockName = String(name || '').trim();
  const letters = String(initials || '').replace(/[^a-z]/gi, '').toUpperCase();
  if (!stockName) return letters;
  if (stockName.length <= 2 || !letters) return stockName;
  return `${stockName.slice(0, 2)}${letters.slice(2) || stockName.slice(2)}`;
}

Page({
  data: {
    loading: true,
    error: '',
    result: null,
    unitLabel: '',
    summary: [],
    dayBars: [],
    flowHasData: false,
    flowImages: {},
    flowPreview: null,
    trendPanels: [],
    trendView: 3,
    rows: [],
    historyBars: [],
    historySelected: null,
    historyModal: false,
    goldPreviewLoading: false,
    watchlistSaved: false,
    watchlistSaving: false,
    goldPreviewModal: false,
    goldPreviewRecords: [],
    goldPreviewIsToday: false,
    historyScroll: 0,
    historyEarlierVisible: false,
    historyTodayVisible: false,
    detailPage: 1,
    detailPages: 1,
    detailTotal: 0,
    fundView: 'main',
    detailView: 'core',
    posterGenerating: false,
    posterPath: '',
    isOfficial: false,
    skeletonRows: [1, 2, 3, 4, 5],
  },
  onLoad(options) {
    this._unloaded = false;
    this.skipResultAd = String(options && options.skipAd || '') === '1';
    const currentUser = store.getUser();
    const isOfficial = !!(currentUser && currentUser.official === true);
    const requestedPoster = String(options && options.poster || '');
    this.autoPosterWithoutQr = isOfficial && requestedPoster === 'noqr';
    this.autoPosterWithQr = requestedPoster === 'qr';
    this.setData({ isOfficial });
    this.loadCloseAds();
    const watchedCode = String(options?.watch || '');
    if (/^\d{6}$/.test(watchedCode)) {
      api.getWatchedStock(watchedCode)
        .then(({ result, orderId, rankingDate }) => {
          if (this._unloaded) return;
          this.watchlistSource = { orderId, rankingDate };
          this.setData({ watchlistSaved: true });
          this.applyResult(result);
        })
        .catch(error => this.setData({ loading: false, error: darkFundError(error, '自选股加载失败') }));
      return;
    }
    const rankingStockCode = String(options && options.ranking || '').replace(/\D/g, '').slice(0, 6);
    if (rankingStockCode) {
      api.getDarkFundRankingResult(rankingStockCode)
        .then((payload) => {
          const result = payload && payload.result;
          if (!result || result.type !== 'close_snapshot' || !Array.isArray(result.days) || !result.days.length) throw new Error('榜单数据不存在');
          this.watchlistSource = { rankingDate: result.tradeDate };
          this.applyResult(result);
          this.loadWatchlistState(result.stockCode);
        })
        .catch((error) => this.setData({ loading: false, error: darkFundError(error, '加载失败，接口未返回错误详情') }));
      return;
    }
    this.orderId = String(options && options.id || '');
    if (!this.orderId) return this.setData({ loading: false, error: '查询结果不存在' });
    api.getDarkFundOrder(this.orderId)
      .then((order) => {
        const result = order && order.snapshot && order.snapshot.result;
        if (!result || result.type !== 'close_snapshot' || !Array.isArray(result.days) || !result.days.length) throw new Error('查询结果不存在');
        this.watchlistSource = { orderId: this.orderId };
        this.applyResult(result);
        this.loadWatchlistState(result.stockCode);
      })
      .catch((error) => this.setData({ loading: false, error: darkFundError(error, '加载失败，接口未返回错误详情') }));
  },
  loadWatchlistState(code) {
    if (!store.isLogin()) return;
    this.setData({ watchlistSaving: true });
    api.getStockWatchlist().then(({ list }) => {
      if (!this._unloaded) this.setData({ watchlistSaved: list.some(item => item.stockCode === code) });
    }).catch(() => {}).finally(() => {
      if (!this._unloaded) this.setData({ watchlistSaving: false });
    });
  },
  toggleWatchlist() {
    const code = this.data.result?.stockCode;
    if (!code || this.data.watchlistSaving) return;
    if (!store.isLogin()) return wx.navigateTo({ url: '/pages/login/login' });
    const save = !this.data.watchlistSaved;
    this.setData({ watchlistSaving: true });
    api.setWatchedStock(code, save, save ? this.watchlistSource : undefined).then(({ saved }) => {
      if (this._unloaded) return;
      this.setData({ watchlistSaved: saved });
      wx.showToast({ title: saved ? '已加入自选' : '已移出自选', icon: 'none' });
    }).catch(error => {
      if (!this._unloaded) wx.showToast({ title: darkFundError(error, '操作失败，请稍后再试'), icon: 'none' });
    }).finally(() => {
      if (!this._unloaded) this.setData({ watchlistSaving: false });
    });
  },
  loadCloseAds() {
    api.getAppSettings().then((settings) => {
      if (this._unloaded) return;
      const interstitialId = String((settings && settings.darkFundsCloseInterstitialAdUnitId) || config.darkFundsCloseInterstitialAdUnitId || '');
      if (!this.skipResultAd) this.showCloseInterstitial(interstitialId);
    }).catch(() => {});
  },
  showCloseInterstitial(adUnitId) {
    if (this._unloaded || this.closeInterstitialAd) return;
    if (!/^adunit-/i.test(String(adUnitId || '')) || typeof wx.createInterstitialAd !== 'function') return;
    try {
      const ad = wx.createInterstitialAd({ adUnitId });
      this.closeInterstitialAd = ad;
      Promise.resolve(ad.show()).catch(() => (typeof ad.load === 'function'
        ? Promise.resolve(ad.load()).then(() => { if (!this._unloaded) return ad.show(); }).catch(() => {})
        : undefined));
    } catch (error) {}
  },
  onUnload() {
    this._unloaded = true;
    if (this.goldPreviewAd) this.goldPreviewAd.cancel();
    this.goldPreviewAd = null;
    if (this.closeInterstitialAd && typeof this.closeInterstitialAd.destroy === 'function') this.closeInterstitialAd.destroy();
    this.closeInterstitialAd = null;
  },
  async openGoldPreview() {
    if (this._unloaded || this.data.goldPreviewLoading || this.data.goldPreviewModal) return;
    this.setData({ goldPreviewLoading: true });
    try {
      const settings = await api.getAppSettings();
      if (this._unloaded) return;
      if (settings.reviewModeEnabled === true || settings.goldFingerEntryEnabled === false) {
        wx.showToast({ title: '金手指入口暂未开放', icon: 'none' });
        return;
      }
      if (!await require('../../utils/paid-access').ensureAccess('gold') || this._unloaded) return;
      const adUnitId = typeof settings.goldRewardedVideoAdUnitId === 'string'
        ? settings.goldRewardedVideoAdUnitId : config.goldRewardedVideoAdUnitId;
      const user = await store.syncMe();
      if (this._unloaded) return;
      const exempt = require('../../utils/access-policy').rewardedAdExempt(user);
      const rewardedRequired = !exempt && /^adunit-/i.test(String(adUnitId || ''));
      this.goldPreviewAd = rewardedRequired ? showRewardedPreview(wx, adUnitId) : null;
      const status = rewardedRequired ? await this.goldPreviewAd.promise : 'completed';
      this.goldPreviewAd = null;
      if (this._unloaded || status === 'cancelled') return;
      if (status !== 'completed') {
        wx.showToast({ title: status === 'skipped' ? '完整观看广告后可查看' : '广告暂不可用，请稍后重试', icon: 'none' });
        return;
      }
      const payload = await api.getGoldFingerPreview();
      if (this._unloaded) return;
      const record = payload && payload.record;
      if (!record) {
        wx.showToast({ title: '金手指数据正在更新', icon: 'none' });
        return;
      }
      this.setData({
        goldPreviewModal: true,
        goldPreviewIsToday: payload.isToday === true,
        goldPreviewRecords: [decorateGoldRecord(record)],
      });
    } catch (error) {
      if (!this._unloaded) wx.showToast({ title: error && error.statusCode === 401 ? '请先登录后查看' : '金手指加载失败，请稍后重试', icon: 'none' });
    } finally {
      if (!this._unloaded) this.setData({ goldPreviewLoading: false });
    }
  },
  closeGoldPreview() {
    this.setData({ goldPreviewModal: false });
  },
  applyResult(result) {
    const days = result.days.slice().sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    result.days = days;
    result.dataTimeLabel = snapshotLabel(result).replace('快照时间未知', '时间未知');
    result.displayDataTime = snapshotDataTime(result);
    result.sessionLabel = sessionLabel(result);
    this.flowImageJobs = new Map();
    this.periodFlows = { main: periodFlow(result, 1), trend3: periodFlow(result, 3), trend5: periodFlow(result, 5) };
    const historyBars = historyChart(result).map(row => {
      const unit = chooseUnit([row.main, row.listed, row.grey]);
      const amounts = independentMainGroup(row, unit);
      return { ...row, unitLabel: unit.label,
        flowSummary: [{label:'主力净流入',value:row.main},{label:'散户流入',value:-row.main}].map(item=>({...item,text:formatByUnit(item.value,unit),positive:item.value>=0})),
        flowBars: withBars([{label:'主力明盘',value:row.listed,text:amounts.listedText},{label:'主力暗盘',value:row.grey,text:amounts.greyText},{label:'散户流入',value:-row.main,text:formatByUnit(-row.main,unit)}]),
        tierMetrics: row.metrics.slice(3),
      };
    });
    const detailRows = historyBars.slice().reverse().map((row) => {
      const mainUnit = chooseUnit([row.main, row.grey, row.listed]);
      return {
        ...row,
        displayDate: row.tradeDate.slice(5),
        ...independentMainGroup(row, mainUnit, true),
        ...formatGroup(row, ['super_large', 'large', 'middle', 'small']),
      };
    });
    result.displayName = hybridStockName(result.stockName, result.stockInitials);
    this.detailRows = detailRows;
    const rows = detailRows.slice(0, 7);
    this.setData({ detailPage: 1, detailPages: Math.max(1, Math.ceil(detailRows.length / 7)), detailTotal: detailRows.length });
    result.displayCode = marketStockCode(result.stockCode);
    this.trends = { trend3: rollingHistory(result, 3), trend5: rollingHistory(result, 5) };
    const trendPanels = [3, 5].map(size => {
      const series = this.trends[`trend${size}`];
      const latest = series[series.length - 1];
      const hasData = !!latest && latest.value !== null;
      const unit = chooseUnit([hasData ? latest.value : 0]);
      return { size, id: `trendCanvas${size}`, unit, hasData, positive: !hasData || latest.value >= 0,
        text: hasData ? formatByUnit(latest.value, unit, true) : '—' };
    });
    this.setData({ historySummary: historySummary(result) });
    this.setData({ historyBars, historySelected: historyBars[historyBars.length - 1], historyScroll: Math.max(0, historyBars.length * 36), historyModal: false, loading: false, result, flowImages: {}, fundView: 'main', trendView: 3, ...this.periodFlows.main, trendPanels, rows }, () => {
      wx.nextTick(() => this.prepareFlowImage('main').catch(() => {}));
      wx.nextTick(() => this.measureHistory());
      wx.nextTick(() => this.drawTrends());
      if (this.autoPosterWithoutQr) {
        this.autoPosterWithoutQr = false;
        wx.nextTick(() => this.generateSharePoster({ currentTarget: { dataset: { noQr: 'true' } } }));
      } else if (this.autoPosterWithQr) {
        this.autoPosterWithQr = false;
        wx.nextTick(() => this.generateSharePoster({ currentTarget: { dataset: {} } }));
      }
    });
  },
  showDayFlowInfo() {
    wx.showModal({
      title: '主力流向',
      content: '主力净流入使用接口原值，散户流入取其相反数。各项独立四舍五入，显示金额相加可能有尾差。3日、5日按最近相应交易日的原始金额累计后取舍。红色表示流入，绿色表示流出。左侧两柱共用刻度，右侧散户柱单独缩放，跨区请以标注金额比较。金额单位见标题。',
      showCancel: false,
      confirmText: '知道了',
    });
  },
  switchFundView(event) {
    const fundView = String(event.currentTarget.dataset.view || 'main');
    if (!['main', 'trend3', 'trend5'].includes(fundView) || fundView === this.data.fundView) return;
    this.setData({ fundView, ...this.periodFlows[fundView] }, () => this.prepareFlowImage(fundView).catch(() => {}));
  },
  prepareFlowImage(view) {
    const flow = this.periodFlows[view];
    if (this._unloaded || !flow.flowHasData) return Promise.resolve('');
    if (this.data.flowImages[view]) return Promise.resolve(this.data.flowImages[view]);
    const jobs = this.flowImageJobs;
    if (jobs.has(view)) return jobs.get(view);
    // Finish exporting one bitmap before repainting the same canvas for another period.
    const job = (this.flowExportQueue || Promise.resolve()).then(async () => {
      if (this._unloaded || jobs !== this.flowImageJobs) return '';
      const file = await exportPeriodFlow(this, flow, view);
      if (!file || this._unloaded || jobs !== this.flowImageJobs) return '';
      this.setData({ flowImages: { ...this.data.flowImages, [view]: file } });
      return file;
    }).finally(() => jobs.delete(view));
    this.flowExportQueue = job.catch(() => {});
    jobs.set(view, job);
    return job;
  },
  async previewPeriodFlow() {
    const view = this.data.fundView;
    if (this.flowPreviewPending) return;
    this.flowPreviewPending = true;
    try {
      const file = await this.prepareFlowImage(view);
      if (file && !this._unloaded && this.data.fundView === view) {
        this.setData({ flowPreview: file });
      }
    } catch (error) {
      if (!this._unloaded) wx.showToast({ title: '图片暂未打开，请重试', icon: 'none' });
    } finally {
      this.flowPreviewPending = false;
    }
  },
  closeFlowPreview() {
    if (this.data.flowPreview) this.setData({ flowPreview: null });
  },
  switchDetailView(event) {
    this.setData({ detailView: event.currentTarget.dataset.view === 'orders' ? 'orders' : 'core' });
  },
  switchTrendView(event) {
    const trendView = Number(event.currentTarget.dataset.size);
    if (![3, 5].includes(trendView) || trendView === this.data.trendView) return;
    this.setData({ trendView }, () => wx.nextTick(() => this.drawTrends()));
  },
  changeDetailPage(event) {
    const page = this.data.detailPage + Number(event.currentTarget.dataset.step);
    if (page < 1 || page > this.data.detailPages) return;
    this.setData({ detailPage: page, rows: this.detailRows.slice((page - 1) * 7, page * 7) });
  },
  openHistoryDay(event) {
    const index = Number(event.currentTarget.dataset.index);
    const row = this.data.historyBars[index];
    if (row) this.setData({ historySelected: row, historyModal: true });
  },
  stepHistoryDay(event) {
    const index = this.data.historySelected.index + Number(event.currentTarget.dataset.step);
    if (this.data.historyBars[index]) this.setData({ historySelected: this.data.historyBars[index], historyScroll: Math.max(0, (index - 4) * 36) });
  },
  closeHistoryDay() { this.setData({ historyModal: false }); },
  onHistoryScroll(event) {
    this._historyScrollLeft = Number(event.detail.scrollLeft) || 0;
    this.updateHistoryEdges();
  },
  updateHistoryEdges() {
    if (!this._historyWidth) return;
    const total = this.data.historyBars.length * 36;
    const left = Math.min(Math.max(0, this._historyScrollLeft || 0), Math.max(0, total - this._historyWidth));
    this.setData({ historyEarlierVisible: left >= 36, historyTodayVisible: left + this._historyWidth <= total - 36 });
  },
  measureHistory() {
    wx.createSelectorQuery().in(this).select('.history-scroll').boundingClientRect().exec(rects => {
      if (!rects || !rects[0]) return;
      this._historyWidth = rects[0].width;
      if (this._historyScrollLeft == null) this._historyScrollLeft = this.data.historyScroll;
      this.updateHistoryEdges();
    });
  },
  navigateHistory(event) {
    const target = event.currentTarget.dataset.edge === 'earlier' ? 0 : this.data.historyBars.length * 36;
    this.setData({ historyScroll: this._historyScrollLeft || 0 }, () => this.setData({ historyScroll: target }));
  },
  stopHistoryTap() {},
  onResize() {
    if (this.periodFlows) {
      this.flowImageJobs = new Map();
      this.setData({ flowImages: {}, flowPreview: null }, () => wx.nextTick(() => this.prepareFlowImage(this.data.fundView).catch(() => {})));
    }
    this.measureHistory();
    wx.nextTick(() => this.drawTrends());
  },
  drawTrends() {
    for (const panel of this.data.trendPanels) {
      if (panel.hasData && panel.size === this.data.trendView) this.drawTrend(this.trends[`trend${panel.size}`], panel.id, panel.unit);
    }
  },
  drawTrend(series, canvasId, unit) {
    wx.createSelectorQuery().in(this).select(`#${canvasId}`).fields({ node: true, size: true }).exec((result) => {
      const target = result && result[0];
      if (!target || !target.node || !target.width || !target.height) return;
      const canvas = target.node;
      const context = canvas.getContext('2d');
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const ratio = Number(info.pixelRatio) || 1;
      canvas.width = target.width * ratio;
      canvas.height = target.height * ratio;
      context.scale(ratio, ratio);
      const width = target.width;
      const height = target.height;
      const padding = { left: 62, right: 12, top: 18, bottom: 30 };
      const plotWidth = width - padding.left - padding.right;
      const plotHeight = height - padding.top - padding.bottom;
      const valid = series.map((item, index) => item.value === null ? null : ({ ...item, index })).filter(Boolean);
      if (!valid.length) return;
      const values = valid.map((item) => item.value);
      let min = Math.min(0, ...values);
      let max = Math.max(0, ...values);
      const span = Math.max(max - min, Math.abs(max), Math.abs(min), 1);
      min -= span * 0.12;
      max += span * 0.12;
      const xAt = (index) => padding.left + (series.length <= 1 ? plotWidth / 2 : index / (series.length - 1) * plotWidth);
      const yAt = (value) => padding.top + (max - value) / (max - min) * plotHeight;
      const zeroY = yAt(0);
      context.clearRect(0, 0, width, height);
      context.font = '10px "Bahnschrift", "DarkFlowDigits", "PingFang SC", sans-serif';
      context.textBaseline = 'middle';
      for (let step = 0; step <= 4; step += 1) {
        const value = max - (max - min) * step / 4;
        const y = yAt(value);
        context.beginPath();
        context.setLineDash(step === 0 || step === 4 ? [] : [4, 4]);
        context.strokeStyle = Math.abs(value) < span / 20 ? '#9da3aa' : '#eceff2';
        context.lineWidth = Math.abs(value) < span / 20 ? 1.2 : 1;
        context.moveTo(padding.left, y);
        context.lineTo(width - padding.right, y);
        context.stroke();
        context.fillStyle = '#777';
        context.textAlign = 'right';
        context.fillText(formatByUnit(value, unit, true), padding.left - 6, y);
      }
      context.setLineDash([]);
      context.beginPath();
      context.strokeStyle = '#9da3aa';
      context.lineWidth = 1.2;
      context.moveTo(padding.left, zeroY);
      context.lineTo(width - padding.right, zeroY);
      context.stroke();
      const areaPath = () => {
        context.beginPath();
        context.moveTo(xAt(valid[0].index), zeroY);
        valid.forEach((item) => context.lineTo(xAt(item.index), yAt(item.value)));
        context.lineTo(xAt(valid[valid.length - 1].index), zeroY);
        context.closePath();
      };
      context.save();
      context.beginPath();
      context.rect(padding.left, padding.top, plotWidth, Math.max(0, zeroY - padding.top));
      context.clip();
      areaPath();
      context.fillStyle = TREND_AREA_RED;
      context.fill();
      context.restore();
      context.save();
      context.beginPath();
      context.rect(padding.left, zeroY, plotWidth, Math.max(0, padding.top + plotHeight - zeroY));
      context.clip();
      areaPath();
      context.fillStyle = TREND_AREA_GREEN;
      context.fill();
      context.restore();
      context.beginPath();
      valid.forEach((item, index) => {
        const x = xAt(item.index);
        const y = yAt(item.value);
        if (!index) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.strokeStyle = YELLOW;
      context.lineWidth = 2.5;
      context.stroke();
      context.fillStyle = '#70757d';
      context.textAlign = 'center';
      series.forEach((item, index) => context.fillText(item.date, xAt(index), height - 12));
    });
  },
  generateSharePoster(event) {
    if (this.data.posterGenerating || !this.data.result) return;
    const withoutQr = String(event && event.currentTarget && event.currentTarget.dataset.noQr || '') === 'true';
    this.setData({ posterGenerating: true });
    wx.showLoading({ title: '正在生成', mask: true });
    wx.createSelectorQuery().in(this).select('#sharePosterCanvas').fields({ node: true, size: true }).exec((queryResult) => {
      const target = queryResult && queryResult[0];
      if (!target || !target.node) return this.finishPosterError('画布初始化失败');
      try {
        const canvas = target.node;
        const width = 750;
        const height = 1334;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        const metrics = posterMetrics(this.data.result, {
          unitLabel: this.periodFlows.main.unitLabel,
          dayBars: this.periodFlows.main.dayBars,
        });
        const qrRequest = withoutQr
          ? Promise.resolve(null)
          : this.loadPosterImage(canvas, ['/images/indicator-warehouse-mini-code.jpg', '../../images/indicator-warehouse-mini-code.jpg'], '小程序码');
        qrRequest.then((qrImage) => {
          this.drawSharePoster(context, metrics, width, height, { qrImage, withoutQr });
          wx.canvasToTempFilePath({
            canvas,
            width,
            height,
            destWidth: width,
            destHeight: height,
            fileType: 'png',
            quality: 1,
            success: ({ tempFilePath }) => {
              wx.hideLoading();
              this.setData({ posterGenerating: false, posterPath: tempFilePath });
              this.openShareImageMenu(tempFilePath);
            },
            fail: () => this.finishPosterError('生成分享图失败'),
          });
        }).catch((error) => this.finishPosterError(error && error.message || '分享图素材加载失败'));
      } catch (error) {
        this.finishPosterError('生成分享图失败');
      }
    });
  },
  loadPosterImage(canvas, sources, label) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (image) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(image);
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`${label}加载失败`));
      };
      const load = (source, index) => {
        const image = canvas.createImage();
        image.onload = () => finish(image);
        image.onerror = () => {
          if (index + 1 < sources.length) return load(sources[index + 1], index + 1);
          wx.getImageInfo({
            src: sources[0],
            success: ({ path }) => {
              const fallbackImage = canvas.createImage();
              fallbackImage.onload = () => finish(fallbackImage);
              fallbackImage.onerror = fail;
              fallbackImage.src = path;
            },
            fail,
          });
        };
        image.src = source;
      };
      const timer = setTimeout(fail, 8000);
      load(sources[0], 0);
    });
  },
  finishPosterError(message) {
    wx.hideLoading();
    this.setData({ posterGenerating: false });
    wx.showToast({ title: message, icon: 'none' });
  },
  openShareImageMenu(path) {
    if (typeof wx.showShareImageMenu !== 'function') {
      wx.previewImage({ current: path, urls: [path] });
      return;
    }
    wx.showShareImageMenu({
      path,
      fail: () => wx.previewImage({ current: path, urls: [path] }),
    });
  },
  previewSharePoster() {
    if (!this.data.posterPath) return this.generateSharePoster();
    wx.previewImage({ current: this.data.posterPath, urls: [this.data.posterPath] });
  },
  saveSharePoster() {
    if (!this.data.posterPath) return this.generateSharePoster();
    wx.saveImageToPhotosAlbum({
      filePath: this.data.posterPath,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (error) => {
        const denied = /auth deny|auth denied/i.test(String(error && error.errMsg || ''));
        if (!denied) return wx.showToast({ title: '保存失败', icon: 'none' });
        wx.showModal({ title: '需要相册权限', content: '请在设置中允许保存图片到相册。', confirmText: '去设置', success: (choice) => { if (choice.confirm) wx.openSetting(); } });
      },
    });
  },
  drawSharePoster(context, metrics, width, height, assets) {
    const roundRect = (x, y, w, h, r) => {
      context.beginPath();
      context.moveTo(x + r, y); context.lineTo(x + w - r, y); context.quadraticCurveTo(x + w, y, x + w, y + r);
      context.lineTo(x + w, y + h - r); context.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      context.lineTo(x + r, y + h); context.quadraticCurveTo(x, y + h, x, y + h - r);
      context.lineTo(x, y + r); context.quadraticCurveTo(x, y, x + r, y); context.closePath();
    };
    const fillText = (text, x, y, size, color = '#fff', weight = '400', align = 'left') => {
      context.font = `${weight} ${size}px "Microsoft YaHei", sans-serif`;
      context.fillStyle = color; context.textAlign = align; context.textBaseline = 'middle'; context.fillText(String(text), x, y);
    };
    const drawArtTitle = () => {
      context.save();
      context.translate(48, 96);
      context.transform(1, 0, -0.13, 1, 0, 0);
      context.textAlign = 'left'; context.textBaseline = 'middle';
      context.font = '900 68px "Microsoft YaHei", "Arial Black", sans-serif';
      context.lineJoin = 'bevel'; context.lineWidth = 3;
      context.shadowColor = 'rgba(0,0,0,.88)'; context.shadowBlur = 9; context.shadowOffsetX = 7; context.shadowOffsetY = 8;
      const whiteMetal = context.createLinearGradient(0, -38, 0, 38);
      whiteMetal.addColorStop(0, '#ffffff'); whiteMetal.addColorStop(.42, '#fdfdfd'); whiteMetal.addColorStop(.53, '#aeb5bd'); whiteMetal.addColorStop(.72, '#ffffff'); whiteMetal.addColorStop(1, '#858d96');
      context.strokeStyle = '#111820'; context.strokeText('暗盘', 0, 0); context.fillStyle = whiteMetal; context.fillText('暗盘', 0, 0);
      const firstWidth = context.measureText('暗盘').width + 4;
      const redMetal = context.createLinearGradient(0, -38, 0, 38);
      redMetal.addColorStop(0, '#ff5a5f'); redMetal.addColorStop(.42, '#ff3339'); redMetal.addColorStop(.55, '#a70d18'); redMetal.addColorStop(.72, '#ff343b'); redMetal.addColorStop(1, '#830812');
      context.strokeStyle = '#3a0509'; context.strokeText('追踪', firstWidth, 0); context.fillStyle = redMetal; context.fillText('追踪', firstWidth, 0);
      context.shadowColor = 'transparent'; context.lineWidth = 1.2; context.strokeStyle = 'rgba(255,255,255,.5)';
      context.beginPath(); context.moveTo(4, -22); context.lineTo(firstWidth - 4, -22); context.stroke();
      context.strokeStyle = 'rgba(255,130,130,.55)'; context.beginPath(); context.moveTo(firstWidth + 4, -22); context.lineTo(firstWidth + context.measureText('追踪').width - 5, -22); context.stroke();
      context.restore();
    };
    const valueColor = (value) => Number(value) >= 0 ? '#ff4148' : '#00e4a8';
    const background = context.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, '#111820');
    background.addColorStop(.48, '#090d12');
    background.addColorStop(1, '#16080b');
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    const redGlow = context.createRadialGradient(620, 70, 8, 620, 70, 430);
    redGlow.addColorStop(0, 'rgba(225,32,43,.34)');
    redGlow.addColorStop(1, 'rgba(225,32,43,0)');
    context.fillStyle = redGlow;
    context.fillRect(0, 0, width, height);
    const greenGlow = context.createRadialGradient(70, 1180, 4, 70, 1180, 360);
    greenGlow.addColorStop(0, 'rgba(0,217,158,.14)');
    greenGlow.addColorStop(1, 'rgba(0,217,158,0)');
    context.fillStyle = greenGlow;
    context.fillRect(0, 0, width, height);
    context.save();
    context.strokeStyle = 'rgba(255,255,255,.035)';
    context.lineWidth = 1;
    for (let x = 46; x < width; x += 74) {
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke();
    }
    for (let y = 42; y < height; y += 74) {
      context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
    }
    context.restore();
    const shade = context.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, 'rgba(0,0,0,.12)'); shade.addColorStop(.42, 'rgba(0,0,0,.28)'); shade.addColorStop(1, 'rgba(0,0,0,.36)');
    context.fillStyle = shade; context.fillRect(0, 0, width, height);
    drawArtTitle();
    fillText('主力资金 · 先人一步', 50, 142, 23, '#d5dbe3', '400');
    context.fillStyle = '#ef343b'; context.fillRect(48, 174, 654, 3);
    roundRect(34, 205, 682, 840, 26); context.fillStyle = 'rgba(5,12,18,.90)'; context.fill(); context.strokeStyle = 'rgba(255,55,62,.55)'; context.lineWidth = 2; context.stroke();
    fillText(metrics.stockName, 62, 266, 46, '#fff', '800');
    fillText(metrics.stockCode, 690, 270, 22, '#b8c2cf', '400', 'right');
    fillText(`${metrics.tradeDate} 资金流向`, 63, 312, 21, '#aab7c6');
    roundRect(52, 350, 418, 246, 20); context.fillStyle = 'rgba(0,64,54,.28)'; context.fill(); context.strokeStyle = 'rgba(0,228,168,.34)'; context.stroke();
    fillText('1日暗盘', 78, 397, 33, '#fff', '700');
    fillText(metrics.day1Text, 78, 476, 70, valueColor(metrics.day1), '800');
    fillText(metrics.day1 >= 0 ? '今日暗盘资金净流入' : '今日暗盘资金净流出', 78, 552, 22, '#b6cbd2');
    [['3日暗盘净流入', metrics.day3Text, metrics.day3], ['5日暗盘净流入', metrics.day5Text, metrics.day5]].forEach((item, index) => {
      const y = 350 + index * 123; roundRect(488, y, 208, 108, 15); context.fillStyle = 'rgba(19,28,35,.92)'; context.fill(); context.strokeStyle = 'rgba(255,255,255,.08)'; context.stroke();
      fillText(item[0], 510, y + 31, 18, '#dce3ea'); fillText(item[1], 510, y + 75, 32, valueColor(item[2]), '700');
    });
    fillText('1日暗盘资金截图', 62, 644, 27, '#fff', '700');
    fillText('(单位：万元)', 62, 680, 17, '#a8b4c1');
    const bars = [
      { label: '主力明盘', value: Number(metrics.latest.listed) || 0 },
      { label: '主力暗盘', value: Number(metrics.latest.grey) || 0 },
      { label: '散户流入', value: -(Number(metrics.latest.main) || 0) },
    ];
    const maximum = Math.max(...bars.map((item) => Math.abs(item.value)), 1), zeroY = 826;
    context.strokeStyle = '#89949f'; context.lineWidth = 1; context.beginPath(); context.moveTo(65, zeroY); context.lineTo(685, zeroY); context.stroke();
    bars.forEach((bar, index) => {
      const x = 145 + index * 215, barHeight = Math.max(18, Math.round(Math.abs(bar.value) / maximum * 125));
      context.fillStyle = valueColor(bar.value); roundRect(x - 24, bar.value >= 0 ? zeroY - barHeight : zeroY, 48, barHeight, 5); context.fill();
      fillText(metrics.barTexts[index] || exactAmount(bar.value), x, bar.value >= 0 ? zeroY - barHeight - 25 : zeroY + barHeight + 25, 20, valueColor(bar.value), '700', 'center');
      fillText(bar.label, x, 1015, 21, '#d7dee6', '400', 'center');
    });
    roundRect(34, 1062, 682, 226, 24); context.fillStyle = 'rgba(13,17,24,.94)'; context.fill(); context.strokeStyle = 'rgba(255,57,64,.42)'; context.stroke();
    context.save();
    const chartGlow = context.createRadialGradient(648, 1084, 4, 648, 1084, 108);
    chartGlow.addColorStop(0, 'rgba(255,35,46,.34)'); chartGlow.addColorStop(1, 'rgba(255,35,46,0)');
    context.fillStyle = chartGlow; context.fillRect(520, 1065, 180, 116);
    context.globalAlpha = .25; context.lineWidth = 1;
    [1082, 1112, 1142, 1172].forEach((y) => {
      context.strokeStyle = '#ad4650'; context.beginPath(); context.moveTo(526, y); context.lineTo(696, y); context.stroke();
    });
    [535, 575, 615, 655, 695].forEach((x) => {
      context.strokeStyle = '#71323a'; context.beginPath(); context.moveTo(x, 1072); context.lineTo(x, 1174); context.stroke();
    });
    context.globalAlpha = .9;
    [
      { x: 540, high: 1127, low: 1160, top: 1138, bottom: 1152, color: '#00d7a0' },
      { x: 565, high: 1118, low: 1151, top: 1127, bottom: 1144, color: '#ff3b43' },
      { x: 590, high: 1125, low: 1155, top: 1133, bottom: 1147, color: '#00d7a0' },
      { x: 615, high: 1099, low: 1140, top: 1109, bottom: 1132, color: '#ff3b43' },
      { x: 640, high: 1084, low: 1125, top: 1094, bottom: 1118, color: '#ff3b43' },
      { x: 665, high: 1071, low: 1109, top: 1080, bottom: 1102, color: '#ff3b43' },
    ].forEach((candle) => {
      context.strokeStyle = candle.color; context.lineWidth = 2; context.beginPath(); context.moveTo(candle.x, candle.high); context.lineTo(candle.x, candle.low); context.stroke();
      context.fillStyle = candle.color; roundRect(candle.x - 6, candle.top, 12, Math.max(5, candle.bottom - candle.top), 2); context.fill();
    });
    context.globalAlpha = 1; context.strokeStyle = '#ff343e'; context.lineWidth = 3;
    context.shadowColor = 'rgba(255,35,46,.9)'; context.shadowBlur = 10;
    context.beginPath(); context.moveTo(532, 1152); context.bezierCurveTo(565, 1138, 580, 1147, 603, 1129); context.bezierCurveTo(626, 1110, 651, 1093, 686, 1074); context.stroke();
    context.shadowColor = 'transparent'; context.fillStyle = '#ff343e'; context.beginPath(); context.moveTo(686, 1074); context.lineTo(671, 1077); context.lineTo(681, 1089); context.closePath(); context.fill();
    context.restore();
    const footerTextX = assets.withoutQr ? 64 : 254;
    if (!assets.withoutQr) {
      roundRect(54, 1090, 148, 148, 16); context.fillStyle = '#fff'; context.fill();
      context.drawImage(assets.qrImage, 60, 1096, 136, 136);
      context.strokeStyle = 'rgba(255,255,255,.24)'; context.lineWidth = 1; context.beginPath(); context.moveTo(226, 1092); context.lineTo(226, 1248); context.stroke();
    }
    fillText('搜索“指标仓库”小程序', footerTextX, 1096, 29, '#fff', '800');
    fillText('查看7天暗盘数据', footerTextX, 1139, 21, '#d0d6dd', '600');
    fillText('实时追踪主力资金动向', footerTextX, 1168, 18, '#9faab6');
    const ctaX = assets.withoutQr ? 62 : 250;
    const ctaWidth = assets.withoutQr ? 630 : 442;
    const callToAction = context.createLinearGradient(ctaX, 1190, ctaX + ctaWidth, 1248);
    callToAction.addColorStop(0, '#ff4b50'); callToAction.addColorStop(.45, '#ff3039'); callToAction.addColorStop(1, '#c91422');
    context.save(); context.shadowColor = 'rgba(255,35,47,.68)'; context.shadowBlur = 16; context.shadowOffsetY = 4;
    roundRect(ctaX, 1188, ctaWidth, 62, 17); context.fillStyle = callToAction; context.fill(); context.restore();
    roundRect(ctaX, 1188, ctaWidth, 62, 17); context.strokeStyle = 'rgba(255,150,154,.8)'; context.lineWidth = 1.5; context.stroke();
    const ctaHighlight = context.createLinearGradient(0, 1189, 0, 1210); ctaHighlight.addColorStop(0, 'rgba(255,255,255,.25)'); ctaHighlight.addColorStop(1, 'rgba(255,255,255,0)');
    roundRect(ctaX + 5, 1193, ctaWidth - 10, 23, 12); context.fillStyle = ctaHighlight; context.fill();
    fillText(assets.withoutQr ? '分享暗盘数据，关注“指标仓库”小程序' : '长按识别小程序码，查看个股暗盘数据', ctaX + 20, 1219, 18, '#fff', '600');
    context.beginPath(); context.arc(ctaX + ctaWidth - 26, 1219, 15, 0, Math.PI * 2); context.fillStyle = 'rgba(90,0,7,.24)'; context.fill();
    fillText('›', ctaX + ctaWidth - 25, 1217, 30, '#fff', '600', 'center');
    fillText('数据来自互联网，仅供参考，不构成投资建议', 375, 1310, 16, '#647180', '400', 'center');
  },
});
