// utils/api.js
// 小程序接口层：生产环境连接真实后端，mock 仅作为显式关闭远程模式时的开发数据。

const data = require('../mock/data');
const store = require('./store');
const config = require('./config');
const { preloadNoteImages } = require('./note-image-preload');

const SERVICE_RETRY_MS = 10 * 1000;
const inFlightReads = new Map();
let serviceUnavailableUntil = 0;
let serviceFailureReported = false;

function delay(result, ms = 300) {
  return new Promise((resolve) => setTimeout(() => resolve(result), ms));
}

function remote() {
  return !!config.useRemote;
}

function resourceOptionsOf(note) {
  if (!note) return [];
  const options = [];
  const legacy = String(note.courseUrl || '').trim();
  const baiduUrl = String(note.baiduUrl || (!/quark\.cn/i.test(legacy) ? legacy : '')).trim();
  const quarkUrl = String(note.quarkUrl || (/quark\.cn/i.test(legacy) ? legacy : '')).trim();
  if (baiduUrl) options.push({ provider: 'baidu', name: '百度网盘', url: baiduUrl });
  if (quarkUrl) options.push({ provider: 'quark', name: '夸克网盘', url: quarkUrl });
  return options;
}

function unavailableError() {
  const error = new Error('服务暂时不可用');
  error.code = 'REMOTE_UNAVAILABLE';
  error.statusCode = 503;
  return error;
}

function transientStatus(statusCode) {
  return statusCode === 502 || statusCode === 503 || statusCode === 504;
}

function reportServiceFailure() {
  serviceUnavailableUntil = Date.now() + SERVICE_RETRY_MS;
  if (serviceFailureReported) return;
  serviceFailureReported = true;
  console.warn('[API] 后端暂时不可用，已暂停重复请求');
}

function clearServiceFailure() {
  serviceUnavailableUntil = 0;
  serviceFailureReported = false;
}

// 通用请求封装（支持鉴权 token）。相同 GET 请求复用结果；服务端 502 时短暂熔断，避免开发者工具被错误日志拖死。
function request(method, path, { data, auth, timeout = 10000 } = {}) {
  if (Date.now() < serviceUnavailableUntil) return Promise.reject(unavailableError());

  const requestKey = method === 'GET'
    ? [path, auth ? store.getToken && store.getToken() : '', JSON.stringify(data || {})].join(':')
    : '';
  if (requestKey && inFlightReads.has(requestKey)) return inFlightReads.get(requestKey);

  let task;
  let completed = false;
  const clearInFlight = () => {
    completed = true;
    if (requestKey && task && inFlightReads.get(requestKey) === task) inFlightReads.delete(requestKey);
  };
  task = new Promise((resolve, reject) => {
    const header = { 'Content-Type': 'application/json' };
    if (auth && store.getToken && store.getToken()) {
      header.Authorization = 'Bearer ' + store.getToken();
    }
    wx.request({
      url: config.baseUrl + path,
      method,
      data: data || {},
      header,
      timeout,
      success: (r) => {
        clearInFlight();
        if (r.statusCode >= 200 && r.statusCode < 300) {
          clearServiceFailure();
          resolve(r.data);
        }
        else {
          if (auth && r.statusCode === 401 && store.logout) store.logout();
          if (transientStatus(r.statusCode)) reportServiceFailure();
          else console.error('[API]', method, path, r.statusCode, r.data);
          reject(r);
        }
      },
      fail: (err) => {
        clearInFlight();
        reportServiceFailure();
        reject(err);
      },
    });
  });
  if (requestKey) {
    inFlightReads.set(requestKey, task);
    if (completed) inFlightReads.delete(requestKey);
  }
  return task;
}

function http(path, query) {
  return request('GET', path, { data: query, auth: true });
}

// 合并用户交互状态到笔记。
// 远程模式：后端计数已包含当前用户的赞/藏，只标记状态，不再 +1，避免重复计数。
// 本地 mock：计数为静态数据，需按用户状态 +1。
function decorate(note) {
  if (!note) return note;
  const liked = store.isLiked(note.id);
  const collected = store.isCollected(note.id);
  const bump = remote() ? 0 : 1;
  const pending = remote() ? store.pendingReactionDelta(note.id) : { likes: 0, collects: 0 };
  return {
    ...note,
    riskDisclaimerEnabled: note.riskDisclaimerEnabled !== false,
    free: note.free === true,
    hasResource: !!(note.hasResource || resourceOptionsOf(note).length),
    liked,
    collected,
    likes: Math.max(0, Number(note.likes || 0) + (liked ? bump : 0) + pending.likes),
    collects: Math.max(0, Number(note.collects || 0) + (collected ? bump : 0) + pending.collects),
  };
}

// 本地预览笔记
function allNotes() {
  return data.notes;
}

// 首页 feed：discover 发现 | following 关注
function getFeed({ tab = 'discover', page = 1, size = 10, filter = 'all' } = {}) {
  if (remote()) {
    // 发现流允许游客访问；关注流才需要登录态。
    return request('GET', '/api/feed', { data: { tab, page, size, filter }, auth: true })
      .then((r) => {
        const list = (r.list || []).map(decorate);
        list.forEach(preloadNoteImages);
        return { list, hasMore: r.hasMore, total: r.total, filters: r.filters || [] };
      });
  }
  return mockFeed({ tab, page, size });
}

function mockFeed({ tab = 'discover', page = 1, size = 10 } = {}) {
  let list = allNotes().filter((note) => note.visible !== false);
  if (tab === 'following') {
    const followed = new Set(store.followedIds());
    list = list.filter((n) => followed.has(n.authorId)).sort((a, b) => b.time - a.time);
  } else if (tab === 'discover' || tab === 'home') {
    const sorted = list.slice().sort((a, b) => (Number(b.time) || 0) - (Number(a.time) || 0));
    const latestGold = sorted.find((note) => note.type === 'gold');
    const latestAd = sorted.find((note) => note.type === 'ad');
    const pinnedIds = new Set([latestGold && latestGold.id, latestAd && latestAd.id].filter(Boolean));
    list = [latestGold, latestAd].filter(Boolean).concat(sorted.filter((note) => !pinnedIds.has(note.id)));
  } else if (tab === 'course') {
    list = list.filter((n) => n.type === 'course').sort((a, b) => b.time - a.time);
  } else if (tab === 'material') {
    list = list.filter((n) => !n.type || n.type === 'normal' || n.type === 'material').sort((a, b) => b.time - a.time);
  } else if (tab === 'gold') {
    list = list.filter((n) => n.type === 'gold').sort((a, b) => b.time - a.time);
  }
  const start = (page - 1) * size;
  const slice = list.slice(start, start + size).map(decorate);
  return delay({
    list: slice,
    hasMore: start + size < list.length,
    total: list.length,
  });
}

function getNoteById(id) {
  if (remote()) {
    return request('GET', '/api/notes/' + id, { auth: true }).then((n) => decorate(n));
  }
  const note = allNotes().find((n) => n.id === id && n.visible !== false);
  return delay(decorate(note), 0);
}

function getResource(id) {
  if (!remote()) {
    const note = allNotes().find((n) => n.id === id);
    const resources = resourceOptionsOf(note);
    return delay({ resources, url: resources[0] ? resources[0].url : '' }, 0);
  }
  return request('GET', '/api/notes/' + id + '/resource', { auth: true });
}

function getGoldFinger() {
  return request('GET', '/api/gold-finger/latest', { auth: true });
}
function getGoldMarket() { return request('GET', '/api/gold-finger/market', { auth: true, timeout: 40000 }); }

function getGoldFingerPreview() {
  return request('GET', '/api/gold-finger/preview', { auth: true });
}

function getGoldFingerHistory(page = 1) {
  return request('GET', '/api/gold-finger/history', { auth: true, data: { page } });
}

function getCategories() {
  if (remote()) return request('GET', '/api/categories');
  return delay(data.categories, 0);
}

function getHotSearch() {
  if (remote()) return request('GET', '/api/hotSearch');
  return delay(data.hotSearch, 0);
}

// 新缓存键会丢弃旧版本中写死的广告位，避免后台清空后继续播放旧广告。
const APP_SETTINGS_CACHE_KEY = 'niulai_app_settings_v2';
function baseAppSettings() {
  return {
    rewardedAdEnabled: config.rewardedAdEnabled === true,
    goldFingerEntryEnabled: true,
    reviewModeEnabled: false,
    rewardedVideoAdUnitId: String(config.rewardedVideoAdUnitId || ''),
    goldRewardedVideoAdUnitId: String(config.goldRewardedVideoAdUnitId || ''),
    articleAdUnitId: String(config.darkArticleAdUnitId || ''),
    goldFingerAdUnitId: String(config.goldFingerAdUnitId || ''),
    goldFingerInterstitialAdUnitId: String(config.goldFingerInterstitialAdUnitId || ''),
    darkFundsQueryAdUnitId: String(config.darkFundsQueryAdUnitId || ''),
    darkFundsHistoryAdUnitId: String(config.darkFundsHistoryAdUnitId || ''),
    darkFundsCloseInterstitialAdUnitId: String(config.darkFundsCloseInterstitialAdUnitId || ''),
    darkFundsCloseBannerAdUnitId: String(config.darkFundsCloseBannerAdUnitId || ''),
    profileAdUnitId: String(config.profileAdUnitId || ''),
    profileBottomAdUnitId: String(config.profileBottomAdUnitId || ''),
    messageCenterAdUnitId: String(config.messageCenterAdUnitId || ''),
    messageCenterBottomAdUnitId: String(config.messageCenterBottomAdUnitId || ''),
    goldAccess: false,
    featuredNoteId: config.featuredNoteId || 'n3',
  };
}
function normalizeAppSettings(settings, fallback = baseAppSettings()) {
  return {
    rewardedAdEnabled: settings && typeof settings.rewardedAdEnabled === 'boolean' ? settings.rewardedAdEnabled : fallback.rewardedAdEnabled,
    reviewModeEnabled: settings && settings.reviewModeEnabled === true,
    goldFingerEntryEnabled: settings && typeof settings.goldFingerEntryEnabled === 'boolean'
      ? settings.goldFingerEntryEnabled
      : fallback.goldFingerEntryEnabled,
    rewardedVideoAdUnitId: settings && typeof settings.rewardedVideoAdUnitId === 'string'
      ? settings.rewardedVideoAdUnitId
      : fallback.rewardedVideoAdUnitId,
    goldRewardedVideoAdUnitId: settings && typeof settings.goldRewardedVideoAdUnitId === 'string'
      ? settings.goldRewardedVideoAdUnitId
      : fallback.goldRewardedVideoAdUnitId,
    articleAdUnitId: settings && typeof settings.articleAdUnitId === 'string' ? settings.articleAdUnitId : fallback.articleAdUnitId,
    goldFingerAdUnitId: settings && typeof settings.goldFingerAdUnitId === 'string' ? settings.goldFingerAdUnitId : fallback.goldFingerAdUnitId,
    goldFingerInterstitialAdUnitId: settings && typeof settings.goldFingerInterstitialAdUnitId === 'string'
      ? settings.goldFingerInterstitialAdUnitId
      : fallback.goldFingerInterstitialAdUnitId,
    darkFundsQueryAdUnitId: settings && typeof settings.darkFundsQueryAdUnitId === 'string' ? settings.darkFundsQueryAdUnitId : fallback.darkFundsQueryAdUnitId,
    darkFundsHistoryAdUnitId: settings && typeof settings.darkFundsHistoryAdUnitId === 'string' ? settings.darkFundsHistoryAdUnitId : fallback.darkFundsHistoryAdUnitId,
    darkFundsCloseInterstitialAdUnitId: settings && typeof settings.darkFundsCloseInterstitialAdUnitId === 'string'
      ? settings.darkFundsCloseInterstitialAdUnitId
      : fallback.darkFundsCloseInterstitialAdUnitId,
    darkFundsCloseBannerAdUnitId: settings && typeof settings.darkFundsCloseBannerAdUnitId === 'string'
      ? settings.darkFundsCloseBannerAdUnitId
      : fallback.darkFundsCloseBannerAdUnitId,
    profileAdUnitId: settings && typeof settings.profileAdUnitId === 'string' ? settings.profileAdUnitId : fallback.profileAdUnitId,
    profileBottomAdUnitId: settings && typeof settings.profileBottomAdUnitId === 'string'
      ? settings.profileBottomAdUnitId
      : fallback.profileBottomAdUnitId,
    messageCenterAdUnitId: settings && typeof settings.messageCenterAdUnitId === 'string' ? settings.messageCenterAdUnitId : fallback.messageCenterAdUnitId,
    messageCenterBottomAdUnitId: settings && typeof settings.messageCenterBottomAdUnitId === 'string'
      ? settings.messageCenterBottomAdUnitId
      : fallback.messageCenterBottomAdUnitId,
    goldAccess: settings && settings.goldAccess === true,
    featuredNoteId: settings && typeof settings.featuredNoteId === 'string' ? settings.featuredNoteId : fallback.featuredNoteId,
  };
}
function getCachedAppSettings() {
  try {
    return { ...normalizeAppSettings(wx.getStorageSync(APP_SETTINGS_CACHE_KEY), baseAppSettings()), goldAccess: false };
  } catch (error) {
    return baseAppSettings();
  }
}

// 全局功能设置。先使用成功请求的本地缓存，再用后端刷新；失败时保留缓存。
function getAppSettings() {
  const fallback = getCachedAppSettings();
  return request('GET', '/api/settings', { timeout: 3000, auth: true })
    .then((settings) => {
      const normalized = normalizeAppSettings(settings, fallback);
      try { wx.setStorageSync(APP_SETTINGS_CACHE_KEY, normalized); } catch (error) {}
      return normalized;
    })
    .catch(() => ({ ...fallback, _remoteFailed: true }));
}

function search(keyword) {
  const kw = (keyword || '').trim();
  if (!kw) return delay([]);
  if (remote()) {
    return request('GET', '/api/search', { data: { kw }, auth: true })
      .then((list) => {
        const notes = (list || []).map(decorate);
        notes.forEach(preloadNoteImages);
        return notes;
      });
  }
  return mockSearch(kw);
}

function mockSearch(kw) {
  const list = allNotes()
    .filter(
      (n) => n.visible !== false && (
        n.title.includes(kw) ||
        n.content.includes(kw) ||
        (n.category || '').includes(kw) ||
        (n.tags || []).some((t) => t.includes(kw)) ||
        n.author.name.includes(kw)
      )
    )
    .map(decorate);
  return delay(list);
}

// 我点赞 / 收藏的笔记
function getNotesByIds(ids) {
  if (remote()) {
    return Promise.all((ids || []).map((id) => getNoteById(id).catch(() => null)))
      .then((notes) => notes.filter(Boolean));
  }
  const map = {};
  allNotes().forEach((n) => (map[n.id] = n));
  return delay(ids.map((id) => map[id]).filter(Boolean).map(decorate));
}

// ---------------- 登录 / 当前用户 ----------------
function login(profile) {
  return request('POST', '/api/login', { data: profile });
}

function getMe() {
  return request('GET', '/api/me', { auth: true });
}

function updateMyProfile(profile) {
  return request('PUT', '/api/me/profile', { auth: true, data: profile });
}

function getDarkFundTradeDate() {
  return request('GET', '/api/dark-funds/trade-date', { auth: true });
}

function getDarkFundKline(stockCode) {
  return request('GET', '/api/dark-funds/kline', { auth: true, data: { stockCode } });
}

function lookupStock(code) {
  return request('GET', '/api/stocks/lookup', { auth: true, data: { code } });
}
function searchStocks(q) {
  return request('GET', '/api/stocks/search', { auth: true, data: { q } });
}

function createDarkFundOrder(stockCode, requestId, queryMode = 'intraday', source = 'collector') {
  const mode = queryMode === 'gold' ? 'gold' : (queryMode === 'close' ? 'close' : 'intraday');
  return request('POST', `/api/dark-funds/orders/${mode}`, {
    auth: true,
    data: { stockCode, request_id: requestId },
    timeout: mode === 'close' || mode === 'gold' ? 100000 : 10000,
  });
}

function getDarkFundOrders(page = 1) {
  return request('GET', '/api/dark-funds/orders', { auth: true, data: { page } }).then((result) => {
    const orders = Array.isArray(result) ? result : result?.list || [];
    orders.forEach(order => preloadNoteImages(order.snapshot?.note));
    return result;
  });
}

function getDarkFundOrder(orderId) {
  return request('GET', '/api/dark-funds/orders/' + encodeURIComponent(orderId), { auth: true });
}

function getStockWatchlist() {
  return request('GET', '/api/dark-funds/watchlist', { auth: true });
}

function stockWatchlistPath(code) {
  return '/api/dark-funds/watchlist/' + encodeURIComponent(code);
}

function getWatchedStock(code) {
  return request('GET', stockWatchlistPath(code), { auth: true });
}

function setWatchedStock(code, saved, reference) {
  return request(saved ? 'PUT' : 'DELETE', stockWatchlistPath(code), { auth: true, data: reference });
}

function refreshWatchedStock(code, requestId) {
  return request('POST', stockWatchlistPath(code) + '/refresh', {
    auth: true, data: { request_id: requestId }, timeout: 100000,
  });
}

function getDarkFundRanking() {
  return request('GET', '/api/dark-funds/ranking', { auth: true });
}

function getDarkFundRankingResult(stockCode) {
  return request('GET', '/api/dark-funds/ranking/' + encodeURIComponent(stockCode), { auth: true });
}

function createDarkFundTopupOrder(sku) {
  return request('POST', '/api/dark-funds/topup-orders', { auth: true, data: { sku } });
}

function getDarkFundTopupOrder(orderId) {
  return request('GET', '/api/dark-funds/topup-orders/' + encodeURIComponent(orderId), { auth: true });
}

function createGoldPurchaseOrder() {
  return request('POST', '/api/gold/purchase-orders', { auth: true });
}

function getGoldPurchaseOrder(orderId) {
  return request('GET', '/api/gold/purchase-orders/' + encodeURIComponent(orderId), { auth: true });
}

function getAgentInternalPurchaseCatalog() {
  return request('GET', '/api/agent/internal-purchase/catalog', { auth: true });
}

function getAgentInternalPurchaseOrders(page = 1, size = 20) {
  return request('GET', '/api/agent/internal-purchase/orders', { auth: true, data: { page, size } });
}

function createAgentInternalPurchaseOrder(sku) {
  return request('POST', '/api/agent/internal-purchase/orders', { auth: true, data: { sku } });
}

function getAgentInternalPurchaseOrder(orderId) {
  return request('GET', '/api/agent/internal-purchase/orders/' + encodeURIComponent(orderId), { auth: true });
}

function getPaymentOrders(page = 1, size = 20) {
  return request('GET', '/api/payment-orders', { auth: true, data: { page, size } });
}

function getInvites() {
  return request('GET', '/api/invites', { auth: true });
}

// 上传图片，返回可访问 URL（用 wx.uploadFile）
function uploadImage(filePath) {
  return new Promise((resolve, reject) => {
    const header = {};
    if (store.getToken && store.getToken()) header.Authorization = 'Bearer ' + store.getToken();
    wx.uploadFile({
      url: config.baseUrl + '/api/upload',
      filePath,
      name: 'file',
      header,
      success: (r) => {
        if (r.statusCode >= 200 && r.statusCode < 300) {
          try { resolve(JSON.parse(r.data).url); } catch (e) { reject(e); }
        } else reject(r);
      },
      fail: reject,
    });
  });
}

// ---------------- 写操作（回传后端） ----------------
function likeNote(id) {
  return request('POST', '/api/like/' + id, { auth: true });
}
function collectNote(id) {
  return request('POST', '/api/collect/' + id, { auth: true });
}
function followUser(uid) {
  return request('POST', '/api/follow/' + uid, { auth: true });
}
// 我的收藏 / 赞过
function getMyCollects() {
  if (remote()) {
    return request('GET', '/api/me/collects', { auth: true })
      .then((list) => (list || []).map(decorate));
  }
  return getNotesByIds(store.collectedIds());
}
function getMyLikes() {
  if (remote()) {
    return request('GET', '/api/me/likes', { auth: true })
      .then((list) => (list || []).map(decorate));
  }
  return getNotesByIds(store.likedIds());
}

function batchReactions(items) {
  return request('POST', '/api/reactions/batch', { auth: true, data: { items } });
}

function getSystemNotificationSummary() {
  return request('GET', '/api/system-notifications/summary', { auth: true });
}

function getSystemNotifications(page = 1) {
  return request('GET', '/api/system-notifications', { auth: true, data: { page } });
}

function readSystemNotification(id) {
  return request('POST', '/api/system-notifications/read', {
    auth: true,
    data: id ? { id } : { all: true },
  });
}

// ---------------- 关注 ----------------
function getFollowing() {
  if (remote()) {
    // 以后端为准；失败返回空，避免显示陈旧的本地缓存
    return request('GET', '/api/me/following', { auth: true }).catch(() => []);
  }
  const list = store.followedIds().map((id) => data.userMap[id]).filter(Boolean);
  return delay(list);
}

module.exports = {
  sentimentLatest: () => request('GET','/api/sentiment/latest'),
  sentimentGenerate: data => request('POST','/api/sentiment/generate',{data,auth:true,timeout:18000}),
  sentimentTask: id => request('GET','/api/sentiment/task/'+id,{auth:true}),
  getTutorials: () => request('GET', '/api/tutorials'),
  getMarketBoard: board => request('GET', '/api/market/' + encodeURIComponent(board), { auth: true }),
  getTonghuaHot: () => request('GET', '/api/tonghua-hot', { auth: true, timeout: 40000 }),
  getTonghuaHotBlocks: () => request('GET', '/api/tonghua-hot/blocks', { auth: true, timeout: 40000 }),
  getTonghuaHotDetail: (id) => request('GET', '/api/tonghua-hot/events/' + encodeURIComponent(id), { auth: true, timeout: 40000 }),
  redeemGiftCard: (code) => request('POST', '/api/gift-cards/redeem', { auth: true, data: { code } }),
  getFeed,
  getNoteById,
  getResource,
  getGoldFinger,
  getGoldMarket,
  getGoldFingerPreview,
  getGoldFingerHistory,
  getCategories,
  getHotSearch,
  getCachedAppSettings,
  getAppSettings,
  search,
  getNotesByIds,
  getSystemNotificationSummary,
  getSystemNotifications,
  readSystemNotification,
  getFollowing,
  // 登录 / 当前用户
  login,
  getMe,
  updateMyProfile,
  getDarkFundTradeDate,
  getDarkFundKline,
  lookupStock,
  searchStocks,
  createDarkFundOrder,
  getDarkFundOrders,
  getDarkFundOrder,
  getStockWatchlist,
  getWatchedStock,
  setWatchedStock,
  refreshWatchedStock,
  getDarkFundRanking,
  getDarkFundRankingResult,
  createDarkFundTopupOrder,
  getDarkFundTopupOrder,
  createGoldPurchaseOrder,
  getGoldPurchaseOrder,
  createCoursePurchaseOrder: () => request('POST', '/api/course/purchase-orders', {auth:true}),
  getCoursePurchaseOrder: id => request('GET', '/api/course/purchase-orders/' + encodeURIComponent(id), {auth:true}),
  getAgentInternalPurchaseCatalog,
  getAgentInternalPurchaseOrders,
  createAgentInternalPurchaseOrder,
  getAgentInternalPurchaseOrder,
  getPaymentOrders,
  getInvites,
  // 写操作
  uploadImage,
  likeNote,
  collectNote,
  batchReactions,
  followUser,
  // 我的内容
  getMyCollects,
  getMyLikes,
};
