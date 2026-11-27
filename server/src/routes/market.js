const auth = require('../auth');
module.exports = (router, HttpError) => {
  router.get('/api/market/:board', ctx => {
    if (!auth.userIdFor(ctx.headers.authorization)) throw new HttpError(401, '请先登录');
    if (['ladder', 'watch', 'risk'].includes(ctx.params.board)) throw new HttpError(410, '该板块已暂停');
    if (!['ladder', 'watch', 'risk', 'calendar'].includes(ctx.params.board)) throw new HttpError(404, '板块不存在');
    if (ctx.params.board === 'calendar' && !require('../market-sync').enabled('calendar')) throw new HttpError(410, '该功能已关闭');
    try { return require('../market-sync').read(ctx.params.board); }
    catch (e) { throw new HttpError(503, e.message); }
  });
};
