// server/src/util.js —— 公共辅助

const { resourceList } = require('./resource-links');
const { refreshDarkFundQuota, serviceActiveAt, closeDarkFundActiveAt } = require('./membership');

function goldAccess(user) {
  return !!user;
}

function reviewModeEnabled(data) {
  return !!(data && data.settings && data.settings.reviewModeEnabled === true);
}

function webClient(ctx) {
  return String(ctx && ctx.headers && ctx.headers['x-client-surface'] || '').trim().toLowerCase() === 'web';
}

function reviewModeApplies(ctx, data) {
  return reviewModeEnabled(data) && !webClient(ctx);
}

// 对外输出的用户对象（隐藏登录标识及已停用的旧会员字段）
function pubUser(user) {
  if (!user) return user;
  const darkFundQuota = refreshDarkFundQuota(user);
  const {
    wxOpenId, wxWebOpenId, wxUnionId, phone, phoneCountryCode, phoneBoundAt,
    webPasswordHash, webPasswordSalt, webPasswordUpdatedAt,
    vip, vipPlan, vipExpire, vipPermanent, vipActivatedAt,
    darkFundVipRemaining, darkFundVipMonth,
    darkFundServiceMonth, darkFundServicePeriodStart, darkFundServicePeriodExpire,
    goldQuotaGiftMigrated, bundledGoldRepairV1,
    desc, profileDescCustomized, fans, lastLoginDay, lastLoginDate, loginStreak,
    ...safe
  } = user;
  return {
    ...safe,
    isAgent: user.isAgent === true,
    webPasswordSet: Boolean(webPasswordHash && webPasswordSalt),
    goldActive: true,
    goldAccess: true,
    courseAccess: require('./course-policy').courseAccess(user),
    serviceActive: serviceActiveAt(user),
    rewardedAdExempt: serviceActiveAt(user),
    darkFundUnlimited: serviceActiveAt(user),
    darkFundEnabled: serviceActiveAt(user) || user.darkFundEnabled === true,
    decisionPioneerEnabled: user.decisionPioneerEnabled === true,
    darkFundRemaining: darkFundQuota.total,
    darkFundServiceRemaining: darkFundQuota.service,
    darkFundServiceExpireAt: darkFundQuota.serviceExpireAt,
    darkFundManualRemaining: darkFundQuota.manual,
    darkFundCloseMonthlyActive: closeDarkFundActiveAt(user),
    darkFundCloseExpire: closeDarkFundActiveAt(user) ? Number(user.darkFundCloseExpire) : 0,
  };
}

// 小程序内容接口不直接暴露网盘地址
function pubNote(note, data = { notes: [] }) {
  if (!note) return note;
  const { courseUrl, baiduUrl, quarkUrl, room_id, roomId, link, play, liveUrl, resourceKind, ...safe } = note;
  const live = require('./live-course');
  const policy = require('./course-policy');
  const free = policy.isFree(note, data && typeof data === 'object' ? data : {notes:[]});
  const teacherNames=[...new Set([
    ...(Array.isArray(data?.liveTableAnchors)?data.liveTableAnchors:[]),
    ...(Array.isArray(data?.notes)?data.notes.flatMap(item=>Array.isArray(item.liveAnchors)?item.liveAnchors:[]):[]),
  ].map(name=>String(name||'').trim()).filter(Boolean))];
  const tags = live.isLiveCourse(note) ? [
    ...live.courseState(note).liveTags,
    ...(free ? [{key:'free',label:'免费课程'}] : []),
    ...[...new Set((note.liveAnchors||[]).map(name=>policy.teacherLabel(name,teacherNames)).filter(Boolean))].map((label,i)=>({key:'teacher-'+i,label})),
  ] : [];
  return {
    ...safe,
    ...(live.isLiveCourse(note) ? { ...live.courseState(note), title: live.courseTitle(note.title, note.liveStartTime), content: live.courseDisplayContent(note) } : (resourceKind ? { resourceKind } : {})),
    // Live-course text is already composed server-side; old clients must not append it again.
    riskDisclaimerEnabled: live.isLiveCourse(note) ? false : note.riskDisclaimerEnabled !== false,
    hasResource: resourceList(note).length > 0,
    free,
    ...(live.isLiveCourse(note) ? { liveTags: tags } : {}),
  };
}

function pubSettings(data) {
  const notes = (data && data.notes) || [];
  const raw = (data && data.settings) || {};
  const reviewMode = reviewModeEnabled(data);
  const featured = !reviewMode
    ? notes.find((n) => n.id === raw.featuredNoteId && n.type === 'gold' && n.visible !== false)
      || notes.find((n) => n.type === 'gold' && n.visible !== false)
    : null;
  const publicAdUnitId = (value) => {
    const id = String(value || '').trim();
    return /^adunit-[a-zA-Z0-9_-]+$/.test(id) && !/x{4,}/i.test(id) ? id : '';
  };
  return {
    reviewModeEnabled: reviewMode,
    rewardedAdEnabled: raw.rewardedAdEnabled === true,
    goldFingerEntryEnabled: !reviewMode,
    tonghuaHotEnabled: raw.tonghuaHotEnabled === true,
    calendarEnabled: raw.calendarEnabled === true,
    darkFundRankingEnabled: raw.darkFundRankingEnabled === true,
    rewardedVideoAdUnitId: publicAdUnitId(raw.rewardedVideoAdUnitId),
    goldRewardedVideoAdUnitId: publicAdUnitId(raw.goldRewardedVideoAdUnitId),
    articleAdUnitId: publicAdUnitId(raw.articleAdUnitId),
    goldFingerAdUnitId: publicAdUnitId(raw.goldFingerAdUnitId),
    goldFingerInterstitialAdUnitId: publicAdUnitId(raw.goldFingerInterstitialAdUnitId),
    darkFundsQueryAdUnitId: publicAdUnitId(raw.darkFundsQueryAdUnitId),
    darkFundsHistoryAdUnitId: publicAdUnitId(raw.darkFundsHistoryAdUnitId),
    darkFundsCloseInterstitialAdUnitId: publicAdUnitId(raw.darkFundsCloseInterstitialAdUnitId),
    darkFundsRankingInterstitialAdUnitId: publicAdUnitId(raw.darkFundsRankingInterstitialAdUnitId),
    darkFundsCloseBannerAdUnitId: publicAdUnitId(raw.darkFundsCloseBannerAdUnitId),
    profileAdUnitId: publicAdUnitId(raw.profileAdUnitId),
    profileBottomAdUnitId: publicAdUnitId(raw.profileBottomAdUnitId),
    messageCenterAdUnitId: publicAdUnitId(raw.messageCenterAdUnitId),
    messageCenterBottomAdUnitId: publicAdUnitId(raw.messageCenterBottomAdUnitId),
    featuredNoteId: featured ? featured.id : '',
  };
}

module.exports = { goldAccess, pubUser, pubNote, pubSettings, reviewModeEnabled, reviewModeApplies, webClient };
