const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/web/hot-rank.js'), 'utf8');
function harness(search = '') {
  const buttons = ['eastmoney', 'ths'].map(tab => ({ dataset: { tab }, attributes: {}, setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(type, fn) { this.click = fn; } }));
  const frames = Object.fromEntries(buttons.map(b => [b.dataset.tab, { attributes: {}, loads: 0, setAttribute(k, v) { this.attributes[k] = v; this.loads++; }, getAttribute(k) { return this.attributes[k]; } }]));
  vm.runInNewContext(source, { URLSearchParams, location: { search }, document: { querySelectorAll: () => buttons, getElementById: id => frames[id] } });
  return { buttons, frames };
}
test('热股榜直接加载第一榜单，切换第二榜单，返回不重复加载', () => {
  const { buttons, frames } = harness();
  assert.equal(buttons[0].attributes['aria-selected'], 'true');
  assert.match(frames.eastmoney.attributes.src, /^https:\/\/vipmoney.eastmoney.com\//);
  assert.equal(frames.ths.loads, 0);
  buttons[1].click();
  assert.equal(frames.eastmoney.hidden, true);
  assert.equal(frames.ths.hidden, false);
  assert.match(frames.ths.attributes.src, /^https:\/\/eq.10jqka.com.cn\//);
  buttons[0].click();
  assert.equal(frames.eastmoney.loads, 1);
});
test('只接受预定义榜单标识，不加载任意传入网址', () => {
  assert.equal(harness('?tab=ths').frames.ths.hidden, false);
  assert.equal(harness('?tab=https://bad.example').frames.eastmoney.hidden, false);
});
test('小程序移除旧热股榜网页入口，保留潜伏日历和暗盘榜入口', () => {
  const mini = path.resolve(__dirname, '../../miniprogram');
  const read = file => fs.readFileSync(path.join(mini, file), 'utf8');
  const { pages } = JSON.parse(read('app.json'));
  assert.ok(!pages.includes('pages/rank-web/rank-web'));
  assert.ok(pages.includes('pages/market-board/market-board'));
  const template = read('pages/market-board/market-board.wxml');
  assert.doesNotMatch(template, /<web-view/);
  assert.match(template, /calendar-page/);
  assert.match(read('pages/profile/profile.js'), /dark-funds\?tab=ranking/);
});
