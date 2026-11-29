const webMarketModel = (()=>{
const titles = { ladder: '市场梯队', watch: '异动监管', calendar: '潜伏日历', risk: '高风险避雷' };
function text(value) { return String(value == null ? '' : value).replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' '); }
function quote(value) {
  const n = value === '' || value == null ? NaN : Number(value);
  return { change: Number.isFinite(n) ? (n > 0 ? '+' : '') + n.toFixed(2) + '%' : '--', color: n > 0 ? 'up' : n < 0 ? 'down' : '' };
}
function time(value) { if (!value) return '--'; const v = String(value).padStart(6, '0'); return v.slice(0, 2) + ':' + v.slice(2, 4); }
function stamp(value) { return value ? new Date(Number(value) + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : ''; }
function calendarStock(v) {
  const score = v.score === '' || v.score == null ? NaN : Number(v.score);
  return { name: text(v.name || '—'), code: v.code == null || v.code === '' ? '—' : text(v.code).padStart(6, '0'), ...quote(v.change), score: Number.isFinite(score) ? String(score) : '', detail: text(v.detail) };
}
function calendarCross(data) {
  const stocks = new Map();
  for (const day of data.days || []) for (const item of day.items || []) for (const stock of item.stocks || []) {
    if (!stock.code) continue;
    const code = String(stock.code), previous = stocks.get(code) || { concepts: [] };
    const concept = text(item.name || '');
    const concepts = previous.concepts.slice();
    if (concept && concept !== '未知' && !concepts.includes(concept)) concepts.push(concept);
    const merged = { ...previous, code, concepts };
    for (const key of ['name', 'change', 'score', 'detail']) if (stock[key] != null) merged[key] = stock[key];
    stocks.set(code, merged);
  }
  return Array.from(stocks.values()).filter(v => v.concepts.length >= 2).map(v => ({ ...calendarStock(v), concepts: v.concepts })).sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
}
function filters(board, data) {
  if (board === 'ladder') return ['涨停梯队', '炸板', '跌停'];
  if (board === 'watch') return ['当前监管', '临近异动', '历史监管'];
  if (board === 'risk') return ['全部记录', '新增预警', '解除预警'];
  return [];
}
function rows(board, data, tab = 0) {
  if (board === 'ladder') {
    const pool = (data[['zt', 'zb', 'dt'][tab]] || {}).data || {};
    return (pool.pool || []).slice().sort((a, b) => Number(b.lbc || 0) - Number(a.lbc || 0)).map((s, i) => ({ id: s.c + '-' + i, name: s.n, code: s.c, ...quote(s.zdp), tag: tab === 0 ? (Number(s.lbc || 1) === 1 ? '首板' : s.lbc + '板') : ['','炸板','跌停'][tab], lines: [s.hybk || '', '最新价 ' + (Number.isFinite(Number(s.p)) && s.p != null ? (Number(s.p) / 1000).toFixed(2) : '--'), '首次封板 ' + time(s.fbt) + ' · 最后封板 ' + time(s.lbt)] }));
  }
  if (board === 'watch') {
    if (tab === 1) return [].concat((data.nearby || {}).w46 || [], (data.nearby || {}).hot || []).map((s, i) => ({ id: s.code + '-' + i, name: s.name, code: s.code, ...quote(s.chg), tag: s.type, lines: [s.status || s.lianban || '', '偏离值 ' + quote(s.pz).change, s.concept || ''] }));
    return (data[tab === 0 ? 'index' : 'zdjk'] || []).map((s, i) => ({ id: s.code + '-' + i, name: s.name, code: s.code, tag: s.ytype || s.board, lines: ['监管期 ' + (s.s_in || '--') + ' 至 ' + (s.s_out || '--'), s.reason_type || s.reason || '', '公告 ' + (s.notice || '--') + ' · ' + (s.source || '')], link: /^https:\/\//.test(s.link || '') ? s.link : '' }));
  }
  if (board === 'risk') return (data.items || []).filter(s => tab === 0 || s.action === (tab === 1 ? 'add' : 'del')).slice().sort((a,b) => Number(b.ts || 0) - Number(a.ts || 0)).map((s,i) => ({ id: s.code + '-' + i, name: s.name, code: s.code, tag: s.action === 'add' ? '新增预警' : s.action === 'del' ? '解除预警' : '状态未知', color: s.action === 'del' ? 'down' : 'up', lines: [s.date || '', Number(s.cat) === 2 ? 'ST / 退市' : '最新预警', s.is_delist ? '退市风险预警' : s.is_st ? 'ST类风险预警' : '上市公司风险预警'] }));
  if (board === 'calendar') {
    // Sort dates only. Items (and stocks) retain the source's exact order.
    const groups = new Map();
    for (const day of data.days || []) {
      const key = String(day.day || '');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(...(day.items || []));
    }
    return Array.from(groups.keys()).sort((a, b) => a.localeCompare(b)).flatMap(day => groups.get(day).map((s, i) => ({
      id: day + '-' + i, date: day, dateHeading: i === 0 ? day : '', name: text(s.title), tag: text(s.name), lines: [],
      stocks: (s.stocks || []).map(calendarStock),
      industries: Object.entries(s.industry || {}).map(([name, stocks]) => ({ name: text(name), stocks: (Array.isArray(stocks) ? stocks : []).map(calendarStock) })),
    })));
  }
  return [];
}
return { titles, filters, rows, stamp, calendarCross };

})();
