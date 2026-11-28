const api = require('../../utils/api');
const store = require('../../utils/store');
const config = require('../../utils/config');
const { showQueryAd, tradingTimeForAd } = require('../../utils/dark-query-ad');
const { historyChart, snapshotDataTime, sessionLabel } = require('../../utils/dark-fund-history');
const { darkFundError } = require('../../utils/dark-fund-error');

function formatQueryTime(timestamp) {
  const date = new Date(Number(timestamp) || 0);
  if (!Number.isFinite(date.getTime()) || !Number(timestamp)) return '—';
  const pad = (value) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).slice(-2)}${pad(date.getMonth() + 1)}${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatOrderDateLabel(timestamp) {
  const date = new Date(Number(timestamp) || 0);
  if (!Number.isFinite(date.getTime()) || !Number(timestamp)) return '日期未知';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function formatExpiryDate(timestamp) {
  const date = new Date(Number(timestamp) || 0);
  if (!Number.isFinite(date.getTime()) || !Number(timestamp)) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function displayStockName(name, initials = '') {
  const chars = Array.from(String(name || '').trim());
  const letters = Array.from(String(initials || ''));
  let chineseCount = 0;
  return chars.map((char, index) => {
    if (!/[\u3400-\u9fff]/u.test(char)) return char;
    chineseCount += 1;
    if (chineseCount <= 2) return char;
    return /^[a-z]$/i.test(letters[index] || '') ? letters[index].toUpperCase() : char;
  }).join('');
}

function marketStockCode(code) {
  const value = String(code || '').replace(/^(sh|sz)/i, '');
  return `${/^[569]/.test(value) ? 'sh' : 'sz'}${value}`;
}

function stockExchangeBadge(code) {
  return /^[569]/.test(String(code || '')) ? '沪' : '深';
}

function rankingAmountUnit(values) {
  const max = Math.max(0, ...(Array.isArray(values) ? values : [values])
    .map((value) => Math.abs(Number(value) || 0)));
  return max >= 100000000
    ? { divisor: 100000000, suffix: '亿', digits: 2 }
    : { divisor: 10000, suffix: '万', digits: 1 };
}

function formatRankingAmount(value, sharedUnit) {
  const number = Number(value) || 0;
  const unit = sharedUnit || rankingAmountUnit(number);
  const amount = number / unit.divisor;
  return `${amount > 0 ? '+' : ''}${amount.toFixed(unit.digits)}${unit.suffix}`;
}

function darkFundFailure(error, mode = 'close') {
  const message = darkFundError(error);
  const statusCode = Number(error && error.statusCode) || 0;
  if (/次数|额度|用完|余额不足/.test(message)) {
    return { title: '额度不足', content: message, short: '额度不足' };
  }
  if (mode === 'close') {
    return { title: '查询失败', content: message, short: '查询失败' };
  }
  if (mode === 'intraday' && (statusCode >= 500 || !message || /采集|Windows|collector|ECONN|dispatch|连接|超时/i.test(message))) {
    return { title: '查询失败', content: message, short: '查询失败' };
  }
  return { title: '查询失败', content: message || '接口异常，请稍后再试', short: '查询失败' };
}

Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: {
    tab: 'query',
    rankingOnly: false,
    rankingEnabled: true,
    stockCode: '',
    stockSearchText: '',
    stockSuggestions: [],
    stockSuggestion: null,
    stockExchangeBadge: '',
    stockLookupLoading: false,
    stockLookupError: '',
    tradeDate: '',
    compactTradeDate: '',
    remaining: 0,
    ordinaryTrialRemaining: 0,
    expiringRemaining: 0,
    permanentRemaining: 0,
    quotaExpiryText: '',
    serviceExpireText: '',
    closeQueryExpanded: false,
    closeQueryButtonText: '查询资金流向',
    closeMonthlyActive: false,
    closeDailyLimit: 99,
    closeMonthlyExpiryText: '',
    goldActive: false,
    goldExpiryText: '',
    goldDarkFundAvailable: false,
    darkFundEnabled: false,
    purchasing: false,
    decisionPioneerEnabled: false,
    intradayQueueAhead: 0,
    intradayWaitText: '0秒',
    closeQueueAhead: 0,
    closeWaitText: '0秒',
    queryAdUnitId: /^adunit-/i.test(String(config.darkFundsQueryAdUnitId || ''))
      ? String(config.darkFundsQueryAdUnitId)
      : '',
    queryAdLoadFailed: false,
    dateLoading: true,
    historyLoading: false,
    orders: [],
    watchlist: [],
    watchlistLimit: 100,
    watchlistLoading: false,
    watchlistError: '',
    watchlistRefreshingCode: '',
    orderGroups: [],
    historyPage: 1,
    historyTotalPages: 1,
    historyTotal: 0,
    historyBadge: 0,
    rankingLoading: false,
    rankingEmpty: true,
    ranking: { inflow: [], outflow: [] },
    rankingDirectionTab: 'inflow',
    rankingItems: [],
    expandedRankingKey: '',
    isOfficial: false,
    querying: false,
    serviceQrVisible: false,
    serviceQrTitle: '',
    serviceQrDescription: '',
    serviceQrImage: '',
    topupVisible: false,
    selectedTopupSku: 'dark_fund_10',
    topupSkus: [
      { sku: 'dark_fund_10', times: 10, price: '1元', unitPrice: '0.10元/次' },
      { sku: 'dark_fund_week', label: '7天', price: '14元', unitPrice: '普通查询不限次', days: 7 },
      { sku: 'dark_fund_month', label: '包月（30天）', price: '29.9元', unitPrice: '普通查询\n含30天金手指', days: 30, badge: '最划算' },
    ],
  },
  onLoad(options) {
    if (!store.isLogin()) return wx.redirectTo({ url: '/pages/login/login' });
    const user = store.getUser();
    const requestedTab = String(options && options.tab || '');
    const tab = ['ranking', 'history', 'watchlist'].includes(requestedTab) ? requestedTab : 'query';
    const rankingOnly = tab === 'ranking';
    const cachedSettings = api.getCachedAppSettings() || {};
    const rankingEnabled = !rankingOnly || cachedSettings.darkFundRankingEnabled === true;
    this.setData({
      tab,
      rankingOnly,
      rankingEnabled,
      isOfficial: user && user.official === true,
      darkFundEnabled: user && user.darkFundEnabled === true,
    });
    if (rankingOnly) wx.setNavigationBarTitle({ title: '暗盘榜' });
    this._reviewModePromise = api.getAppSettings().then((settings) => {
      if (settings && settings.reviewModeEnabled === true) {
        this._reviewBlocked = true;
        wx.showModal({
          title: '提示',
          content: '功能暂未开放',
          showCancel: false,
          success: () => wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) }),
        });
        return true;
      }
      const id = String((settings && settings.darkFundsQueryAdUnitId) || config.darkFundsQueryAdUnitId || '');
      this.setData({
        queryAdUnitId: /^adunit-/i.test(id) ? id : '',
        queryAdLoadFailed: false,
        rankingEnabled: !rankingOnly || !!(settings && settings.darkFundRankingEnabled === true),
      });
      return false;
    });
  },
  onShow() {
    if (!store.isLogin()) return;
    return (this._reviewModePromise || api.getAppSettings().then((settings) => settings && settings.reviewModeEnabled === true)).then((blocked) => {
      if (blocked || this._reviewBlocked) return null;
      if (this.data.rankingOnly) {
        return this.data.rankingEnabled ? this.loadRanking() : null;
      }
      return store.syncMe().then((user) => {
        if (!user) return null;
        this.setData({
          isOfficial: user && user.official === true,
          darkFundEnabled: user && user.darkFundEnabled === true,
        });
        if (this.data.tab === 'watchlist') return Promise.all([this.loadTradeDate(), this.loadWatchlist()]);
        return Promise.all([this.loadTradeDate(), this.loadOrders(true)]);
      });
    });
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (this.data.rankingOnly || !['query', 'history', 'watchlist'].includes(tab)) return;
    if (tab === this.data.tab) return;
    this.setData({ tab });
    if (tab === 'history') this.loadOrders(false, 1);
    if (tab === 'watchlist') this.loadWatchlist();
    if (tab === 'ranking') this.loadRanking();
  },
  loadWatchlist() {
    if (this.data.watchlistLoading) return Promise.resolve();
    this.setData({ watchlistLoading: true, watchlistError: '' });
    return api.getStockWatchlist().then(({ list, limit }) => {
      if (this._queryPageUnloaded) return;
      const watchlist = (list || []).map((item) => {
        const row = item.tradeDate ? historyChart({ days: [item] })[0] : null;
        const signal = item.gsDays && item.gsDays.length ? historyChart({ days: item.gsDays }).pop() : row;
        const session = sessionLabel(item);
        const time = row && snapshotDataTime(item).match(/\d{2}:\d{2}$/);
        return {
          ...item,
          displayCode: marketStockCode(item.stockCode),
          dateLabel: row ? [item.tradeDate, session].filter(Boolean).join(' ') + (time ? ' · ' + time[0] : '') : '暂无查询结果',
          mainText: row && row.mainText || '—',
          listedText: row && row.metrics.find((metric) => metric.key === 'listed').text || '—',
          greyText: row && row.metrics.find((metric) => metric.key === 'grey').text || '—',
          gsLabel: signal && signal.gsBadge ? signal.gsText + (signal.gsChanged ? ' 信号' : ' 区间') : '',
          gsDate: signal && signal.gsBadge ? signal.date : '',
          gsClass: signal && signal.gsClass || '',
        };
      });
      this.setData({ watchlist, watchlistLimit: Number(limit) || 100 });
    }).catch((error) => {
      if (!this._queryPageUnloaded) this.setData({ watchlistError: darkFundError(error, '自选股加载失败') });
    }).finally(() => {
      if (!this._queryPageUnloaded) this.setData({ watchlistLoading: false });
    });
  },
  openWatchedStock(event) {
    const code = event.currentTarget.dataset.code;
    const item = this.data.watchlist.find((stock) => stock.stockCode === code);
    if (!item || !item.tradeDate) return wx.showToast({ title: '暂无数据，请先刷新这只股票', icon: 'none' });
    wx.navigateTo({ url: '/pages/dark-funds-result/dark-funds-result?watch=' + encodeURIComponent(code) });
  },
  async refreshWatchedStock(event) {
    const code = event.currentTarget.dataset.code;
    if (this.data.watchlistRefreshingCode || this.data.purchasing || this.data.querying || this._queryAdPending) return;
    if (!this.data.watchlist.some((item) => item.stockCode === code)) return;
    this.setData({ watchlistRefreshingCode: code });
    try {
      await this.queryWithRewardedAd(code, 'close', 'watchlist');
    } finally {
      if (!this._queryPageUnloaded) this.setData({ watchlistRefreshingCode: '' });
    }
  },
  loadRanking() {
    if (!this.data.rankingEnabled) return Promise.resolve();
    if(!this._rankingAdRequested) {
      this._rankingAdRequested=true;
      api.getAppSettings().then(settings=>{
        if(this._queryPageUnloaded || this.data.tab!=='ranking')return;
        const id=settings.darkFundsRankingInterstitialAdUnitId || config.darkFundsRankingInterstitialAdUnitId;
        this._rankingAd=showQueryAd(wx,String(id || ''),'interstitial');
        this._rankingAd.promise.catch(()=>{});
      }).catch(()=>{});
    }
    if (this._rankingRequesting) return Promise.resolve();
    this._rankingRequesting = true;
    this.setData({ rankingLoading: true });
    return api.getDarkFundRanking()
      .then((result) => {
        const displayed = result;
        if (!displayed || displayed.empty) return this.setData({
          rankingEmpty: true,
          ranking: { inflow: [], outflow: [] },
          rankingItems: [],
          expandedRankingKey: '',
        });
        const decorate = (item, side) => this.decorateRankingItem(item, side);
        const ranking = {
          ...displayed,
          inflow: (displayed.inflow || []).map((item) => decorate(item, 'inflow')),
          outflow: (displayed.outflow || []).map((item) => decorate(item, 'outflow')),
        };
        const rankingItems = ranking[this.data.rankingDirectionTab] || [];
        this.setData({
          rankingEmpty: false,
          ranking,
          rankingItems,
          expandedRankingKey: rankingItems.length ? rankingItems[0].expandKey : '',
        });
      })
      .catch(() => {
        this.setData({
          rankingEmpty: true,
          ranking: { inflow: [], outflow: [] },
          rankingItems: [],
          expandedRankingKey: '',
        });
      })
      .finally(() => {
        this._rankingRequesting = false;
        this.setData({ rankingLoading: false });
      });
  },
  decorateRankingItem(item, side) {
    const grey = Number(item.grey);
    const listed = Number(item.listed);
    const main = Number.isFinite(Number(item.main)) ? Number(item.main) : grey + listed;
    const retail = Number.isFinite(Number(item.retail)) ? Number(item.retail) : -main;
    const values = [listed, grey, retail].map((value) => (Number.isFinite(value) ? value : 0));
    // 同一只股票的列表、汇总与柱状图必须共用单位，避免临界值附近同时出现“万”和“亿”。
    const displayUnit = rankingAmountUnit([grey, listed, main, retail]);
    const max = Math.max(1, ...values.map((value) => Math.abs(value)));
    const labels = ['主力明盘', '主力暗盘', '散户流入'];
    return {
      ...item,
      expandKey: `${side}:${item.stockCode}`,
      marketStockCode: marketStockCode(item.stockCode),
      changeText: Number.isFinite(Number(item.changePercent)) ? `${Number(item.changePercent) > 0 ? '+' : ''}${Number(item.changePercent).toFixed(2)}%` : '—',
      greyText: Number.isFinite(grey) ? formatRankingAmount(grey, displayUnit) : '—',
      listedText: Number.isFinite(listed) ? formatRankingAmount(listed, displayUnit) : '—',
      mainText: Number.isFinite(main) ? formatRankingAmount(main, displayUnit) : '—',
      retailText: Number.isFinite(retail) ? formatRankingAmount(retail, displayUnit) : '—',
      snapshotBars: values.map((value, index) => ({
        label: labels[index],
        text: formatRankingAmount(value, displayUnit),
        positive: value >= 0,
        height: Math.max(18, Math.round(Math.abs(value) / max * 100)),
      })),
    };
  },
  toggleRankingSnapshot(e) {
    const key = String(e.currentTarget.dataset.key || '');
    this.setData({ expandedRankingKey: this.data.expandedRankingKey === key ? '' : key });
  },
  switchRankingDirection(e) {
    const tab = String(e.currentTarget.dataset.tab || '');
    if (!['inflow', 'outflow'].includes(tab) || tab === this.data.rankingDirectionTab) return;
    const rankingItems = this.data.ranking[tab] || [];
    this.setData({
      rankingDirectionTab: tab,
      rankingItems,
      expandedRankingKey: rankingItems.length ? rankingItems[0].expandKey : '',
    });
  },
  openRankingResult(e) {
    const stockCode = String(e.currentTarget.dataset.code || '');
    if (!/^\d{6}$/.test(stockCode)) return;
    wx.navigateTo({ url: `/pages/dark-funds-result/dark-funds-result?ranking=${stockCode}` });
  },
  shareRankingResult(e) {
    const stockCode = String(e.currentTarget.dataset.code || '');
    if (!/^\d{6}$/.test(stockCode)) return;
    wx.navigateTo({ url: `/pages/dark-funds-result/dark-funds-result?ranking=${stockCode}&poster=qr` });
  },
  loadTradeDate() {
    this.setData({ dateLoading: true });
    return api.getDarkFundTradeDate()
      .then((result) => {
        const queue = result.queue || {};
        const intraday = queue.intraday || {};
        const close = queue.close || {};
        const waitText = (seconds) => `${Number(seconds) || 0}秒`;
        const serviceExpireText = formatExpiryDate(result && result.serviceExpireAt);
        const remaining = Math.max(0, Number(result && result.remaining) || 0);
        const closeQueryButtonText = remaining > 0
          ? `查询资金流向（剩余${remaining}次）`
          : '查询资金流向';
        this.setData({
          tradeDate: result.tradeDate,
          compactTradeDate: result.compactTradeDate,
          intradayQueueAhead: Math.max(0, Number(intraday.ahead) || 0),
          intradayWaitText: waitText(intraday.estimatedWaitSeconds),
          closeQueueAhead: Math.max(0, Number(close.ahead) || 0),
          closeWaitText: waitText(close.estimatedWaitSeconds),
          serviceExpireText,
          closeQueryExpanded: !!(serviceExpireText || remaining),
          closeQueryButtonText,
          ...this.quotaData(result),
        });
      })
      .catch(() => wx.showToast({ title: '交易日获取失败', icon: 'none' }))
      .finally(() => this.setData({ dateLoading: false }));
  },
  onCodeInput(e) {
    const text=String(e.detail.value || '').trim().slice(0,30);
    const sequence=(this._stockLookupSequence || 0)+1;
    this._stockLookupSequence=sequence;
    clearTimeout(this._stockSearchTimer);
    this.setData({stockSearchText:text,stockCode:'',stockSuggestion:null,stockSuggestions:[],stockLookupError:'',stockLookupLoading:!!text});
    if(!text)return;
    this._stockSearchTimer=setTimeout(()=>{
      api.searchStocks(text).then(result=>{
        if(sequence!==this._stockLookupSequence || this._queryPageUnloaded)return;
        const list=(result && result.list)||[];
        const exact=/^\d{6}$/.test(text)?list.find(row=>row.stockCode===text):null;
        this.setData({stockSuggestions:exact?[]:list,stockSuggestion:exact,stockCode:exact?exact.stockCode:'',stockExchangeBadge:exact?stockExchangeBadge(exact.stockCode):'',stockLookupError:list.length?'':'未找到匹配股票，请换名称、代码或首字母'});
      }).catch(error=>{
        if(sequence===this._stockLookupSequence && !this._queryPageUnloaded)this.setData({stockLookupError:this.errorText(error)});
      }).finally(()=>{
        if(sequence===this._stockLookupSequence && !this._queryPageUnloaded)this.setData({stockLookupLoading:false});
      });
    },300);
  },
  selectStock(e) {
    const row=this.data.stockSuggestions.find(item=>item.stockCode===String(e.currentTarget.dataset.code));
    if(!row)return;
    this.setData({stockCode:row.stockCode,stockSearchText:row.stockCode,stockSuggestion:row,stockExchangeBadge:stockExchangeBadge(row.stockCode),stockSuggestions:[],stockLookupError:''});
  },
  prepareIntradayQuery() {
    return this.prepareQuery('intraday');
  },
  prepareCloseQuery() {
    return this.prepareQuery('close');
  },
  prepareGoldQuery() {
    return this.prepareQuery('gold');
  },
  prepareQuery(mode) {
    if (this._queryAdPending || this.data.querying) return;
    const stockCode = String(this.data.stockCode || '').trim();
    const queryMode = mode === 'intraday' ? 'intraday' : (mode === 'gold' ? 'gold' : 'close');
    const source = queryMode === 'intraday' ? 'collector' : 'web';
    const hasQueryEntitlement = queryMode === 'gold'
      ? this.data.goldActive && this.data.goldDarkFundAvailable
      : (Number(this.data.remaining) - (queryMode === 'intraday' ? Number(this.data.ordinaryTrialRemaining || 0) : 0) > 0 || (queryMode === 'close' && this.data.closeMonthlyActive));
    if (!/^\d{6}$/.test(stockCode)) return wx.showModal({ title: '无法查询', content: '请输入股票代码、中文名称或拼音首字母，并选择匹配股票', showCancel: false });
    if (/^(4|8|92)/.test(stockCode)) return wx.showToast({ title: '系统繁忙', icon: 'none' });
    if (this.data.stockLookupLoading) return wx.showToast({ title: '正在确认股票信息', icon: 'none' });
    if (!this.data.stockSuggestion || this.data.stockSuggestion.stockCode !== stockCode) {
      return wx.showToast({ title: this.data.stockLookupError || '请先确认股票代码', icon: 'none' });
    }
    if (!this.data.compactTradeDate) return wx.showToast({ title: '交易日期接口异常', icon: 'none' });
    if (!hasQueryEntitlement) {
      if (queryMode === 'gold') {
        return wx.showModal({
          title: this.data.goldActive ? '今日权益已使用' : '金手指会员专享',
          content: this.data.goldActive ? '金手指会员每天可查一次暗盘，明天可再次使用。' : '请先开通有效期内的金手指会员。',
          showCancel: false,
        });
      }
      return this.purchaseRequiredQuota();
    }
    const stockName = String(this.data.stockSuggestion.stockName || '').trim();
    const content = `是否查询${stockCode}${stockName ? ` ${stockName}` : ''}的暗盘资金流向。`;
    wx.showModal({
      title: '确认查询',
      content,
      confirmText: '确定',
      success: (result) => {
        if (!result.confirm) return;
        return this.queryWithRewardedAd(stockCode, queryMode, source);
      },
    });
  },
  async queryWithRewardedAd(stockCode, queryMode, source) {
    if (this._queryAdPending || this.data.querying || this._queryPageUnloaded) return;
    this._queryAdPending = true;
    try {
      const [trade, settings] = await Promise.all([api.getDarkFundTradeDate(), api.getAppSettings()]);
      if (this._queryPageUnloaded) return;
      const trading = tradingTimeForAd(trade);
      const useRewarded = queryMode === 'gold' && trading === false;
      if ((!useRewarded && (queryMode !== 'gold' || trading === true)) || (useRewarded && settings.rewardedAdEnabled !== false)) {
        const id = useRewarded
          ? (settings.goldRewardedVideoAdUnitId || config.goldRewardedVideoAdUnitId || settings.rewardedVideoAdUnitId)
          : (settings.darkFundsCloseInterstitialAdUnitId || config.darkFundsCloseInterstitialAdUnitId);
        this._queryAd = showQueryAd(wx, String(id || ''), useRewarded ? 'rewarded' : 'interstitial');
        const allowed = await this._queryAd.promise;
        this._queryAd = null;
        if (this._queryPageUnloaded) return;
        if (!allowed) return wx.showToast({title:'请完整观看广告后查询',icon:'none'});
      }
      return this.query(stockCode, queryMode, source, true);
    } catch (error) {
      if (!this._queryPageUnloaded) wx.showModal({title:'无法查询',content:(error.data && error.data.error) || error.message || '交易时段检查失败，请稍后重试',showCancel:false});
    } finally { this._queryAdPending = false; }
  },
  query(stockCode, queryMode, source, skipResultAd = false) {
    if (this.data.querying) return;
    this.setData({ querying: true });
    wx.showLoading({ title: '提交中', mask: true });
    const requestId = this.queryRequestId(stockCode, queryMode, source);
    const watchlistRefresh = source === 'watchlist';
    const submission = watchlistRefresh
      ? api.refreshWatchedStock(stockCode, requestId)
      : api.createDarkFundOrder(stockCode, requestId, queryMode, source);
    submission
      .then((order) => {
        wx.hideLoading();
        if (!order || !order.orderId) throw new Error('工单提交失败');
        this.setData({ ...this.quotaData(order) });
        this.clearQueryRequestId(requestId);
        if (watchlistRefresh) {
          return this.loadWatchlist().then(() => wx.showToast({ title: '资金流向已刷新', icon: 'success' }));
        }
        this.loadOrders(true, 1);
        if (order.ready && order.resultType === 'close_snapshot') {
          return wx.navigateTo({ url: `/pages/dark-funds-result/dark-funds-result?id=${encodeURIComponent(order.orderId)}${skipResultAd ? '&skipAd=1' : ''}` });
        }
        wx.showModal({ title: order.ready ? '查询完成' : '已提交', content: order.ready ? '资金数据已生成，请在工单列表查看' : '工单处理中，请到工单列表查看状态', showCancel: false });
      })
      .catch((error) => {
        wx.hideLoading();
        const status = Number(error && error.statusCode);
        if (status >= 400 && status < 500 && !(watchlistRefresh && status === 409)) this.clearQueryRequestId(requestId);
        const failure = darkFundFailure(error, queryMode);
        wx.showModal({ title: failure.title, content: failure.content, showCancel: false });
      })
      .finally(() => this.setData({ querying: false }));
  },
  loadOrders(silent, page = this.data.historyPage || 1) {
    if (this._ordersRequesting) return Promise.resolve();
    this._ordersRequesting = true;
    if (!silent) this.setData({ historyLoading: true });
    return api.getDarkFundOrders(page)
      .then((result) => {
        const rows = Array.isArray(result) ? result : ((result && result.list) || []);
        const normalized = rows.map((item) => {
          const ready = item.ready === true || item.status === 'READY' || item.status === 'SUCCESS';
          const failed = item.status === 'FAILED' || item.status === 'DISPATCH_FAILED';
          return {
            ...item,
            ready,
            failed,
            stockDisplayName: item.stockName || item.stockDisplayName || '',
            marketStockCode: marketStockCode(item.stockCode),
            queryTimeText: formatQueryTime(item.createdAt),
            statusText: ready ? '查看资金快照' : (failed ? darkFundFailure({ message: item.error }, item.queryMode).short : '处理中'),
          };
        });
        const unread = Array.isArray(result)
          ? normalized.filter((item) => item.ready && item.unread).length
          : Number(result && result.unread) || 0;
        const orderGroups = [];
        normalized.forEach((order) => {
          const label = formatOrderDateLabel(order.createdAt);
          let group = orderGroups[orderGroups.length - 1];
          if (!group || group.label !== label) {
            group = { label, orders: [] };
            orderGroups.push(group);
          }
          group.orders.push(order);
        });
        this.setData({
          orders: normalized,
          orderGroups,
          historyBadge: Math.min(99, unread),
          historyPage: Array.isArray(result) ? 1 : (Number(result && result.page) || 1),
          historyTotalPages: Array.isArray(result) ? 1 : (Number(result && result.totalPages) || 1),
          historyTotal: Array.isArray(result) ? normalized.length : (Number(result && result.total) || 0),
        });
      })
      .catch(() => { if (!silent) wx.showToast({ title: '订单加载失败', icon: 'none' }); })
      .finally(() => {
        this._ordersRequesting = false;
        if (!silent) this.setData({ historyLoading: false });
      });
  },
  changeHistoryPage(e) {
    const page = Number(e.currentTarget.dataset.page);
    if (!Number.isInteger(page) || page < 1 || page > this.data.historyTotalPages || page === this.data.historyPage) return;
    this.loadOrders(false, page);
  },
  refreshOrders() {
    if (this.data.historyLoading) return;
    const now = Date.now();
    const key = 'dark_fund_history_refresh_times';
    let refreshTimes = [];
    try {
      const saved = wx.getStorageSync(key);
      refreshTimes = (Array.isArray(saved) ? saved : []).filter((time) => now - Number(time) < 60 * 1000);
    } catch (error) {}
    if (refreshTimes.length >= 2) {
      return wx.showToast({ title: '请稍后再试', icon: 'none' });
    }
    refreshTimes.push(now);
    try { wx.setStorageSync(key, refreshTimes); } catch (error) {}
    this.loadOrders(false, 1)
      .then(() => wx.showToast({ title: '订单已刷新', icon: 'success', duration: 1000 }));
  },
  onPullDownRefresh() {
    if (this.data.tab === 'watchlist') {
      return this.loadWatchlist().finally(() => wx.stopPullDownRefresh());
    }
    if (this.data.rankingOnly) {
      const request = this.data.rankingEnabled ? this.loadRanking() : Promise.resolve();
      return request.finally(() => wx.stopPullDownRefresh());
    }
    Promise.all([
      this.loadTradeDate(),
      this.loadOrders(true, this.data.tab === 'history' ? this.data.historyPage : 1),
      this.data.tab === 'ranking' ? this.loadRanking() : Promise.resolve(),
    ])
      .finally(() => wx.stopPullDownRefresh());
  },
  openOrder(e) {
    const order = this.data.orders.find((item) => item.id === e.currentTarget.dataset.id);
    if (!order || !order.ready) {
      if (order && order.failed) {
        const failure = darkFundFailure({ message: order.error }, order.queryMode);
        return wx.showModal({ title: failure.title, content: failure.content, showCancel: false });
      }
      return wx.showToast({ title: '处理中，请稍后刷新', icon: 'none' });
    }
    api.getDarkFundOrder(order.id)
      .then((readyOrder) => {
        if (!readyOrder) throw new Error('查询结果不存在');
        this.setData({ historyBadge: Math.max(0, this.data.historyBadge - (order.unread ? 1 : 0)) });
        if (readyOrder.resultType === 'close_snapshot' && readyOrder.snapshot) {
          return new Promise((resolve, reject) => wx.navigateTo({
            url: `/pages/dark-funds-result/dark-funds-result?id=${encodeURIComponent(readyOrder.id)}`,
            success: resolve,
            fail: reject,
          }));
        }
        if (!readyOrder.noteId) throw new Error('查询结果不存在');
        return new Promise((resolve, reject) => wx.navigateTo({
          url: `/pages/detail/detail?id=${encodeURIComponent(readyOrder.noteId)}`,
          success: resolve,
          fail: reject,
        }));
      })
      .catch((error) => wx.showModal({ title: '加载失败', content: this.errorText(error), showCancel: false }));
  },
  queryRequestId(stockCode, queryMode, source) {
    const key = 'dark_fund_pending_request';
    const now = Date.now();
    let saved = null;
    try { saved = wx.getStorageSync(key); } catch (error) {}
    if (saved && saved.stockCode === stockCode && saved.tradeDate === this.data.tradeDate && saved.queryMode === queryMode && saved.source === source && now - Number(saved.createdAt) < 10 * 60 * 1000) {
      return saved.requestId;
    }
    const requestId = `df_${now}_${Math.random().toString(36).slice(2, 12)}`;
    try { wx.setStorageSync(key, { requestId, stockCode, tradeDate: this.data.tradeDate, queryMode, source, createdAt: now }); } catch (error) {}
    return requestId;
  },
  clearQueryRequestId(requestId) {
    try {
      const saved = wx.getStorageSync('dark_fund_pending_request');
      if (saved && saved.requestId === requestId) wx.removeStorageSync('dark_fund_pending_request');
    } catch (error) {}
  },
  quotaData(result) {
    return {
      remaining: Number(result && result.remaining) || 0,
      ordinaryTrialRemaining: Number(result && result.ordinaryTrialRemaining) || 0,
      expiringRemaining: Number(result && result.expiringRemaining) || 0,
      permanentRemaining: Number(result && result.permanentRemaining) || 0,
      quotaExpiryText: formatExpiryDate(result && result.quotaExpiresAt),
      closeMonthlyActive: result && result.closeMonthlyActive === true,
      closeDailyLimit: result && result.closeDailyLimit === 0 ? 0 : 99,
      closeMonthlyExpiryText: formatExpiryDate(result && result.closeMonthlyExpireAt),
      goldActive: result && result.goldActive === true,
      goldExpiryText: formatExpiryDate(result && result.goldExpireAt),
      goldDarkFundAvailable: result && result.goldDarkFundAvailable === true,
      decisionPioneerEnabled: result && result.decisionPioneerEnabled === true,
      darkFundEnabled: result && result.darkFundEnabled === true,
    };
  },
  purchaseRequiredQuota() {
    if (this.data.purchasing) return Promise.resolve();
    if (!store.isLogin()) return wx.navigateTo({ url: '/pages/login/login' });
    this.setData({ purchasing: true });
    let orderId = '';
    wx.showLoading({ title: '创建订单', mask: true });
    return api.createDarkFundTopupOrder('dark_fund_10')
      .then((order) => {
        wx.hideLoading();
        orderId = String(order && order.orderId || '');
        if (!orderId || !order.payment) throw new Error('支付订单创建失败');
        return new Promise((resolve, reject) => wx.requestPayment({
          ...order.payment,
          success: resolve,
          fail: reject,
        }));
      })
      .then(() => {
        if (!orderId) return null;
        wx.showLoading({ title: '确认到账', mask: true });
        return api.getDarkFundTopupOrder(orderId);
      })
      .then((result) => {
        if (!orderId) return;
        wx.hideLoading();
        if (!result || result.status !== 'SUCCESS') {
          return wx.showModal({ title: '支付处理中', content: '支付结果正在确认，请稍后重新进入页面查看次数。', showCancel: false });
        }
        if (result.user) store.setUser(result.user);
        this.setData({ ...this.quotaData(result) });
        return this.loadTradeDate().then(() => wx.showToast({ title: `已到账${result.creditedQuota || 10}次`, icon: 'success' }));
      })
      .catch((error) => {
        wx.hideLoading();
        const message = this.errorText(error);
        if (/cancel/i.test(message) || /取消/.test(message)) return;
        wx.showModal({ title: '支付失败', content: message || '请稍后再试', showCancel: false });
      })
      .finally(() => this.setData({ purchasing: false }));
  },
  openTopupModal() {
    if (!store.isLogin()) return wx.navigateTo({ url: '/pages/login/login' });
    this.setData({ topupVisible: true });
  },
  closeTopupModal() {
    if (!this.data.purchasing) this.setData({ topupVisible: false });
  },
  selectTopupSku(e) {
    if (this.data.purchasing) return;
    const sku = String(e.currentTarget.dataset.sku || '');
    if (this.data.topupSkus.some((item) => item.sku === sku)) this.setData({ selectedTopupSku: sku });
  },
  purchaseTopup() {
    if (this.data.purchasing) return;
    const product = this.data.topupSkus.find((item) => item.sku === this.data.selectedTopupSku);
    if (!product) return wx.showToast({ title: '请选择加油包', icon: 'none' });
    this.setData({ purchasing: true });
    let orderId = '';
    wx.showLoading({ title: '创建订单', mask: true });
    api.createDarkFundTopupOrder(product.sku)
      .then((order) => {
        wx.hideLoading();
        orderId = String(order && order.orderId || '');
        if (!orderId || !order.payment) throw new Error('支付订单创建失败');
        return new Promise((resolve, reject) => wx.requestPayment({
          ...order.payment,
          success: resolve,
          fail: reject,
        }));
      })
      .then(() => {
        wx.showLoading({ title: '确认到账', mask: true });
        return api.getDarkFundTopupOrder(orderId);
      })
      .then((result) => {
        wx.hideLoading();
        if (!result || result.status !== 'SUCCESS') {
          return wx.showModal({ title: '支付处理中', content: '支付结果正在确认，请稍后重新进入页面查看次数。', showCancel: false });
        }
        if (result.user) store.setUser(result.user);
        this.setData({ topupVisible: false, ...this.quotaData(result) });
        return this.loadTradeDate().then(() => wx.showToast({ title: product.days ? `${product.days}天套餐已开通` : `已到账${result.creditedQuota || product.times}次`, icon: 'success' }));
      })
      .catch((error) => {
        wx.hideLoading();
        const message = this.errorText(error);
        if (/cancel/i.test(message) || /取消/.test(message)) return;
        wx.showModal({ title: '支付失败', content: message || '请稍后再试', showCancel: false });
      })
      .finally(() => this.setData({ purchasing: false }));
  },
  openTopupEnterpriseWechat() {
    if (this.data.purchasing) return;
    this.setData({ topupVisible: false });
    this.openEnterpriseWechat();
  },
  onUnload() {
    clearTimeout(this._stockSearchTimer);
    this._stockLookupSequence=(this._stockLookupSequence || 0)+1;
    if(this._rankingAd)this._rankingAd.cancel();
    this._queryPageUnloaded = true;
    if (this._queryAd) this._queryAd.cancel();
    if (this.closeInterstitialAd && this.closeInterstitialAd.destroy) this.closeInterstitialAd.destroy();
    this.closeInterstitialAd = null;
  },
  onQueryAdError() {
    this.setData({ queryAdLoadFailed: true });
  },
  openEnterpriseWechat() {
    this.setData({
      serviceQrVisible: true,
      serviceQrTitle: '企业微信',
      serviceQrDescription: '长按或扫码添加企业微信，购买更优惠',
      serviceQrImage: '/images/enterprise-wechat.jpg',
    });
  },
  closeServiceQr() {
    this.setData({ serviceQrVisible: false });
  },
  previewServiceQr() {
    const image = this.data.serviceQrImage;
    if (image) wx.previewImage({ current: image, urls: [image] });
  },
  noop() {},
  errorText(error) {
    const message = (error && (error.errMsg || (error.data && error.data.error) || error.message)) || '';
    return /require\s*:?\s*ok/i.test(String(message)) ? '请稍后再试' : (message || '请稍后再试');
  },
});
