// server/src/routes/admin.js —— 管理后台接口（登录 + 笔记/用户/分类 CRUD）
const db = require('../db');
const auth = require('../auth');
const { pubSettings, goldAccess } = require('../util');
const { TYPE_LABELS, normalizeType, typeLabel, typeForCategory } = require('../content-types');
const { refreshDarkFundQuota, setManualDarkFundQuota, addManualDarkFundQuota, activateCloseDarkFund, activateCourse, closeDarkFundActiveAt, closeDarkFundDay } = require('../membership');
const { normalizeResourceLinks } = require('../resource-links');
const crypto = require('crypto');
const goldFingerSync = require('../gold-finger-sync');
const goldShare = require('../gold-share');
const { feishuTokens, parseFeishuWebhooks, feishuTargetRows, prepareFeishuChanges, applyFeishuChanges } = require('../feishu-webhooks');
const liveTableSync = require('../live-table-sync');
const liveReplay = require('../live-replay');
const darkFundClose = require('../dark-fund-close');
const { notifyFollowersOfNote, pushNotification } = require('../notifications');
const { URL } = require('url');
const { latestRanking, publicRanking } = require('../dark-fund-ranking');
const darkFundRankingSync = require('../dark-fund-ranking-sync');
const middayRanking = require('../dark-fund-midday-ranking');
const { buildMonitoringStats } = require('../monitoring-stats');
const { setPassword, generateTemporaryPassword } = require('../user-password');
const { paymentOrderView } = require('../payment-orders');
const { encryptSecret, decryptSecret } = require('../secret-store');

module.exports = function register(router, HttpError) {
  const noteDisclaimer = body => {
    if (!Object.prototype.hasOwnProperty.call(body, 'riskDisclaimerText')) return {};
    if (typeof body.riskDisclaimerText !== 'string' || body.riskDisclaimerText.length > 2000) throw new HttpError(400, '课程说明须为2000字以内的文字');
    return { riskDisclaimerText: body.riskDisclaimerText.trim() };
  };
  const baseCategories = Object.values(TYPE_LABELS);
  const cleanCategory = (value) => String(value || '').trim();
  const resolveCategory = (data, value, fallbackType) => {
    const category = cleanCategory(value) || typeLabel(normalizeType(fallbackType));
    if (!data.categories.includes(category)) throw new HttpError(400, '请选择有效的笔记类型');
    return { category, type: typeForCategory(category) };
  };
  const normalizeTags = (value) => {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map((item) => String(item || '').trim().replace(/^#/, '')).filter(Boolean))]
      .slice(0, 20).map((item) => item.slice(0, 30));
  };
  const requireAuth = (ctx) => {
    if (!auth.isAdmin(ctx.headers.authorization)) throw new HttpError(401, '未登录或登录失效');
  };
  const pointAccount = (userId) => {
    const d = db.get();
    d.userState = d.userState || {};
    d.userState[userId] = d.userState[userId] || { likes: {}, collects: {}, follows: {} };
    const state = d.userState[userId];
    state.points = state.points || { balance: 0, totalEarned: 0, transactions: [], tickets: [], daily: {} };
    state.points.balance = Number(state.points.balance) || 0;
    state.points.transactions = Array.isArray(state.points.transactions) ? state.points.transactions : [];
    return state.points;
  };
  const appendPointTransaction = (account, data) => {
    account.balance = Math.max(0, account.balance + Number(data.delta));
    account.transactions.unshift({
      id: 'pt_' + Date.now() + crypto.randomBytes(3).toString('hex'),
      type: data.type,
      title: data.title,
      delta: Number(data.delta),
      balanceAfter: account.balance,
      relatedId: data.relatedId || '',
      time: Date.now(),
    });
    account.transactions = account.transactions.slice(0, 2000);
  };
  const appendAnomaly = (userId, type, message, details) => {
    const d = db.get();
    d.pointAnomalies = Array.isArray(d.pointAnomalies) ? d.pointAnomalies : [];
    d.pointAnomalies.unshift({
      id: 'pa_' + Date.now() + crypto.randomBytes(3).toString('hex'),
      userId, type, message, details: details || {}, status: 'OPEN', createdAt: Date.now(),
    });
  };

  // 登录
  router.post('/api/admin/login', ({ body }) => {
    const { username, password } = body || {};
    const envUsername = process.env.ADMIN_USERNAME;
    const envPassword = process.env.ADMIN_PASSWORD;
    const valid = envUsername && envPassword
      ? username === envUsername && password === envPassword
      : db.get().admins.some((a) => a.username === username && a.password === password);
    if (!valid) throw new HttpError(401, '账号或密码错误');
    return { token: auth.issueAdmin(username), username };
  });

  // 概览
  router.get('/api/admin/stats', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    return {
      notes: d.notes.length,
      users: d.users.length,
      newUsers: d.users.filter((u) => Array.isArray(u.tags) && u.tags.includes('new')).length,
      goldUsers: d.users.filter(goldAccess).length,
      materials: d.notes.filter((n) => !n.type || n.type === 'normal' || n.type === 'material').length,
      courses: d.notes.filter((n) => n.type === 'course').length,
      goldNotes: d.notes.filter((n) => n.type === 'gold').length,
      ads: d.notes.filter((n) => n.type === 'ad').length,
      categories: d.categories.length,
      monitoring: buildMonitoringStats(d),
    };
  });

  // ---------- 功能设置 ----------
  const localDateTimeInput = (value) => {
    const timestamp = Number(value) || 0;
    if (!timestamp) return '';
    return new Date(timestamp + 8 * 3600000).toISOString().slice(0, 16);
  };
  const parseLocalDateTimeInput = (value) => {
    const text = String(value || '').trim();
    if (!text) return 0;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return NaN;
    return Date.parse(text + ':00+08:00');
  };
  const adminCloseSettings = (data) => {
    const settings = data.settings || {};
    const freeUntil = Number(settings.liveCoursesAllFreeUntil) || 0;
    return {
      liveCoursesAllFreeEnabled: settings.liveCoursesAllFreeEnabled === true && freeUntil > Date.now(),
      liveCoursesAllFreeUntil: freeUntil,
      liveCoursesAllFreeUntilLocal: localDateTimeInput(freeUntil),
      liveCoursesAllFreeActive: settings.liveCoursesAllFreeEnabled === true && freeUntil > Date.now(),
      replayDingTalkConfigured: !!settings.replayRobotToken,
      replayFeishuConfigured: feishuTokens(settings).length > 0,
      replayFeishuCount: feishuTokens(settings).length,
      replayFeishuTargets: feishuTargetRows(settings),
      replayRobotConfigured: !!settings.replayRobotToken || feishuTokens(settings).length > 0,
      featuredNoteId: settings.featuredNoteId || '',
      darkFundCloseApiUrl: String(settings.darkFundCloseApiUrl || process.env.DARK_FUND_CLOSE_API_URL || 'https://fundflow.shiluan.space').trim(),
      darkFundCloseUsername: String(settings.darkFundCloseUsername || process.env.DARK_FUND_CLOSE_USERNAME || '').trim(),
      darkFundClosePasswordConfigured: !!(settings.darkFundClosePassword || process.env.DARK_FUND_CLOSE_PASSWORD),
      goldFingerSourceUsername: String(settings.goldFingerSourceUsername || process.env.GOLD_FINGER_SOURCE_USERNAME || '').trim(),
      goldFingerSourcePasswordConfigured: !!(settings.goldFingerSourcePassword || process.env.GOLD_FINGER_SOURCE_PASSWORD),
      liveCourseSourceUsername: String(settings.liveCourseSourceUsername || process.env.LIVETABLE_SOURCE_USERNAME || process.env.GOLD_FINGER_SOURCE_USERNAME || '').trim(),
      liveCourseSourcePasswordConfigured: !!(settings.liveCourseSourcePassword || process.env.LIVETABLE_SOURCE_PASSWORD || process.env.GOLD_FINGER_SOURCE_PASSWORD),
    };
  };

  router.get('/api/admin/settings', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    return {
      ...pubSettings(d),
      ...adminCloseSettings(d),
      hotSearch: Array.isArray(d.hotSearch) ? d.hotSearch : [],
    };
  });

  router.post('/api/admin/settings/fundflow-password', (ctx) => {
    requireAuth(ctx);
    const stored = db.get().settings?.darkFundClosePassword;
    const password = String(decryptSecret(stored, 'darkFundClosePassword') || process.env.DARK_FUND_CLOSE_PASSWORD || '');
    return { password };
  });

  function applyReviewMode(data, enabled) {
    const previousReviewMode = data.settings?.reviewModeEnabled === true;
    if (previousReviewMode !== enabled) {
      for (const note of data.notes) note.visible = !enabled;
    }
    data.settings ||= {};
    data.settings.reviewModeEnabled = enabled;
  }

  router.put('/api/admin/settings/review-mode', (ctx) => {
    requireAuth(ctx);
    const enabled = ctx.body?.reviewModeEnabled;
    if (typeof enabled !== 'boolean') throw new HttpError(400, '请选择开启或关闭过审模式');
    const data = db.get();
    applyReviewMode(data, enabled);
    db.save();
    const hidden = data.notes.filter(note => note.visible === false).length;
    return { reviewModeEnabled: enabled, hidden, visible: data.notes.length - hidden };
  });

  router.put('/api/admin/settings/feature-switch', (ctx) => {
    requireAuth(ctx);
    const { key, enabled } = ctx.body || {};
    if (!['tonghuaHotEnabled', 'calendarEnabled'].includes(key) || typeof enabled !== 'boolean') {
      throw new HttpError(400, '无效的功能开关');
    }
    const data = db.get();
    data.settings ||= {};
    data.settings[key] = enabled;
    db.save();
    return { key, enabled };
  });

  router.put('/api/admin/settings', async (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const b = ctx.body || {};
    const oldSettings = d.settings || {};
    const reviewModeSupplied = Object.prototype.hasOwnProperty.call(b, 'reviewModeEnabled');
    if (reviewModeSupplied && typeof b.reviewModeEnabled !== 'boolean') {
      throw new HttpError(400, '过审模式开关必须为布尔值');
    }
    const tonghuaHotSupplied = Object.prototype.hasOwnProperty.call(b, 'tonghuaHotEnabled');
    const calendarSupplied = Object.prototype.hasOwnProperty.call(b, 'calendarEnabled');
    if (tonghuaHotSupplied && typeof b.tonghuaHotEnabled !== 'boolean') {
      throw new HttpError(400, '同花热点更新开关必须为布尔值');
    }
    if (calendarSupplied && typeof b.calendarEnabled !== 'boolean') {
      throw new HttpError(400, '潜伏日历更新开关必须为布尔值');
    }
    const liveCoursesFreeEnabledSupplied = Object.prototype.hasOwnProperty.call(b, 'liveCoursesAllFreeEnabled');
    if (liveCoursesFreeEnabledSupplied && typeof b.liveCoursesAllFreeEnabled !== 'boolean') {
      throw new HttpError(400, '直播课限时免费开关必须为布尔值');
    }
    let liveCoursesAllFreeEnabled = liveCoursesFreeEnabledSupplied
      ? b.liveCoursesAllFreeEnabled : oldSettings.liveCoursesAllFreeEnabled === true;
    let liveCoursesAllFreeUntil = Object.prototype.hasOwnProperty.call(b, 'liveCoursesAllFreeUntil')
      ? parseLocalDateTimeInput(b.liveCoursesAllFreeUntil)
      : Number(oldSettings.liveCoursesAllFreeUntil) || 0;
    if (!Number.isFinite(liveCoursesAllFreeUntil)) {
      throw new HttpError(400, '请输入有效的直播课免费结束时间');
    }
    if (liveCoursesAllFreeEnabled) {
      if (!liveCoursesAllFreeUntil || liveCoursesAllFreeUntil <= Date.now()) {
        throw new HttpError(400, '直播课限时免费必须设置未来的结束时间');
      }
    } else {
      liveCoursesAllFreeUntil = 0;
    }
    const darkFundRankingSupplied = Object.prototype.hasOwnProperty.call(b, 'darkFundRankingEnabled');
    if (darkFundRankingSupplied && typeof b.darkFundRankingEnabled !== 'boolean') {
      throw new HttpError(400, '今日暗盘榜更新开关必须为布尔值');
    }
    if (typeof b.rewardedAdEnabled !== 'boolean') {
      throw new HttpError(400, '广告开关必须为布尔值');
    }
    const adUnitFields = [
      ['rewardedVideoAdUnitId', '激励视频'],
      ['goldRewardedVideoAdUnitId', '金手指激励视频'],
      ['articleAdUnitId', '笔记正文'],
      ['goldFingerAdUnitId', '金手指'],
      ['goldFingerInterstitialAdUnitId', '金手指页面插屏'],
      ['darkFundsQueryAdUnitId', '暗盘查询'],
      ['darkFundsHistoryAdUnitId', '暗盘历史订单'],
      ['darkFundsCloseInterstitialAdUnitId', '暗盘详情及查询插屏'],
      ['darkFundsRankingInterstitialAdUnitId', '今日暗盘榜插屏'],
      ['darkFundsCloseBannerAdUnitId', '暗盘盘后结果页'],
      ['profileAdUnitId', '个人中心'],
      ['profileBottomAdUnitId', '个人中心末尾'],
      ['messageCenterAdUnitId', '消息中心'],
      ['messageCenterBottomAdUnitId', '消息中心底部'],
    ];
    const adUnits = {};
    adUnitFields.forEach(([key, label]) => {
      // 兼容浏览器仍缓存旧版后台页面的情况：旧表单没有的新字段应保留，不能保存为空。
      const supplied = Object.prototype.hasOwnProperty.call(b, key);
      const id = String(supplied ? b[key] : (d.settings && d.settings[key]) || '').trim();
      if (id && (!/^adunit-[a-zA-Z0-9_-]+$/.test(id) || /x{4,}/i.test(id))) {
        throw new HttpError(400, `请输入有效的${label}广告位 ID`);
      }
      adUnits[key] = id;
    });
    if (!Array.isArray(b.hotSearch)) {
      throw new HttpError(400, '热门搜索格式不正确');
    }
    const hotSearch = Array.from(new Set(b.hotSearch.map((item) => String(item || '').trim()).filter(Boolean)));
    if (hotSearch.length > 20 || hotSearch.some((item) => item.length > 20)) {
      throw new HttpError(400, '热门搜索最多20项，每项不超过20个字');
    }
    if ((b.featuredNoteId || d.notes.some(n => n.type === 'gold')) && !d.notes.some((n) => n.id === b.featuredNoteId && n.type === 'gold')) {
      throw new HttpError(400, '请选择金手指类型的入口笔记');
    }
    let replayRobotToken;
    const dingTalkWebhook = b.replayDingTalkWebhookToken || b.replayRobotWebhookToken;
    if (dingTalkWebhook) {
      try { replayRobotToken = liveReplay.robot.tokenFromWebhook(dingTalkWebhook); }
      catch (e) { throw new HttpError(400, e.message); }
    }
    let replayFeishuTokens;
    let feishuChanges;
    if (b.replayFeishuWebhookAdd !== undefined || b.replayFeishuWebhookRemove !== undefined) {
      try { feishuChanges = prepareFeishuChanges(b, liveReplay.robot.feishuTokenFromWebhook); }
      catch (e) { throw new HttpError(400, e.message); }
    }
    const feishuInput = b.replayFeishuWebhookTokens ?? b.replayFeishuWebhookToken;
    if (!feishuChanges && feishuInput !== undefined && feishuInput !== '') {
      try { replayFeishuTokens = parseFeishuWebhooks(feishuInput, liveReplay.robot.feishuTokenFromWebhook); }
      catch (e) { throw new HttpError(400, e.message); }
    }
    const urlSupplied = Object.prototype.hasOwnProperty.call(b, 'darkFundCloseApiUrl');
    const usernameSupplied = Object.prototype.hasOwnProperty.call(b, 'darkFundCloseUsername');
    const passwordSupplied = Object.prototype.hasOwnProperty.call(b, 'darkFundClosePassword');
    const darkFundCloseApiUrl = String(urlSupplied ? b.darkFundCloseApiUrl : oldSettings.darkFundCloseApiUrl || '').trim().replace(/\/+$/, '');
    const darkFundCloseUsername = String(usernameSupplied ? b.darkFundCloseUsername : oldSettings.darkFundCloseUsername || '').trim();
    if (darkFundCloseApiUrl) {
      let parsed;
      try { parsed = new URL(darkFundCloseApiUrl); } catch (_) { throw new HttpError(400, '请输入有效的盘后数据源网址'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || darkFundCloseApiUrl.length > 500) {
        throw new HttpError(400, '盘后数据源网址必须是有效的 HTTP 或 HTTPS 地址');
      }
    }
    if (darkFundCloseUsername.length > 128) throw new HttpError(400, '盘后数据源账号不能超过128个字符');
    const enteredPassword = passwordSupplied ? String(b.darkFundClosePassword || '') : '';
    if (enteredPassword.length > 512) throw new HttpError(400, '盘后数据源密码不能超过512个字符');
    const oldDarkFundClosePassword = String(oldSettings.darkFundClosePassword || '');
    const oldDarkFundClosePasswordPlain = decryptSecret(oldDarkFundClosePassword, 'darkFundClosePassword');
    const darkFundClosePassword = enteredPassword
      ? encryptSecret(enteredPassword, 'darkFundClosePassword')
      : oldDarkFundClosePassword
        ? encryptSecret(oldDarkFundClosePasswordPlain, 'darkFundClosePassword')
        : '';
    const oldSourceSettings = adminCloseSettings(d);
    const goldUsername = String(Object.prototype.hasOwnProperty.call(b, 'goldFingerSourceUsername')
      ? b.goldFingerSourceUsername : oldSettings.goldFingerSourceUsername || '').trim();
    const goldPassword = String(Object.prototype.hasOwnProperty.call(b, 'goldFingerSourcePassword')
      ? b.goldFingerSourcePassword : '').trim();
    const liveUsername = String(Object.prototype.hasOwnProperty.call(b, 'liveCourseSourceUsername')
      ? b.liveCourseSourceUsername : oldSettings.liveCourseSourceUsername || '').trim();
    const livePassword = String(Object.prototype.hasOwnProperty.call(b, 'liveCourseSourcePassword')
      ? b.liveCourseSourcePassword : '').trim();
    if (goldUsername.length > 128 || liveUsername.length > 128) throw new HttpError(400, '源站账号不能超过128个字符');
    if (goldPassword.length > 512 || livePassword.length > 512) throw new HttpError(400, '源站密码不能超过512个字符');
    const oldGoldPassword = String(oldSettings.goldFingerSourcePassword || '');
    const oldLivePassword = String(oldSettings.liveCourseSourcePassword || '');
    const oldGoldPasswordPlain = decryptSecret(oldGoldPassword, 'goldFingerSourcePassword');
    const oldLivePasswordPlain = decryptSecret(oldLivePassword, 'liveCourseSourcePassword');
    const goldPasswordFinal = goldPassword || oldGoldPasswordPlain || process.env.GOLD_FINGER_SOURCE_PASSWORD || '';
    const livePasswordFinal = livePassword || oldLivePasswordPlain
      || process.env.LIVETABLE_SOURCE_PASSWORD || goldPasswordFinal;
    const goldPasswordStored = goldPassword
      ? encryptSecret(goldPassword, 'goldFingerSourcePassword')
      : oldGoldPassword
        ? encryptSecret(oldGoldPasswordPlain, 'goldFingerSourcePassword')
        : '';
    const livePasswordStored = livePassword
      ? encryptSecret(livePassword, 'liveCourseSourcePassword')
      : oldLivePassword
        ? encryptSecret(oldLivePasswordPlain, 'liveCourseSourcePassword')
        : '';
    const goldBaseUrl = String(process.env.GOLD_FINGER_SOURCE_URL || '').trim();
    const liveBaseUrl = String(process.env.LIVETABLE_SOURCE_URL || goldBaseUrl).trim();
    const goldChanged = goldUsername !== oldSourceSettings.goldFingerSourceUsername || !!goldPassword;
    const liveChanged = liveUsername !== oldSourceSettings.liveCourseSourceUsername || !!livePassword;
    const goldLiveSessionEnabled = d.settings?.goldLiveSourceSessionEnabled !== false;
    if (goldChanged && goldLiveSessionEnabled) {
      try {
        await goldFingerSync.validateSourceCredentials({ baseUrl: goldBaseUrl, username: goldUsername, password: goldPasswordFinal }, 'gold');
      } catch (error) {
        throw new HttpError(400, `金手指源站账号校验失败：${error.message}`);
      }
    }
    if (liveChanged && goldLiveSessionEnabled) {
      try {
        await goldFingerSync.validateSourceCredentials({ baseUrl: liveBaseUrl, username: liveUsername, password: livePasswordFinal }, 'live');
      } catch (error) {
        throw new HttpError(400, `直播课源站账号校验失败：${error.message}`);
      }
    }
    const reviewModeEnabled = reviewModeSupplied ? b.reviewModeEnabled : d.settings?.reviewModeEnabled === true;
    if (reviewModeSupplied) applyReviewMode(d, reviewModeEnabled);
    d.settings = {
      rewardedAdEnabled: !!(adUnits.rewardedVideoAdUnitId || adUnits.goldRewardedVideoAdUnitId),
      reviewModeEnabled,
      liveCoursesAllFreeEnabled,
      liveCoursesAllFreeUntil,
      tonghuaHotEnabled: tonghuaHotSupplied ? b.tonghuaHotEnabled : d.settings?.tonghuaHotEnabled === true,
      calendarEnabled: calendarSupplied ? b.calendarEnabled : d.settings?.calendarEnabled === true,
      darkFundRankingEnabled: darkFundRankingSupplied ? b.darkFundRankingEnabled : d.settings?.darkFundRankingEnabled === true,
      goldLiveSourceSessionEnabled: d.settings?.goldLiveSourceSessionEnabled !== false,
      fundflowSourceSessionEnabled: d.settings?.fundflowSourceSessionEnabled !== false,
      ...adUnits,
      featuredNoteId: b.featuredNoteId,
      replayRobotToken: replayRobotToken || d.settings?.replayRobotToken || '',
      replayFeishuTokens: feishuChanges ? applyFeishuChanges(d.settings, feishuChanges) : replayFeishuTokens ?? feishuTokens(d.settings),
      replayFeishuToken: '',
      darkFundCloseApiUrl,
      darkFundCloseUsername,
      darkFundClosePassword,
      goldFingerSourceUsername: goldUsername,
      goldFingerSourcePassword: goldPasswordStored,
      liveCourseSourceUsername: liveUsername,
      liveCourseSourcePassword: livePasswordStored,
    };
    d.hotSearch = hotSearch;
    await db.save();
    return { ...pubSettings(d), ...adminCloseSettings(d), hotSearch };
  });

  router.get('/api/admin/source-sessions/status', (ctx) => {
    requireAuth(ctx);
    return {
      goldLive: goldFingerSync.sourceSessionStatus(),
      fundflow: darkFundClose.closeSessionStatus(),
    };
  });

  router.put('/api/admin/source-sessions/gold-live', async (ctx) => {
    requireAuth(ctx);
    if (typeof ctx.body?.loggedIn !== 'boolean') throw new HttpError(400, '请选择登录或登出');
    const data = db.get();
    data.settings ||= {};
    data.settings.goldLiveSourceSessionEnabled = ctx.body.loggedIn;
    await db.save();
    try {
      if (ctx.body.loggedIn) return await goldFingerSync.loginSourceSessions();
      const logout = await goldFingerSync.logoutSourceSessions();
      return { ...goldFingerSync.sourceSessionStatus(), remote: logout.remote, sessionsBefore: logout.sessions };
    } catch (error) {
      data.settings.goldLiveSourceSessionEnabled = false;
      await db.save();
      throw new HttpError(502, error.message || '源站会话切换失败');
    }
  });

  router.put('/api/admin/source-sessions/fundflow', async (ctx) => {
    requireAuth(ctx);
    if (typeof ctx.body?.loggedIn !== 'boolean') throw new HttpError(400, '请选择登录或登出');
    const data = db.get();
    data.settings ||= {};
    data.settings.fundflowSourceSessionEnabled = ctx.body.loggedIn;
    await db.save();
    try {
      if (ctx.body.loggedIn) return await darkFundClose.loginCloseSession();
      const logout = await darkFundClose.logoutCloseSession();
      return { ...darkFundClose.closeSessionStatus(), remote: logout.remote, sessionsBefore: logout.sessions };
    } catch (error) {
      data.settings.fundflowSourceSessionEnabled = false;
      await db.save();
      throw new HttpError(Number(error?.status) || 502, error.message || 'fundflow 源站会话切换失败');
    }
  });

  // ---------- 今日收盘暗盘榜 ----------
  router.get('/api/admin/dark-fund-ranking', (ctx) => {
    requireAuth(ctx);
    return {
      ranking: publicRanking(latestRanking(db.get())),
      sync: darkFundRankingSync.getStatus(),
    };
  });

  router.put('/api/admin/dark-fund-ranking/enabled', (ctx) => {
    requireAuth(ctx);
    if (typeof ctx.body?.enabled !== 'boolean') throw new HttpError(400, '请选择开启或关闭');
    db.get().settings ||= {};
    db.get().settings.darkFundRankingEnabled = ctx.body.enabled;
    db.save();
    return darkFundRankingSync.getStatus();
  });

  router.post('/api/admin/dark-fund-ranking/generate', async (ctx) => {
    requireAuth(ctx);
    try {
      return await darkFundRankingSync.manualSync();
    } catch (error) {
      throw new HttpError(Number(error && error.status) || 502, error && error.message || '今日暗盘榜生成失败');
    }
  });

  // ---------- 独立金手指每日数据 ----------
  const validGoldFingerDate = (value) => {
    const date = String(value || '').trim();
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new HttpError(400, '请选择有效日期');
    }
    return date;
  };
  const goldPercent = (value, label) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 100) throw new HttpError(400, `${label}必须是0-100的整数`);
    return number;
  };
  const importedPercent = (value, label) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > 100) throw new HttpError(400, `${label}必须是0-100的数字`);
    return Math.round(number);
  };
  const importedTrend = (value) => {
    const trend = String(value || '').trim();
    if (trend === '上涨' || trend === 'up') return 'up';
    if (trend === '下跌' || trend === 'down') return 'down';
    throw new HttpError(400, '趋势仅支持“上涨”或“下跌”');
  };
  const importedFinger = (value) => {
    const finger = String(value || '').trim();
    if (finger === '-' || finger === '—') return '';
    if (finger === '金' || finger === '金手指' || finger === 'gold') return 'gold';
    if (finger === '银' || finger === '银手指' || finger === 'silver') return 'silver';
    throw new HttpError(400, '金银手指仅支持“金”、“银”或“-”');
  };
  const stripJsonLineComments = (source) => {
    let output = '';
    let quote = '';
    let escaped = false;
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      const next = source[index + 1];
      if (quote) {
        output += char;
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        output += char;
      } else if (char === '/' && next === '/') {
        while (index < source.length && source[index] !== '\n') index += 1;
        output += '\n';
      } else {
        output += char;
      }
    }
    return output;
  };
  const parseGoldFingerImport = (raw) => {
    let items;
    try {
      const parsed = JSON.parse(stripJsonLineComments(String(raw || '').trim()));
      // 支持直接数组，也支持上游接口常见的 { list: [...] } 返回结构。
      items = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.list) ? parsed.list : null);
    } catch (error) {
      throw new HttpError(400, 'JSON格式不正确，请粘贴数据后重试');
    }
    if (!Array.isArray(items) || !items.length) throw new HttpError(400, '未找到金手指数据，请使用数组或包含list数组的数据');
    if (items.length > 500) throw new HttpError(400, '单次最多导入500条数据');
    const dates = new Set();
    return items.map((item, sourceIndex) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new HttpError(400, `第${sourceIndex + 1}条不是有效对象`);
      const date = validGoldFingerDate(item.date);
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (weekday === 0 || weekday === 6) throw new HttpError(400, `第${sourceIndex + 1}条为周末日期，无需导入`);
      if (dates.has(date)) throw new HttpError(400, `日期${date}重复，请保留一条`);
      dates.add(date);
      const rawYang = Number(item.yang);
      const rawYin = Number(item.yin);
      if (!Number.isFinite(rawYang) || !Number.isFinite(rawYin) || rawYang < 0 || rawYang > 100 || rawYin < 0 || rawYin > 100 || Math.abs(rawYang + rawYin - 100) > 0.2) {
        throw new HttpError(400, `第${sourceIndex + 1}条阳谱和阴谱必须相加为100`);
      }
      // 直接以阳谱四舍五入，阴谱由100减阳谱得出；.5 时即阳谱+1、阴谱-1。
      const yang = importedPercent(rawYang, '阳谱');
      return {
        sourceIndex,
        date,
        yang,
        yin: 100 - yang,
        finger: importedFinger(item.finger),
        trend: importedTrend(item.trend),
        position: importedPercent(item.position, '水位'),
      };
    });
  };

  router.get('/api/admin/gold-finger', (ctx) => {
    requireAuth(ctx);
    const records = (db.get().goldFingerRecords || [])
      .map((item) => {
        const yang = Math.max(0, Math.min(100, Number(item.yang) || 0));
        return { ...item, yang, yin: 100 - yang };
      })
      .slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!Object.prototype.hasOwnProperty.call(ctx.query || {}, 'page')) return records;
    const page = Math.max(1, Number(ctx.query.page) || 1);
    const size = Math.max(1, Math.min(100, Number(ctx.query.size) || 20));
    const start = (page - 1) * size;
    return { list: records.slice(start, start + size), page, size, total: records.length, pages: Math.max(1, Math.ceil(records.length / size)) };
  });

  router.get('/api/admin/gold-finger/import-status', (ctx) => {
    requireAuth(ctx);
    return { initialized: db.get().goldFingerImportInitialized === true };
  });

  router.get('/api/admin/gold-finger/sync-status', (ctx) => {
    requireAuth(ctx);
    return goldFingerSync.getStatus();
  });

  router.post('/api/admin/gold-finger/sync-now', async (ctx) => {
    requireAuth(ctx);
    return goldFingerSync.manualSync();
  });

  const goldShareStatus = () => {
    const data = db.get();
    const record = goldShare.latestRecord(data);
    const delivery = goldShare.deliveryStatus(data, record?.date || '');
    const stored = record && data.goldShareBotDeliveries?.[record.date];
    return {
      date: record?.date || '',
      imageUrl: stored?.posterUrl || '',
      generatedAt: Number(stored?.generatedAt) || 0,
      robots: goldShare.robotConfiguration(data),
      delivery,
    };
  };
  const resendGoldShare = async () => {
    const data = db.get();
    const poster = await goldShare.send({ manual: true });
    return {
      date: poster.record.date,
      imageUrl: poster.posterUrl || poster.url,
      generatedAt: poster.generatedAt,
      robots: goldShare.robotConfiguration(data),
      delivery: {
        state: poster.state || 'pending',
        error: poster.error || '',
        updatedAt: Number(poster.updatedAt) || 0,
        channels: poster.channels || {},
      },
    };
  };

  router.get('/api/admin/gold-finger/share', async (ctx) => {
    requireAuth(ctx);
    return goldShareStatus();
  });

  router.post('/api/admin/gold-finger/share/resend', async (ctx) => {
    requireAuth(ctx);
    return resendGoldShare();
  });

  router.put('/api/admin/gold-finger/:date', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const b = ctx.body || {};
    const date = validGoldFingerDate(ctx.params.date);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) throw new HttpError(400, '周末休市，无需维护金手指数据');
    const yang = goldPercent(b.yang, '阳谱');
    const yin = 100 - yang;
    const position = goldPercent(b.position, '水位');
    if (!['gold', 'silver'].includes(b.finger)) throw new HttpError(400, '请选择金手指或银手指');
    if (!['up', 'down'].includes(b.trend)) throw new HttpError(400, '请选择趋势（上涨或下跌）');
    d.goldFingerRecords = Array.isArray(d.goldFingerRecords) ? d.goldFingerRecords : [];
    const now = Date.now();
    const record = {
      id: `gf_${date.replace(/-/g, '')}`,
      date,
      yin,
      yang,
      finger: b.finger,
      trend: b.trend,
      position,
      updatedAt: now,
    };
    const index = d.goldFingerRecords.findIndex((item) => item.date === date);
    if (index >= 0) d.goldFingerRecords[index] = record;
    else d.goldFingerRecords.push(record);
    db.save();
    return record;
  });

  router.delete('/api/admin/gold-finger/:date', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const date = validGoldFingerDate(ctx.params.date);
    const before = (d.goldFingerRecords || []).length;
    d.goldFingerRecords = (d.goldFingerRecords || []).filter((item) => item.date !== date);
    if (d.goldFingerRecords.length === before) throw new HttpError(404, '记录不存在');
    db.save();
    return { ok: true };
  });

  // 批量注入：首次初始化覆盖本批数据；完成后历史日期只补缺，数组最后一项始终允许更新。
  router.post('/api/admin/gold-finger/import', (ctx) => {
    requireAuth(ctx);
    const imported = parseGoldFingerImport((ctx.body || {}).jsonText);
    const d = db.get();
    d.goldFingerRecords = Array.isArray(d.goldFingerRecords) ? d.goldFingerRecords : [];
    const recordsByDate = new Map(d.goldFingerRecords.map((item) => [item.date, item]));
    const orderedImported = imported.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const inheritedFingerFor = (date) => {
      const previous = Array.from(recordsByDate.values())
        .filter((item) => String(item.date) < date && ['gold', 'silver'].includes(item.finger))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      return previous && previous.finger;
    };
    const nextImportedFingerFor = (date) => {
      const next = orderedImported.find((item) => String(item.date) > date && item.finger);
      return next && next.finger;
    };
    const latestSourceIndex = imported.length - 1;
    const initializing = d.goldFingerImportInitialized !== true;
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let initialFingerInferred = 0;
    orderedImported.forEach((item) => {
      const existing = recordsByDate.get(item.date);
      // 首次初始化覆盖整批数据；之后只有原数组末项会更新已有记录。
      if (existing && !initializing && item.sourceIndex !== latestSourceIndex) {
        skipped += 1;
        return;
      }
      const inherited = inheritedFingerFor(item.date);
      const finger = item.finger || inherited || nextImportedFingerFor(item.date);
      if (!finger) throw new HttpError(400, `${item.date}使用“-”时需要存在前一个交易日或后续首个金/银手指数据`);
      if (!item.finger && !inherited) initialFingerInferred += 1;
      const record = {
        id: `gf_${item.date.replace(/-/g, '')}`,
        date: item.date,
        yang: item.yang,
        yin: item.yin,
        finger,
        trend: item.trend,
        position: item.position,
        updatedAt: Date.now(),
      };
      if (existing) {
        const index = d.goldFingerRecords.findIndex((entry) => entry.date === item.date);
        d.goldFingerRecords[index] = record;
        updated += 1;
      } else {
        d.goldFingerRecords.push(record);
        created += 1;
      }
      recordsByDate.set(item.date, record);
    });
    d.goldFingerImportInitialized = true;
    db.save();
    return {
      initializing,
      created,
      updated,
      skipped,
      initialFingerInferred,
      latestDate: imported[latestSourceIndex].date,
      total: d.goldFingerRecords.length,
    };
  });

  router.get('/api/admin/gold-finger-banners', (ctx) => {
    requireAuth(ctx);
    return db.get().goldFingerBanners || [];
  });

  router.put('/api/admin/gold-finger-banners', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const items = (ctx.body || {}).banners;
    if (!Array.isArray(items) || items.length > 10) throw new HttpError(400, '轮播图最多10张');
    const seen = new Set();
    d.goldFingerBanners = items.map((item, index) => {
      const image = String(item && item.image || '').trim();
      const noteId = String(item && item.noteId || '').trim();
      if (!image || !/^(https?:\/\/|\/uploads\/)/i.test(image)) throw new HttpError(400, `第${index + 1}张轮播图图片无效`);
      if (!d.notes.some((note) => note.id === noteId && note.type === 'ad')) throw new HttpError(400, `第${index + 1}张轮播图请选择广告类型笔记`);
      let id = String(item.id || '').trim();
      if (!id || seen.has(id)) id = 'gfb_' + Date.now() + '_' + index + '_' + crypto.randomBytes(2).toString('hex');
      seen.add(id);
      return { id, image, noteId };
    });
    db.save();
    return d.goldFingerBanners;
  });

  // ---------- 笔记 ----------
  router.get('/api/admin/dark-fund-midday-ranking',ctx=>{requireAuth(ctx);return {ranking:middayRanking.latest(),sync:middayRanking.getStatus()};});
  router.post('/api/admin/dark-fund-midday-ranking/generate',ctx=>{requireAuth(ctx);return middayRanking.manualSync();});
  router.get('/api/admin/livetable/status', ctx => { requireAuth(ctx); return liveTableSync.getStatus(); });
  router.post('/api/admin/livetable/sync', ctx => { requireAuth(ctx); return liveTableSync.syncNow(); });
  router.post('/api/admin/live-replay/:id/send-robot', async ctx => {
    requireAuth(ctx);
    try { return await liveReplay.robot.send(ctx.params.id, true); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.get('/api/admin/live-replay/status', async ctx => {
    requireAuth(ctx);
    if (liveReplay.backfillMissingManualJobs(db.get())) await db.save();
    return liveReplay.list();
  });
  router.post('/api/admin/live-replay/check', ctx => { requireAuth(ctx); return liveReplay.environment(); });
  router.post('/api/admin/live-replay/config', async ctx => {
    requireAuth(ctx);
    if (typeof ctx.body?.enabled !== 'boolean') throw new HttpError(400, '请选择启用或暂停');
    try { return await liveReplay.setEnabled(ctx.body.enabled); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.post('/api/admin/live-replay/:id/pause', async ctx => {
    requireAuth(ctx);
    if (typeof ctx.body?.paused !== 'boolean') throw new HttpError(400, '请选择停止或恢复此课程');
    try { return await liveReplay.setTaskPaused(ctx.params.id, ctx.body.paused); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.post('/api/admin/live-replay/:id/retry', async ctx => {
    requireAuth(ctx);
    try { return await liveReplay.retry(ctx.params.id); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.post('/api/admin/live-replay/:id/reset', async ctx => {
    requireAuth(ctx);
    if (ctx.body?.confirmed !== true) throw new HttpError(400, '请确认重置');
    try { return await liveReplay.reset(ctx.params.id); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.post('/api/admin/live-replay/:id/source', async ctx => {
    requireAuth(ctx);
    if (ctx.body?.confirmed !== true || typeof ctx.body?.url !== 'string' || ctx.body.url.length > 2048) throw new HttpError(400, '请确认并填写课程回放地址');
    try { return await liveReplay.supplementSource(ctx.params.id, ctx.body.url.trim()); }
    catch (e) { throw new HttpError(400, e.message); }
  });
  router.get('/api/admin/course-free-teacher', (ctx) => {
    requireAuth(ctx);
    const data = db.get();
    const policy = require('../course-policy');
    policy.ensureRotation(data);
    return {
      date: data.courseFreeRotation?.date || '',
      selected: policy.freeTeacher(data),
      options: policy.freeTeacherOptions(data),
      allFreeActive: !!policy.allLiveCoursesFreeUntil(data),
    };
  });
  router.put('/api/admin/course-free-teacher', (ctx) => {
    requireAuth(ctx);
    const data = db.get();
    const policy = require('../course-policy');
    try {
      const choice = policy.setFreeTeacher(data, ctx.body?.teacher);
      db.save();
      return {
        ...choice,
        label: policy.teacherLabel(choice.teacher),
        options: policy.freeTeacherOptions(data),
        allFreeActive: !!policy.allLiveCoursesFreeUntil(data),
      };
    } catch (error) {
      throw new HttpError(400, error.message);
    }
  });

  router.get('/api/admin/notes', (ctx) => {
    requireAuth(ctx);
    const data=db.get(), policy=require('../course-policy'), live=require('../live-course');
    if(policy.ensureRotation(data))db.save();
    return data.notes.map(note=>live.isLiveCourse(note)?{...note,freePolicy:'daily_teacher',effectiveFree:policy.isFree(note,data),dailyFreeTeacher:policy.freeTeacher(data)}:note);
  });

  router.post('/api/admin/notes', async (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const b = ctx.body || {};
    const officialAuthors = d.users.filter((u) => u.official === true);
    const author = b.authorId
      ? officialAuthors.find((u) => u.id === b.authorId)
      : officialAuthors[0];
    if (!author) throw new HttpError(400, '请选择有效的官方作者账号');
    const resolved = resolveCategory(d, b.category, b.type);
    const type = resolved.type;
    const hasProviderFields = Object.prototype.hasOwnProperty.call(b, 'baiduUrl')
      || Object.prototype.hasOwnProperty.call(b, 'quarkUrl');
    const links = normalizeResourceLinks(b, type, !hasProviderFields);
    const note = {
      id: 'n' + Date.now(),
      authorId: author.id,
      author: { id: author.id, name: author.name, avatar: author.avatar },
      category: resolved.category,
      type,
      ...links,
      ...(type==='live'?{liveSourceStatus:0,liveSourceFuture:true,liveDate:String(b.liveStartTime || '').slice(0,10),liveStartTime:String(b.liveStartTime || ''),liveAnchors:Array.isArray(b.liveAnchors)?b.liveAnchors:[]} : {}),
      title: b.title || '未命名',
      content: b.content || '',
      ...noteDisclaimer(b),
      images: b.images || [],
      cover: (b.images && b.images[0]) || b.cover || '',
      coverRatio: b.coverRatio || 1.25,
      tags: normalizeTags(b.tags),
      likes: Number.isFinite(Number(b.likes)) ? Math.max(0, Math.round(Number(b.likes))) : crypto.randomInt(5, 101),
      collects: Number.isFinite(Number(b.collects)) ? Math.max(0, Math.round(Number(b.collects))) : crypto.randomInt(5, 101),
      riskDisclaimerEnabled: type === 'live' ? true : b.riskDisclaimerEnabled !== false,
      visible: b.visible === true,
      free: type === 'live' ? b.free !== false : b.free === true,
      video: false,
      time: Date.now(),
    };
    d.notes.unshift(note);
    notifyFollowersOfNote(d, note);
    const queued = liveReplay.robot.track(note);
    await db.save();
    if (queued) liveReplay.robot.kick();
    return note;
  });

  router.put('/api/admin/notes/bulk-author', async (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const b = ctx.body || {};
    const noteIds = Array.isArray(b.noteIds)
      ? [...new Set(b.noteIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (!noteIds.length) throw new HttpError(400, '请至少选择一篇笔记');
    if (noteIds.length > 5000) throw new HttpError(400, '单次最多修改5000篇笔记');
    const author = d.users.find((user) => user.id === b.authorId && user.official === true);
    if (!author) throw new HttpError(400, '请选择有效的官方作者账号');
    const selected = new Set(noteIds);
    const updatedIds = new Set();
    for (const note of d.notes) {
      if (!selected.has(note.id)) continue;
      note.authorId = author.id;
      note.author = { id: author.id, name: author.name, avatar: author.avatar };
      updatedIds.add(note.id);
    }
    if (!updatedIds.size) throw new HttpError(404, '所选笔记不存在');
    await db.save();
    return {
      updated: updatedIds.size,
      missingIds: noteIds.filter((id) => !updatedIds.has(id)),
      author: { id: author.id, name: author.name, avatar: author.avatar },
    };
  });

  router.put('/api/admin/notes/:id', async (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const i = d.notes.findIndex((n) => n.id === ctx.params.id);
    if (i < 0) throw new HttpError(404, 'not found');
    const b = ctx.body || {};
    const wasVisible = d.notes[i].visible !== false;
    const note = { ...d.notes[i], ...b, ...noteDisclaimer(b) };
    const requestedCategory = Object.prototype.hasOwnProperty.call(b, 'category')
      ? b.category
      : (Object.prototype.hasOwnProperty.call(b, 'type') ? typeLabel(b.type) : note.category);
    const resolved = resolveCategory(d, requestedCategory, note.type);
    note.type = resolved.type;
    note.category = resolved.category;
    if (note.type === 'live') {
      note.riskDisclaimerEnabled = true;
    } else if (Object.prototype.hasOwnProperty.call(b, 'riskDisclaimerEnabled')) {
      note.riskDisclaimerEnabled = b.riskDisclaimerEnabled === true;
    }
    if (Object.prototype.hasOwnProperty.call(b, 'visible')) {
      note.visible = b.visible !== false;
    } else if (typeof note.visible !== 'boolean') {
      note.visible = false;
    }
    if (Object.prototype.hasOwnProperty.call(b, 'tags')) note.tags = normalizeTags(b.tags);
    if (Object.prototype.hasOwnProperty.call(b, 'free')) {
      note.free = b.free === true;
    } else if (typeof note.free !== 'boolean') {
      note.free = false;
    }
    const hasProviderFields = Object.prototype.hasOwnProperty.call(b, 'baiduUrl')
      || Object.prototype.hasOwnProperty.call(b, 'quarkUrl');
    Object.assign(note, normalizeResourceLinks(note, note.type, !hasProviderFields));
    if (note.type === 'live') {
      note.liveDate=String(note.liveStartTime || '').slice(0,10);
      note.title=require('../live-course').courseTitle(note.title,note.liveStartTime);
      note.content=require('../live-course').courseContent(note.content);
    }
    delete note.resourceKind;
    delete note.liveUrl;
    delete note.comments;
    delete note.commentList;
    if (d.settings && d.settings.featuredNoteId === note.id && note.type !== 'gold') {
      throw new HttpError(400, '加号入口笔记必须保持为金手指类型');
    }
    if ((d.goldFingerBanners || []).some((item) => item.noteId === note.id) && note.type !== 'ad') {
      throw new HttpError(400, '该笔记正在被金手指Banner使用，必须保持为广告类型');
    }
    if (b.authorId) {
      const a = d.users.find((u) => u.id === b.authorId && u.official === true);
      if (!a) throw new HttpError(400, '请选择有效的官方作者账号');
      note.authorId = a.id;
      note.author = { id: a.id, name: a.name, avatar: a.avatar };
    }
    if (Array.isArray(b.images)) note.cover = b.images[0] || '';
    const queued = liveReplay.robot.track(note, d.notes[i]);
    d.notes[i] = note;
    liveReplay.recordManualBackfill(d, note);
    if (!wasVisible && note.visible !== false) notifyFollowersOfNote(d, note);
    await db.save();
    if (queued) liveReplay.robot.kick();
    return note;
  });

  router.delete('/api/admin/notes/:id', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    if ((d.goldFingerBanners || []).some((item) => item.noteId === ctx.params.id)) {
      throw new HttpError(400, '该笔记正在被金手指Banner使用，请先修改或删除对应Banner');
    }
    if (d.settings && d.settings.featuredNoteId === ctx.params.id) {
      const nextGold = d.notes.find((n) => n.id !== ctx.params.id && n.type === 'gold');
      if (!nextGold) throw new HttpError(400, '请先新增另一篇金手指内容再删除');
      d.settings.featuredNoteId = nextGold.id;
    }
    const replayRooms = Object.values(d.liveTableRooms || {}).filter(room => room.noteId === ctx.params.id);
    for (const room of replayRooms) delete d.liveReplayJobs?.[room.room];
    delete d.liveReplaySources?.[ctx.params.id];
    d.notes = d.notes.filter((n) => n.id !== ctx.params.id);
    db.save();
    return { ok: true };
  });

  // ---------- 用户 ----------
  const adminUserView = (user) => {
    const { webPasswordHash, webPasswordSalt, ...safe } = user;
    return { ...safe, webPasswordSet: Boolean(webPasswordHash && webPasswordSalt) };
  };
  router.get('/api/admin/users', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    let changed = false;
    d.users.forEach((user) => { if (refreshDarkFundQuota(user).changed) changed = true; });
    if (changed) db.save();
    return d.users.slice().sort((a, b) => {
      const aNew = Array.isArray(a.tags) && a.tags.includes('new') ? 1 : 0;
      const bNew = Array.isArray(b.tags) && b.tags.includes('new') ? 1 : 0;
      return bNew - aNew || (b.createdAt || 0) - (a.createdAt || 0);
    }).map(adminUserView);
  });

  router.get('/api/admin/notifications/summary', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    return {
      pointAnomalies: (d.pointAnomalies || []).filter((item) => item.status !== 'RESOLVED').length,
      pendingWithdrawals: (d.withdrawals || []).filter((item) => item.status === 'PENDING').length,
      approvedWithdrawals: (d.withdrawals || []).filter((item) => item.status === 'APPROVED').length,
    };
  });

  router.get('/api/admin/operation-logs', (ctx) => {
    requireAuth(ctx);
    return (db.get().adminOperationLogs || []).slice().sort((a, b) => b.createdAt - a.createdAt);
  });

  router.post('/api/admin/users', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const b = ctx.body || {};
    const phone = String(b.phone || '').replace(/\D/g, '');
    const temporaryPassword = generateTemporaryPassword();
    if (!/^1\d{10}$/.test(phone)) throw new HttpError(400, '请输入正确的手机号');
    if (d.users.some((item) => String(item.phone || '').replace(/\D/g, '') === phone)) throw new HttpError(409, '该手机号已绑定其他用户');
    if (temporaryPassword.length < 12 || temporaryPassword.length > 64) throw new HttpError(400, '临时密码必须为12到64位');
    const user = {
      id: 'u' + Date.now(),
      name: b.name || '新用户',
      avatar: b.avatar || 'https://app.nankaitechschool.com/assets/avatars/author-1.jpg',
      phone,
      phoneBoundAt: Date.now(),
      remark: String(b.remark || '').trim().slice(0, 200),
      follows: b.follows || 0,
      likes: b.likes || 0,
      goldExpire: 0,
      goldDarkFundLastUsedDate: '',
      goldQuotaGiftMigrated: true,
      serviceExpire: 0,
      servicePlan: '',
      courseAccessPermanent: false,
      official: b.official === true,
      isAgent: false,
      darkFundEnabled: true,
      decisionPioneerEnabled: false,
      mustChangeWebPassword: true,
      darkFundRemaining: 0,
      darkFundManualRemaining: 0,
      darkFundServiceRemaining: 0,
      createdAt: Date.now(),
      tags: b.official === true ? [] : ['new'],
    };
    setPassword(user, temporaryPassword);
    d.users.push(user);
    db.save();
    return { ...adminUserView(user), temporaryPassword };
  });

  router.post('/api/admin/users/:id/temporary-password', (ctx) => {
    requireAuth(ctx);
    const user = db.get().users.find((item) => item.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const temporaryPassword = generateTemporaryPassword();
    setPassword(user, temporaryPassword);
    user.mustChangeWebPassword = true;
    db.save();
    return { ...adminUserView(user), temporaryPassword };
  });

  router.put('/api/admin/users/:id', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const i = d.users.findIndex((u) => u.id === ctx.params.id);
    if (i < 0) throw new HttpError(404, 'not found');
    const update = { ...(ctx.body || {}) };
    const temporaryPassword = Object.prototype.hasOwnProperty.call(update, 'temporaryPassword')
      ? String(update.temporaryPassword || '') : '';
    delete update.temporaryPassword;
    delete update.webPasswordHash;
    delete update.webPasswordSalt;
    delete update.webPasswordUpdatedAt;
    delete update.mustChangeWebPassword;
    delete update.isAgent;
    delete update.agentSince;
    delete update.agentDisabledAt;
    if (Object.prototype.hasOwnProperty.call(update, 'remark')) {
      update.remark = String(update.remark || '').trim();
      if (update.remark.length > 200) throw new HttpError(400, '备注最多200个字符');
    }
    if (Object.prototype.hasOwnProperty.call(update, 'phone')) {
      update.phone = String(update.phone || '').replace(/\D/g, '');
      if (update.phone && !/^1\d{10}$/.test(update.phone)) throw new HttpError(400, '请输入正确的手机号');
      if (update.phone && d.users.some((user) => user.id !== ctx.params.id && String(user.phone || '').replace(/\D/g, '') === update.phone)) {
        throw new HttpError(409, '该手机号已绑定其他用户');
      }
      update.phoneBoundAt = update.phone ? Date.now() : 0;
    }
    if (Object.prototype.hasOwnProperty.call(update, 'official')) update.official = update.official === true;
    if (update.official === false && d.notes.some((n) => n.authorId === ctx.params.id)) {
      throw new HttpError(400, '该账号仍是笔记作者，请先更换对应笔记作者');
    }
    d.users[i] = { ...d.users[i], ...update };
    if (temporaryPassword) {
      if (temporaryPassword.length < 12 || temporaryPassword.length > 64) throw new HttpError(400, '临时密码必须为12到64位');
      setPassword(d.users[i], temporaryPassword);
      d.users[i].mustChangeWebPassword = true;
    }
    if (Object.prototype.hasOwnProperty.call(update, 'name') || Object.prototype.hasOwnProperty.call(update, 'avatar')) {
      d.notes.filter((note) => note.authorId === ctx.params.id).forEach((note) => {
        note.author = {
          ...(note.author || {}),
          id: d.users[i].id,
          name: d.users[i].name,
          avatar: d.users[i].avatar,
        };
      });
    }
    db.save();
    return adminUserView(d.users[i]);
  });

  router.put('/api/admin/users/:id/agent', (ctx) => {
    requireAuth(ctx);
    const user = db.get().users.find((item) => item.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const action = String((ctx.body || {}).action || '');
    if (!['open', 'cancel'].includes(action)) throw new HttpError(400, '请选择升级或取消代理');
    if (action === 'open') {
      user.isAgent = true;
      user.agentSince = Number(user.agentSince) || Date.now();
    } else {
      user.isAgent = false;
      user.agentDisabledAt = Date.now();
    }
    db.save();
    return adminUserView(user);
  });

  router.delete('/api/admin/users/:id', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    if (d.notes.some((n) => n.authorId === ctx.params.id)) {
      throw new HttpError(400, '该账号仍是笔记作者，不能删除');
    }
    d.users = d.users.filter((u) => u.id !== ctx.params.id);
    db.save();
    return { ok: true };
  });

  router.put('/api/admin/users/:id/course', async (ctx) => {
    requireAuth(ctx);
    const user = db.get().users.find(u => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const body = ctx.body || {};
    if (body.action === 'open') {
      const days = Number(body.days);
      if (![30, 365].includes(days)) throw new HttpError(400, '请选择一个月（30天）或一年（365天）');
      if (user.courseAccessPermanent) throw new HttpError(409, '该用户已有永久课程权益');
      activateCourse(user, days);
    } else if (body.action === 'cancel') {
      user.courseExpire = 0;
      user.courseAccessPermanent = false;
      // Do not revoke gold bought or gifted through a separate entitlement.
    } else throw new HttpError(400, 'action 须为 open/cancel');
    await db.save();
    return adminUserView(user);
  });

  // 金手指支持自定义天数；调整有效期不会重复赠送暗盘次数。
  router.put('/api/admin/users/:id/gold', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const user = d.users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const action = (ctx.body || {}).action;
    const active = Number(user.goldExpire) > Date.now();
    if (action === 'open' || action === 'set') {
      if (action === 'open' && active) throw new HttpError(409, '该用户已开通金手指');
      if (action === 'set' && !active) throw new HttpError(409, '该用户未开通金手指');
      let expireAt;
      if (ctx.body.expireDate !== undefined) {
        const date = String(ctx.body.expireDate).trim();
        expireAt = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T23:59:59.999+08:00`) : NaN;
        const normalized = Number.isFinite(expireAt) ? new Date(expireAt + 8 * 3600 * 1000).toISOString().slice(0, 10) : '';
        if (normalized !== date || !Number.isFinite(expireAt)) throw new HttpError(400, '请选择正确的金手指到期日期');
        if (expireAt <= Date.now() || expireAt > Date.now() + 3651 * 86400000) throw new HttpError(400, '到期日期须在当前时间之后、十年以内');
      } else {
        const days = ctx.body.days === undefined ? 360 : Number(ctx.body.days);
        if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HttpError(400, '金手指有效天数须为1至3650的整数');
        expireAt = Date.now() + days * 86400000;
      }
      user.goldExpire = expireAt;
      if (action === 'open') {
        addManualDarkFundQuota(user, 5);
        user.goldQuotaGiftMigrated = true;
      }
      user.darkFundEnabled = true;
    } else if (action === 'cancel') {
      if (!active) throw new HttpError(409, '该用户未开通金手指');
      user.goldExpire = 0;
    } else {
      throw new HttpError(400, 'action 须为 open/set/cancel');
    }
    db.save();
    return user;
  });

  // 历史订阅用户可由管理员直接设置服务包到期日，无需生成礼品卡。
  router.put('/api/admin/users/:id/service', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const user = d.users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const body = ctx.body || {};
    const action = String(body.action || 'set');
    if (action === 'cancel') {
      user.serviceExpire = 0;
      user.servicePlan = '';
      refreshDarkFundQuota(user);
      db.save();
      return user;
    }
    if (action !== 'set') throw new HttpError(400, 'action 须为 set/cancel');
    const expireDate = String(body.expireDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expireDate)) throw new HttpError(400, '请选择正确的服务包到期日期');
    const expireAt = Date.parse(`${expireDate}T23:59:59.999+08:00`);
    const normalizedDate = Number.isFinite(expireAt)
      ? new Date(expireAt + 8 * 3600 * 1000).toISOString().slice(0, 10)
      : '';
    if (normalizedDate !== expireDate) throw new HttpError(400, '服务包到期日期无效');
    if (expireAt <= Date.now()) throw new HttpError(400, '服务包到期时间必须晚于当前时间');
    const plan = String(body.plan || 'service_custom');
    if (!['service_month', 'service_year', 'service_custom'].includes(plan)) throw new HttpError(400, '请选择正确的服务包类型');
    const wasActive = Number(user.serviceExpire) > Date.now();
    user.serviceExpire = expireAt;
    user.servicePlan = plan;
    user.darkFundEnabled = true;
    if (!wasActive) {
      user.darkFundServicePeriodStart = Date.now();
      user.darkFundServicePeriodExpire = Math.min(expireAt, user.darkFundServicePeriodStart + 30 * 86400000);
      user.darkFundServiceRemaining = 15;
    }
    refreshDarkFundQuota(user);
    db.save();
    return user;
  });

  // 暗盘资金入口由后台人工开通；首次开通附加10次永久后台次数，关闭后入口立即隐藏。
  router.put('/api/admin/users/:id/dark-funds', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const user = d.users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const action = (ctx.body || {}).action;
    const active = user.darkFundEnabled === true;
    const quota = refreshDarkFundQuota(user);
    if (action === 'open') {
      if (active) throw new HttpError(409, '该用户已开通暗盘资金入口');
      user.darkFundEnabled = true;
      if (quota.total < 1) {
        setManualDarkFundQuota(user, 10);
        pushNotification(d, user.id, {
          type: 'dark_recharge',
          title: '暗盘次数充值成功',
          content: '后台已为你开通暗盘资金，并添加10次长期有效查询次数',
          targetType: 'dark_home',
          dedupeKey: `admin-dark-open:${user.id}:${Date.now()}`,
        });
      }
    } else if (action === 'cancel') {
      if (!active) throw new HttpError(409, '该用户未开通暗盘资金入口');
      user.darkFundEnabled = false;
    } else {
      throw new HttpError(400, 'action 须为 open/cancel');
    }
    db.save();
    return user;
  });

  router.put('/api/admin/users/:id/dark-funds/monthly', async (ctx) => {
    requireAuth(ctx);
    const user = db.get().users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const action = (ctx.body || {}).action;
    const active = closeDarkFundActiveAt(user);
    if (action === 'open' || action === 'renew') {
      if (action === 'open' && active) throw new HttpError(409, '已开通普通查询包月，请选择续期');
      if (action === 'renew' && !active) throw new HttpError(409, '普通查询包月未生效，请选择开通');
      activateCloseDarkFund(user);
    } else if (action === 'unlock') {
      if (!active) throw new HttpError(409, '普通查询套餐未生效');
      user.darkFundCloseUnlockedDate = closeDarkFundDay();
      user.darkFundCloseUnlockedAt = Date.now();
    } else if (action === 'cancel') {
      user.darkFundCloseExpire = 0;
    } else {
      throw new HttpError(400, 'action 须为 open/renew/unlock/cancel');
    }
    await db.save();
    return user;
  });

  router.put('/api/admin/users/:id/dark-funds/quota', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const user = d.users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const remaining = Number((ctx.body || {}).remaining);
    if (!Number.isInteger(remaining) || remaining < 0 || remaining > 100000) {
      throw new HttpError(400, '查询次数必须是0到100000之间的整数');
    }
    const before = refreshDarkFundQuota(user).manual;
    setManualDarkFundQuota(user, remaining);
    if (remaining > before) {
      pushNotification(d, user.id, {
        type: 'dark_recharge',
        title: '暗盘次数充值成功',
        content: `后台已添加${remaining - before}次长期有效查询次数，当前长期有效${remaining}次`,
        targetType: 'dark_home',
        dedupeKey: `admin-dark-quota:${user.id}:${remaining}:${Date.now()}`,
      });
    }
    db.save();
    return user;
  });

  // “决策查询”是盘中采集器查询的独立权限，不随暗盘盘后权限自动开通。
  router.put('/api/admin/users/:id/decision-pioneer', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const user = d.users.find((u) => u.id === ctx.params.id);
    if (!user) throw new HttpError(404, '用户不存在');
    const action = String((ctx.body || {}).action || '');
    const active = user.decisionPioneerEnabled === true;
    if (action === 'open') {
      if (active) throw new HttpError(409, '该用户已开通决策查询');
      user.decisionPioneerEnabled = true;
    } else if (action === 'cancel') {
      if (!active) throw new HttpError(409, '该用户未开通决策查询');
      user.decisionPioneerEnabled = false;
    } else {
      throw new HttpError(400, 'action 须为 open/cancel');
    }
    db.save();
    return user;
  });

  router.get('/api/admin/dark-fund-orders', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    return (d.darkFundOrders || []).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((order) => {
      const user = d.users.find((item) => item.id === order.userId);
      return {
        ...order,
        error: order.collectorError || order.dispatchError || '',
        user: user ? { id: user.id, name: user.name, phone: user.phone || '' } : null,
      };
    });
  });

  // ---------- 微信支付订单 ----------
  router.get('/api/admin/payment-orders', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    return (d.paymentOrders || [])
      .slice()
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .map((order) => {
        const user = (d.users || []).find((item) => item.id === order.userId);
        return {
          ...paymentOrderView(order, { admin: true }),
          user: user ? { id: user.id, name: user.name, phone: user.phone || '' } : null,
        };
      });
  });

  router.post('/api/admin/dark-fund-orders/:id/retry', async (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const order = (d.darkFundOrders || []).find((item) => item.id === ctx.params.id);
    if (!order) throw new HttpError(404, '工单不存在');
    if (!['FAILED', 'DISPATCH_FAILED'].includes(order.status)) throw new HttpError(409, '只有失败工单可以人工重试');
    order.status = 'CREATED';
    order.dispatchError = '';
    order.collectorError = '';
    order.failedAt = 0;
    order.manualRetryAt = Date.now();
    order.manualRetryCount = (Number(order.manualRetryCount) || 0) + 1;
    db.save();
    await db.flush();
    try {
      const { dispatchStockAnalysis } = require('../collector-client');
      const accepted = await dispatchStockAnalysis(order);
      if (order.status !== 'READY' && order.status !== 'SUCCESS') {
        order.status = 'QUEUED';
        order.dispatchedAt = Date.now();
        order.collectorStatus = accepted.status;
      }
      db.save();
      return { ok: true, status: order.status };
    } catch (error) {
      if (order.status !== 'READY' && order.status !== 'SUCCESS') {
        order.status = 'DISPATCH_FAILED';
        order.dispatchError = error.message || '无法连接采集机';
        order.failedAt = Date.now();
        db.save();
      }
      throw new HttpError(error.status || 502, order.dispatchError || error.message);
    }
  });

  // ---------- 积分流水 / 提现人工审核 ----------
  router.get('/api/admin/point-ledger', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const rows = [];
    Object.keys(d.userState || {}).forEach((userId) => {
      const account = pointAccount(userId);
      const user = d.users.find((item) => item.id === userId);
      account.transactions.forEach((transaction) => rows.push({
        ...transaction,
        user: user ? { id: user.id, name: user.name, phone: user.phone || '' } : { id: userId, name: '用户不存在', phone: '' },
      }));
    });
    return rows.sort((a, b) => (b.time || 0) - (a.time || 0));
  });

  router.get('/api/admin/point-anomalies', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    d.pointAnomalies = Array.isArray(d.pointAnomalies) ? d.pointAnomalies : [];
    return d.pointAnomalies.slice().sort((a, b) => b.createdAt - a.createdAt).map((item) => {
      const user = d.users.find((candidate) => candidate.id === item.userId);
      return { ...item, user: user ? { id: user.id, name: user.name, phone: user.phone || '' } : null };
    });
  });

  router.put('/api/admin/point-anomalies/:id/resolve', (ctx) => {
    requireAuth(ctx);
    const anomaly = (db.get().pointAnomalies || []).find((item) => item.id === ctx.params.id);
    if (!anomaly) throw new HttpError(404, '异常记录不存在');
    anomaly.status = 'RESOLVED';
    anomaly.resolvedAt = Date.now();
    anomaly.resolveNote = String((ctx.body || {}).note || '').trim().slice(0, 200);
    db.save();
    return anomaly;
  });

  router.get('/api/admin/withdrawals', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    d.withdrawals = Array.isArray(d.withdrawals) ? d.withdrawals : [];
    return d.withdrawals.slice().sort((a, b) => b.createdAt - a.createdAt).map((item) => {
      const user = d.users.find((candidate) => candidate.id === item.userId);
      const account = pointAccount(item.userId);
      return {
        ...item,
        currentBalance: account.balance,
        user: user ? { id: user.id, name: user.name, avatar: user.avatar, phone: user.phone || '' } : null,
      };
    });
  });

  router.put('/api/admin/withdrawals/:id/review', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const withdrawal = (d.withdrawals || []).find((item) => item.id === ctx.params.id);
    if (!withdrawal) throw new HttpError(404, '提现申请不存在');
    const action = String((ctx.body || {}).action || '').toLowerCase();
    const note = String((ctx.body || {}).note || '').trim().slice(0, 200);
    const account = pointAccount(withdrawal.userId);
    const invalid = (message) => {
      appendAnomaly(withdrawal.userId, 'INVALID_REVIEW_STATE', message, {
        withdrawalId: withdrawal.id, status: withdrawal.status, action,
      });
      db.save();
      throw new HttpError(409, message);
    };
    if (action === 'approve') {
      if (withdrawal.status !== 'PENDING') invalid('只有待审核申请可以通过');
      withdrawal.status = 'APPROVED';
      withdrawal.reviewedAt = Date.now();
    } else if (action === 'reject') {
      if (!['PENDING', 'APPROVED'].includes(withdrawal.status)) invalid('当前状态不能拒绝');
      if (withdrawal.refunded) invalid('该申请已退回积分');
      appendPointTransaction(account, {
        type: 'withdraw_refund', title: '提现拒绝（积分退回）', delta: Number(withdrawal.points), relatedId: withdrawal.id,
      });
      withdrawal.status = 'REJECTED';
      withdrawal.refunded = true;
      withdrawal.refundedAt = Date.now();
      withdrawal.reviewedAt = Date.now();
    } else if (action === 'paid') {
      if (withdrawal.status !== 'APPROVED') invalid('只有审核通过的申请可以确认打款');
      withdrawal.status = 'PAID';
      withdrawal.paidAt = Date.now();
    } else {
      throw new HttpError(400, 'action 须为 approve/reject/paid');
    }
    withdrawal.reviewNote = note;
    withdrawal.updatedAt = Date.now();
    db.save();
    return withdrawal;
  });

  // ---------- 分类 ----------
  router.get('/api/admin/categories', (ctx) => { requireAuth(ctx); return db.get().categories; });

  router.post('/api/admin/categories', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const name = cleanCategory((ctx.body || {}).name);
    if (!name) throw new HttpError(400, '请输入笔记类型名称');
    if (name.length > 12) throw new HttpError(400, '笔记类型名称不能超过12个字');
    if (d.categories.includes(name)) throw new HttpError(400, '该笔记类型已存在');
    d.categories.push(name);
    db.save();
    return d.categories;
  });

  router.put('/api/admin/categories/:name', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const oldName = cleanCategory(ctx.params.name);
    const name = cleanCategory((ctx.body || {}).name);
    if (baseCategories.includes(oldName)) throw new HttpError(400, '资料、课程、金手指、广告为系统类型，不能修改');
    if (!d.categories.includes(oldName)) throw new HttpError(404, '笔记类型不存在');
    if (!name) throw new HttpError(400, '请输入笔记类型名称');
    if (name.length > 12) throw new HttpError(400, '笔记类型名称不能超过12个字');
    if (d.categories.some((item) => item !== oldName && item === name)) throw new HttpError(400, '该笔记类型已存在');
    d.categories[d.categories.indexOf(oldName)] = name;
    d.notes.filter((note) => note.category === oldName).forEach((note) => { note.category = name; });
    db.save();
    return d.categories;
  });

  router.delete('/api/admin/categories/:name', (ctx) => {
    requireAuth(ctx);
    const d = db.get();
    const name = cleanCategory(ctx.params.name);
    if (baseCategories.includes(name)) throw new HttpError(400, '资料、课程、金手指、广告为系统类型，不能删除');
    if (!d.categories.includes(name)) throw new HttpError(404, '笔记类型不存在');
    if (d.notes.some((note) => note.category === name)) throw new HttpError(400, '该类型下还有笔记，请先更换笔记类型');
    d.categories = d.categories.filter((item) => item !== name);
    db.save();
    return d.categories;
  });
};
