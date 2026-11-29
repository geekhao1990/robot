// server/src/routes/public.js —— 小程序只读接口
const db = require('../db');
const { goldAccess, pubUser, pubNote, pubSettings, reviewModeApplies, webClient } = require('../util');
const auth = require('../auth');
const { typeLabel } = require('../content-types');
const { resourceList } = require('../resource-links');
const { canViewNote, findViewableNote, isDarkFundNote, isPrivateDarkFundNote } = require('../note-access');
const goldFingerSync = require('../gold-finger-sync');
const goldShare = require('../gold-share');
const { isLiveCourse, today } = require('../live-course');
const analytics = require('../analytics');
function contentData() {
  const data=db.get();
  if(require('../course-policy').ensureRotation(data))db.save();
  return data;
}

module.exports = function register(router, HttpError) {
  const requireReader = (ctx) => {
    const uid = auth.userIdFor(ctx.headers.authorization);
    if (!uid) throw new HttpError(401, '请先登录');
    const user = db.get().users.find((u) => u.id === uid);
    if (!user) throw new HttpError(401, '用户不存在');
    return user;
  };
  const optionalReader = (ctx, data = db.get()) => {
    const uid = auth.userIdFor(ctx.headers && ctx.headers.authorization);
    return uid ? data.users.find((u) => u.id === uid) || null : null;
  };
  const requireGoldAccess = (ctx) => {
    if (reviewModeApplies(ctx, db.get())) throw new HttpError(403, '功能暂未开放');
    const reader = requireReader(ctx);
    if (!goldAccess(reader)) throw new HttpError(403, '金手指权益未开通或已过期');
    return db.get();
  };
  const directoryExclusion = (data, ctx) => reviewModeApplies(ctx, data) ? isPrivateDarkFundNote : isDarkFundNote;
  const sortedGoldRecords = (data) => (data.goldFingerRecords || [])
    .filter((item) => {
      const day = new Date(`${item.date}T00:00:00Z`).getUTCDay();
      return day !== 0 && day !== 6;
    })
    .map((item) => {
      const yang = Math.max(0, Math.min(100, Number(item.yang) || 0));
      return { ...item, yang, yin: 100 - yang };
    })
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt || 0) - (a.updatedAt || 0));
  // 金手指入口的可见性与权益分离：公开展示入口，进入功能时再校验权益。
  router.get('/api/settings', (ctx) => {
    const data = db.get();
    const allowed = goldAccess(optionalReader(ctx, data));
    return { ...pubSettings(data), goldAccess: allowed };
  });

  // 首页 feed
  router.get('/api/feed', (ctx) => {
    const { tab = 'discover', page = 1, size = 10 } = ctx.query;
    const d = contentData();
    if (tab === 'live' && d.settings?.reviewModeEnabled === true) {
      return { list: [], hasMore: false, total: 0, filters: [] };
    }
    let reader = optionalReader(ctx, d);
    let list = d.notes.filter((note) => canViewNote(d, note, reader));
    const live = list.filter(isLiveCourse);
    const freeLive = note => require('../course-policy').isFree(note,d);
    const liveFilters = [{key:'all',label:'全部',count:live.length},{key:'today',label:'今日课程',count:live.filter(n=>n.liveDate===today()).length}];
    liveFilters.splice(1,0,{key:'free',label:'免费课程',count:live.filter(freeLive).length});
    const teacherNames=[...new Set([...(d.liveTableAnchors || []),...live.flatMap(n=>n.liveAnchors || [])])];
    for(const name of teacherNames) {
      liveFilters.push({key:name,label:require('../course-policy').teacherLabel(name,teacherNames),count:live.filter(n=>(n.liveAnchors || []).includes(name)).length});
    }
    if (tab === 'live') {
      list=live.filter(n=>!ctx.query.filter || ctx.query.filter==='all' || (ctx.query.filter==='free' ? freeLive(n) : ctx.query.filter==='today' ? n.liveDate===today() : (n.liveAnchors || []).includes(ctx.query.filter)))
        .sort((a,b)=>(Number(b.time)||0)-(Number(a.time)||0));
    } else if (tab === 'following') {
      reader = requireReader(ctx);
      const state = (d.userState && d.userState[reader.id]) || {};
      const follows = state.follows || {};
      list = list.filter((n) => !!follows[n.authorId]).sort((a, b) => b.time - a.time);
    } else if (tab === 'discover' || tab === 'home') {
      // 首页：最新金手指、最新广告固定前两位，其余按时间倒序。
      const sorted = list.slice().sort((a, b) => (Number(b.time) || 0) - (Number(a.time) || 0));
      const latestGold = sorted.find((note) => note.type === 'gold');
      const darkNotes = sorted.filter(isDarkFundNote);
      const latestAd = sorted.find((note) => note.type === 'ad');
      const pinned = [latestGold, ...darkNotes, latestAd].filter(Boolean);
      const pinnedIds = new Set(pinned.map((note) => note.id));
      list = pinned.concat(sorted.filter((note) => !pinnedIds.has(note.id)));
    } else if (tab === 'material') {
      list = list.filter((n) => !n.type || n.type === 'normal' || n.type === 'material').sort((a, b) => b.time - a.time);
    } else if (tab === 'course') {
      list = list.filter((n) => n.type === 'course').sort((a, b) => b.time - a.time);
    } else if (tab === 'gold') {
      list = list.filter((n) => n.type === 'gold').sort((a, b) => b.time - a.time);
    }
    const p = Number(page) || 1;
    const s = Number(size) || 10;
    const start = (p - 1) * s;
    return { list: list.slice(start, start + s).map(note => pubNote(note, d)), hasMore: start + s < list.length, total: list.length, ...(tab==='live'?{filters:liveFilters}:{}) };
  });

  router.get('/api/categories', () => db.get().categories);
  router.get('/api/hotSearch', () => db.get().hotSearch);

  router.get('/api/search', (ctx) => {
    const data = contentData();
    const reader = optionalReader(ctx, data);
    const excluded = directoryExclusion(data, ctx);
    const kw = String(ctx.query.kw || '').trim().toLowerCase();
    if (!kw) return [];
    const contains = (value) => String(value || '').toLowerCase().includes(kw);
    return data.notes.filter(
      (n) => !excluded(n) && canViewNote(data, n, reader) && (
        contains(n.title) ||
        contains(n.content) ||
        contains(n.category) ||
        contains(typeLabel(n.type)) ||
        (n.tags || []).some(contains) ||
        contains(n.author && n.author.name)
      )
    ).map(note => pubNote(note, data));
  });

  router.get('/api/notes/:id', (ctx) => {
    const data = contentData();
    const reader = optionalReader(ctx, data);
    const n = findViewableNote(data, ctx.params.id, reader);
    if (!n) { const e = new Error('not found'); e.status = 404; throw e; }
    return pubNote(n, data);
  });

  // 暗盘页预览也要求有效金手指权益，不再向过期用户提供广告入口。
  // 广告完成由小程序 SDK 回调控制；此只读接口不声称验证了广告观看凭证。
  router.get('/api/gold-finger/preview', (ctx) => {
    const data = requireGoldAccess(ctx);
    const reader = requireReader(ctx);
    const currentDate = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const latest = sortedGoldRecords(data).find(item => /^\d{4}-\d{2}-\d{2}$/.test(item.date) && item.date <= currentDate);
    analytics.record(data, { type: 'gold_view', userId: reader.id, source: 'dark_funds_preview' });
    db.save();
    return {
      record: latest ? {
        date: latest.date, yang: latest.yang, yin: latest.yin,
        finger: latest.finger, position: latest.position, trend: latest.trend,
      } : null,
      isToday: !!latest && latest.date === currentDate,
    };
  });

  // 独立金手指功能：仅有效期内的金手指会员可查看。
  router.get('/api/gold-finger/latest', (ctx) => {
    const data = requireGoldAccess(ctx);
    analytics.record(data, {
      type: 'gold_view',
      userId: auth.userIdFor(ctx.headers.authorization),
    });
    db.save();
    const records = sortedGoldRecords(data);
    const latestFive = records.slice(0, 5);
    return {
      record: records[0] || null,
      records: latestFive,
      banners: (data.goldFingerBanners || [])
        .filter((item) => data.notes.some((note) => note.id === item.noteId && note.type === 'ad' && note.visible !== false))
        .map((item) => ({
        id: item.id,
        image: item.image,
        noteId: item.noteId,
        })),
      historyMonth: latestFive.length ? latestFive[latestFive.length - 1].date.slice(0, 7) : '',
      hasMoreHistory: records.length > latestFive.length,
      refreshPolicy: goldFingerSync.refreshPolicy(),
    };
  });

  router.get('/api/gold-finger/market', (ctx) => {
    requireGoldAccess(ctx);
    return require('../gold-market').snapshot();
  });

  // 点金历史固定每页 10 条；没有后台记录的非交易日不会出现在结果中。
  router.get('/api/gold-finger/history', (ctx) => {
    const data = requireGoldAccess(ctx);
    const records = sortedGoldRecords(data);
    const pageSize = 10;
    const requestedPage = Math.max(1, Number.parseInt(ctx.query.page, 10) || 1);
    const total = records.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const start = (page - 1) * pageSize;
    return {
      records: records.slice(start, start + pageSize),
      page,
      pageSize,
      total,
      totalPages,
      hasPrev: page > 1,
      hasNext: page < totalPages,
    };
  });

  const sharePayload = async (ctx) => {
    requireGoldAccess(ctx);
    const poster = await goldShare.poster();
    const data = db.get();
    const date = poster.record.date;
    return {
      date,
      imageUrl: poster.posterUrl || poster.url,
      generatedAt: poster.generatedAt,
      automaticSendTime: '15:00',
      robots: goldShare.robotConfiguration(data),
      delivery: goldShare.deliveryStatus(data, date),
    };
  };

  router.get('/api/gold-finger/share', async (ctx) => sharePayload(ctx));

  // 激励广告完成后由小程序单独请求。
  router.get('/api/notes/:id/resource', (ctx) => {
    const reader = requireReader(ctx);
    const data = contentData();
    if (reviewModeApplies(ctx, data)) throw new HttpError(404, 'not found');
    const note = data.notes.find((n) => n.id === ctx.params.id && canViewNote(data, n, reader));
    if (!note) throw new HttpError(404, 'not found');
    if (note.type === 'gold') throw new HttpError(400, '金手指内容请进入会员专属页面查看');
    const policy = require('../course-policy');
    if (!policy.isFree(note, data) && !policy.courseAccess(reader)) {
      throw new HttpError(403, '该收费笔记仅限有效期内的直播课会员领取');
    }
    const resources = resourceList(note);
    if (!resources.length) throw new HttpError(404, '暂未配置获取地址');
    // Paid courses share course rights; free courses still require the mini-program ad flow.
    if (webClient(ctx) && policy.isFree(note, data) && !(Number(reader.serviceExpire) > Date.now())) throw new HttpError(403, '免费课程请在小程序完成激励广告后领取');
    return { resources, url: resources[0].url };
  });

  router.get('/api/users/:id', (ctx) => {
    requireReader(ctx);
    const u = db.get().users.find((x) => x.id === ctx.params.id);
    if (!u) { const e = new Error('not found'); e.status = 404; throw e; }
    return pubUser(u);
  });

  router.get('/api/users/:id/notes', (ctx) => {
    const reader = requireReader(ctx);
    const data = contentData();
    const excluded = directoryExclusion(data, ctx);
    return data.notes.filter((n) => n.authorId === ctx.params.id && !excluded(n) && canViewNote(data, n, reader)).map(note => pubNote(note, data));
  });
};
