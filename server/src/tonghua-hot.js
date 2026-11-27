const { fetchAuthenticatedJson, liveTableConfig } = require('./gold-finger-sync');

function settings() {
  return liveTableConfig();
}
function sourceData(result) {
  if (!result || result.status_code !== 0 || result.data == null) throw new Error('同花热点数据暂不可用，请稍后重试');
  return result.data;
}
function dayOf(days, requested) {
  if (!Array.isArray(days)) throw new Error('同花热点列表格式发生变化');
  const day = days.find(x => String(x.date).replace(/-/g, '') === requested) || days[0];
  if (!day) return { date: '', events: [] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !Array.isArray(day.eventList)) throw new Error('同花热点日期或列表格式异常');
  return { date: day.date, events: day.eventList };
}
function createService(fetchJson = fetchAuthenticatedJson) {
  const cache = new Map();
  async function get(path) {
    const hit = cache.get(path);
    if (hit && hit.until > Date.now()) return hit.promise;
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    const item = { until: Date.now() + 60000 };
    item.promise = Promise.resolve().then(() => fetchJson(path, settings())).then(sourceData).catch(error => {
      if (cache.get(path) === item) cache.delete(path);
      throw error;
    });
    cache.set(path, item);
    return item.promise;
  }
  async function list() {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '');
    return dayOf(await get(`/api/zqfk/event_list?date=${today}`), today);
  }
  return {
    list,
    async blocks() {
      // 上游题材列表会回退至最新数据日；风口必须使用同一天，不把周末当成交易日。
      const { date } = await list();
      if (!date) return { date: '', blocks: [] };
      const blocks = await get(`/api/zqfk/block_top?filter=HS,GEM2STAR&date=${date.replace(/-/g, '')}`);
      if (!Array.isArray(blocks)) throw new Error('最强风口列表格式发生变化');
      return { date, blocks: blocks.slice().sort((a, b) => (b.limit_up_num - a.limit_up_num) || (b.continuous_plate_num - a.continuous_plate_num) || (b.high_num - a.high_num) || (b.days - a.days)) };
    },
    async detail(eventId) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(eventId)) throw new Error('题材编号无效');
      const [detail, themes] = await Promise.all([
        get(`/api/zqfk/event_detail?eventId=${encodeURIComponent(eventId)}`),
        get(`/api/zqfk/theme_table?eventId=${encodeURIComponent(eventId)}`),
      ]);
      if (!Array.isArray(themes)) throw new Error('热点概念列表格式发生变化');
      return { summary: String(detail.summary || ''), themes };
    },
  };
}
module.exports = { createService, dayOf, sourceData };
