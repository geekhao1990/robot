const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../../miniprogram/utils/market-board');
test('日期正序分组，同一天保持接口顺序，不修改输入', () => {
  const data = { days: [
    { day: '2026-11-12', items: [{ title: '旧日' }] },
    { day: '2026-11-13', items: [{ title: '先来的早间', time: '08:00' }, { title: '后来的晚间', time: '20:00' }] },
    { day: '2026-11-11', items: [{ title: '更早' }] },
  ] };
  const before = JSON.stringify(data), rows = model.rows('calendar', data);
  assert.deepEqual(rows.map(r => r.name), ['更早', '旧日', '先来的早间', '后来的晚间']);
  assert.deepEqual(rows.map(r => r.dateHeading), ['2026-11-11', '2026-11-12', '2026-11-13', '']);
  assert.deepEqual(model.filters('calendar', data), []);
  assert.equal(JSON.stringify(data), before);
  assert.equal(new Set(rows.map(r => r.id)).size, 4);
});
test('上拉加载跨日期分组不丢条目，不重复日期标题，展开ID唯一', () => {
  let p;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/market-board/market-board.js'), 'utf8'), { Page: value => p = value, require: id => id.endsWith('/market-board') ? model : {} });
  p.setData = value => Object.assign(p.data, value);
  p.data.board = 'calendar';
  p._snapshot = { days: [
    { day: '2026-11-12', items: [{ title: '前一天' }] },
    { day: '2026-11-13', items: Array.from({length: 31}, (_, i) => ({title: String(i)})) },
  ] };
  p.renderRows(); assert.equal(p.data.rows.length, 30);
  p.onReachBottom(); assert.equal(p.data.rows.length, 32);
  assert.equal(p.data.rows[31].name, '30');
  assert.equal(p.data.rows[0].dateHeading, '2026-11-12');
  assert.equal(p.data.rows[1].dateHeading, '2026-11-13');
  assert.equal(p.data.rows.filter(r => r.dateHeading).length, 2);
  const tap = { currentTarget: { dataset: { id: p.data.rows[31].id } } };
  p.expandCalendar(tap);
  assert.equal(p.data.collapsed[p.data.rows[31].id], true);
  p.expandCalendar(tap);
  assert.equal(p.data.collapsed[p.data.rows[31].id], false);
  p.data.board = 'watch';
  p.expandCalendar(tap);
  assert.equal(p.data.expanded, '');
});

test('深色日历整条事件可折叠，概念同行显示收起，解析不冒泡', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/market-board/market-board.wxml'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/market-board/market-board.wxss'), 'utf8');
  assert.match(html, /class="calendar-event" data-id="\{\{item.id\}\}" bindtap="expandCalendar"/);
  assert.match(html, /class="calendar-concept-line">[\s\S]*?class="concept-name"[\s\S]*?class="calendar-toggle"/);
  assert.match(html, /catchtap="showAnalysis"/);
  assert.match(css, /\.calendar-page\{[^}]*background:#1e1f2c/);
  assert.match(css, /\.calendar-concept-line\{display:flex/);
});
test('日历无顶部数据日期；其他板块不展示更新规则', () => {
  for (const page of ['market-board','tonghua-hot']) {
    const html = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages', page, page + '.wxml'), 'utf8');
    assert.match(html, /数据日期/);
    if (page === 'market-board') assert.doesNotMatch(html.split('<view wx:else class="page">')[0], /数据日期/);
    assert.doesNotMatch(html, /整点更新|夜间保留|更新时间|更新于|06:00|\{\{updated\}\}|\{\{warning\}\}|下拉刷新/);
  }
});

test('真实字段score、产业链和解析保留；跨概念去重并按活跃度排序', () => {
  const data = { days: [{ day: '2026-11-13', items: [
    { title: '一', name: '智能家居', stocks: [{ code: '002853', name: '皮阿诺', change: '10.01', score: 78, detail: '<b>解析</b>' }, {code:'301077', score:27}], industry: {研发:[{code:'000009',name:'中国宝安'}]} },
    { title: '二', name: '智能家居', stocks: [{ code: '002853', score:78 }] },
    { title: '三', name: '储能', stocks: [{ code: '301077', score:27 }] },
    { title: '四', name: '粤港澳大湾区', stocks: [{ code: '002853', score:78 }] },
  ] }] };
  const events = model.rows('calendar', data), cross = model.calendarCross(data);
  assert.equal(events[0].stocks[0].score, '78');
  assert.equal(events[0].stocks[0].detail, '解析');
  assert.equal(events[0].industries[0].stocks[0].code, '000009');
  assert.equal(events[0].industries[0].stocks[0].score, '');
  assert.deepEqual(cross.map(v => v.code), ['002853', '301077']);
  assert.deepEqual(cross[0].concepts, ['智能家居', '粤港澳大湾区']);
  assert.equal(cross[0].change, '+10.01%');
});

test('暂停板块旧链接不请求接口；解析关闭不改变事件展开状态', async () => {
  let p, requests = 0;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/market-board/market-board.js'), 'utf8'), {
    Page: v => p = v, clearTimeout,
    wx: { setNavigationBarTitle() {} },
    require: id => id.endsWith('/market-board') ? model : id.endsWith('/api') ? { getMarketBoard: () => requests++ } : { isLogin: () => true },
  });
  p.setData = value => Object.assign(p.data, value);
  for (const board of ['ladder', 'watch', 'risk']) { p.onLoad({ board }); await p.onShow(); await p.load(); }
  assert.equal(requests, 0);
  p._rows = [{ id: 'one', stocks: [{name:'皮阿诺',code:'002853',detail:'内容'}] }];
  p.showAnalysis({currentTarget:{dataset:{id:'one',index:0}}});
  assert.equal(p.data.analysis.detail, '内容');
  assert.equal(Object.keys(p.data.collapsed).length, 0);
  p.closeAnalysis(); assert.equal(p.data.analysis, null);
});
