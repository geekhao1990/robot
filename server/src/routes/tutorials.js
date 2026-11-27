const db = require('../db');
const auth = require('../auth');
const crypto = require('crypto');

module.exports = (router, HttpError) => {
  const admin = ctx => { if (!auth.isAdmin(ctx.headers.authorization)) throw new HttpError(401, '请先登录管理员账号'); };
  const list = () => (db.get().tutorials || []).slice().sort((a, b) => a.sort - b.sort || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const validate = body => {
    const title = String(body?.title || '').trim();
    const url = String(body?.url || '').trim();
    const cover = String(body?.cover || '').trim();
    if (!title || title.length > 120) throw new HttpError(400, '标题请填写1—120个字');
    const https = value => { try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname; } catch { return false; } };
    if (url.length > 2048 || !https(url)) throw new HttpError(400, '请填写HTTPS视频直链');
    if (cover.length > 2048 || (cover && !https(cover) && !/^\/uploads\/[\w.-]+$/.test(cover))) throw new HttpError(400, '封面请使用HTTPS图片地址或本站上传地址');
    const sort = Number(body?.sort ?? 0);
    if (!Number.isInteger(sort) || Math.abs(sort) > 1000000) throw new HttpError(400, '排序请填写有效整数');
    if (typeof body?.enabled !== 'boolean') throw new HttpError(400, '请选择上架或下架');
    return { title, url, cover, sort, enabled: body.enabled };
  };
  router.get('/api/tutorials', () => ({ list: list().filter(v => v.enabled === true).map(({ id, title, url, cover }) => ({ id, title, url, cover })) }));
  router.get('/api/admin/tutorials', ctx => { admin(ctx); return list(); });
  router.post('/api/admin/tutorials', async ctx => {
    admin(ctx);
    const item = { ...validate(ctx.body), id: 'tutorial_' + crypto.randomBytes(12).toString('hex'), createdAt: Date.now(), updatedAt: Date.now() };
    const data = db.get();
    data.tutorials = [...(data.tutorials || []), item];
    await db.save(); return item;
  });
  router.put('/api/admin/tutorials/:id', async ctx => {
    admin(ctx);
    const item = (db.get().tutorials || []).find(v => v.id === ctx.params.id);
    if (!item) throw new HttpError(404, '教程不存在');
    Object.assign(item, validate(ctx.body), { updatedAt: Date.now() });
    await db.save(); return item;
  });
  router.delete('/api/admin/tutorials/:id', async ctx => {
    admin(ctx);
    const data = db.get(), items = data.tutorials || [];
    if (!items.some(v => v.id === ctx.params.id)) throw new HttpError(404, '教程不存在');
    data.tutorials = items.filter(v => v.id !== ctx.params.id);
    await db.save(); return { success: true };
  });
};
