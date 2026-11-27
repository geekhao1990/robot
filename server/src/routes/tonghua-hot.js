const auth = require('../auth');
const snapshot = () => require('../market-sync').read('hot');
const service = {
  list: () => { const s = snapshot(); return { date: s.date, events: s.events, updatedAt: s.updatedAt, updateError: s.updateError, pending: !!s.pending }; },
  blocks: () => { const s = snapshot(); return { date: s.date, blocks: s.blocks, updatedAt: s.updatedAt, updateError: s.updateError, pending: !!s.pending }; },
  detail: id => { const detail = snapshot().details[id]; if (!detail) throw new Error('题材已更新，请刷新列表'); return detail; },
};
module.exports = (router, HttpError) => {
  const handler = fn => async ctx => {
    if (!auth.userIdFor(ctx.headers.authorization)) throw new HttpError(401, '请先登录');
    if (!require('../market-sync').enabled('hot')) throw new HttpError(410, '该功能已关闭');
    try { return await fn(ctx); } catch (e) { throw new HttpError(503, e.message); }
  };
  router.get('/api/tonghua-hot', handler(() => service.list()));
  router.get('/api/tonghua-hot/blocks', handler(() => service.blocks()));
  router.get('/api/tonghua-hot/events/:id', handler(ctx => service.detail(ctx.params.id)));
};
