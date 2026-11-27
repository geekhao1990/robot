const db = require('./db');
const { fetchAuthenticatedJson, liveTableConfig } = require('./gold-finger-sync');
const { createService } = require('./tonghua-hot');
function slot(now = Date.now()) {
  const d = new Date(now + 8 * 3600000);
  const hour = d.getUTCHours();
  return hour >= 6 && (hour < 22 || (hour === 22 && d.getUTCMinutes() === 0)) ? d.toISOString().slice(0, 13) : null;
}
function settings() {
  return liveTableConfig();
}
function moduleEnabled(data, name) {
  const current = data?.settings || {};
  if (name === 'hot') return current.tonghuaHotEnabled === true;
  if (name === 'calendar') return current.calendarEnabled === true;
  return false;
}
function createSynchronizer({ storage = db, fetchSource = fetchAuthenticatedJson, getSettings = settings, clock = Date.now } = {}) {
let timer, running;
async function sync(now = clock()) {
  const key = slot(now), config = getSettings();
  if (!config.baseUrl || !config.username || !config.password) return;
  const state = storage.get().marketSnapshots || (storage.get().marketSnapshots = {});
  // Off hours only bootstrap missing snapshots. Never invalidate a successful cache.
  const date = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const fetchJson = path => fetchSource(path, config);
  const tasks = {
    calendar: async () => {
      const list = await fetchJson('/api/qf?action=days');
      if (!Array.isArray(list.days)) throw new Error('日历格式异常');
      const days = [];
      for (const day of list.days) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('日期异常');
        const entry = await fetchJson('/api/qf?action=day&date=' + day);
        if (!Array.isArray(entry.items)) throw new Error('日历明细格式异常');
        days.push({ ...entry, day });
      }
      return { date, days };
    },
    hot: async () => {
      const service = createService(fetchJson);
      const list = await service.list(), blocks = await service.blocks(), details = {};
      for (const event of list.events) details[event.eventId] = await service.detail(event.eventId);
      return { ...list, blocks: blocks.blocks, details };
    },
  };
  await Promise.all(Object.entries(tasks).filter(([name]) => moduleEnabled(storage.get(), name)).map(async ([name, load]) => {
    const previous = state[name] || {};
    if (!key && previous.value) return;
    if (key && previous.value && (previous.completedSlot === key || (!previous.completedSlot && !previous.error && state.slot === key))) return;
    if (previous.attemptedAt && now - previous.attemptedAt < 5 * 60000 && (!key || previous.attemptedSlot === key)) return;
    state[name] = { ...previous, attemptedAt: now, attemptedSlot: key };
    await storage.save();
    try {
      const value = await load();
      state[name] = { value, updatedAt: clock(), error: '', attemptedAt: now, attemptedSlot: key, completedSlot: key };
    } catch (_) {
      state[name] = { ...state[name], error: previous.value ? '本次更新失败，展示上次成功数据' : '数据暂未获取成功，正在重试' };
      console.error('[市场板块] ' + name + ' 同步失败，将重试；已有缓存保留');
    }
    await storage.save();
  }));
}
function tick() { if (!running) running = sync().finally(() => { running = null; }); return running; }
function read(name) {
  if (['ladder', 'watch', 'risk'].includes(name)) throw new Error('该板块已暂停');
  if (['hot', 'calendar'].includes(name) && !moduleEnabled(storage.get(), name)) throw new Error('该功能已关闭');
  const result = storage.get().marketSnapshots?.[name];
  if (!result?.value) {
    tick().catch(() => console.error('[市场板块] 首次补取失败'));
    const empty = { hot: { events: [], blocks: [], details: {} }, ladder: { zt: { data: { pool: [] } } }, watch: { index: [], zdjk: [], nearby: { w46: [], hot: [] } }, risk: { items: [] }, calendar: { days: [] } };
    if (!empty[name]) throw new Error('板块不存在');
    return { ...empty[name], date: '', updatedAt: null, pending: true, updateError: result?.error || '', message: '正在准备数据，请稍候' };
  }
  return { ...result.value, updatedAt: result.updatedAt, updateError: result.error || '' };
}
return { enabled: name => moduleEnabled(storage.get(), name), read, tick, start() { if (timer) return; const check = () => tick().catch(() => console.error('[市场板块] 更新失败')); timer = setInterval(check, 30000); timer.unref?.(); check(); }, async stop() { clearInterval(timer); timer = null; if (running) await running.catch(() => {}); } };
}
module.exports = { slot, moduleEnabled, createSynchronizer, ...createSynchronizer() };
