// 消息中心的系统通知接口
const db = require('../db');
const auth = require('../auth');
const { reviewModeEnabled } = require('../util');
const { paginatedNotificationsFor, unreadCount, markRead } = require('../notifications');

module.exports = function register(router, HttpError) {
  const current = (ctx) => {
    const uid = auth.userIdFor(ctx.headers.authorization);
    if (!uid) throw new HttpError(401, '未登录');
    const data = db.get();
    return { userId: uid, data, hidden: reviewModeEnabled(data) };
  };

  router.get('/api/system-notifications/summary', (ctx) => {
    const { userId, data, hidden } = current(ctx);
    return { hidden, unread: hidden ? 0 : unreadCount(data, userId) };
  });

  router.get('/api/system-notifications', (ctx) => {
    const { userId, data, hidden } = current(ctx);
    if (hidden) return { hidden, list: [], page: 1, pageSize: 10, total: 0, totalPages: 1, unread: 0 };
    return {
      hidden,
      ...paginatedNotificationsFor(data, userId, ctx.query.page, 10),
      unread: unreadCount(data, userId),
    };
  });

  router.post('/api/system-notifications/read', (ctx) => {
    const { userId, data, hidden } = current(ctx);
    if (hidden) return { hidden, unread: 0 };
    const id = (ctx.body || {}).all === true ? '' : String((ctx.body || {}).id || '');
    const unread = markRead(data, userId, id);
    db.save();
    return { unread };
  });
};
