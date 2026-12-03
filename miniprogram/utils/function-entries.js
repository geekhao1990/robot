const entry = (id, title, subtitle = '') => ({ id, title, subtitle, icon: `/images/market-${id}.svg` });
const dark = entry('dark', '同花暗盘');
const gold = entry('gold', '金手指', '阴阳谱');
const video = entry('video', '同花直播课');
const gift = entry('gift', '礼品卡');
const service = entry('service', '联系客服');
const common = [
  dark, gold,
  entry('hot', '同花热点'), entry('calendar', '潜伏日历'), entry('rank', '暗盘榜'),
];
function available(settings = {}) {
  if (settings.reviewModeEnabled === true) return [];
  return common.filter(item => {
    if (item.id === 'hot' && settings.tonghuaHotEnabled !== true) return false;
    if (item.id === 'calendar' && settings.calendarEnabled !== true) return false;
    if (item.id === 'rank' && settings.darkFundRankingEnabled !== true) return false;
    return !['dark', 'gold'].includes(item.id)
      || (settings.reviewModeEnabled !== true && (item.id !== 'gold' || settings.goldFingerEntryEnabled !== false));
  });
}
function profileEntries(settings = {}) {
  const entries = available(settings);
  if (settings.reviewModeEnabled !== true) entries.push(video);
  return [...entries, service, gift, entry('orders', '订单中心')];
}
function quickEntries(settings = {}) {
  if (settings.reviewModeEnabled === true) return [gift, service];
  return [dark, gold, video, gift, service];
}
module.exports = { profileEntries, quickEntries };
