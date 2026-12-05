const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const webRoot = path.join(__dirname, '..', 'public', 'web');

test('Web middle tab matches the mini-program quick entry behavior', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(webRoot, 'app.js'), 'utf8');
  const style = fs.readFileSync(path.join(webRoot, 'style.css'), 'utf8');

  assert.match(html, /data-action="quick-entry"/);
  assert.match(html, /class="plus-btn">＋/);
  assert.doesNotMatch(html, /data-route="gold" class="finger-tab"/);
  assert.match(app, /查看暗盘/);
  assert.match(app, /查看金手指/);
  assert.match(app, /if\(route==='dark'\)return navigate\('dark'\)/);
  assert.match(app, /featuredNoteId/);
  assert.match(app, /return openNote\(noteId\)/);
  assert.match(style, /\.finger-tab \.plus-btn/);
  assert.match(style, /\.quick-entry-sheet/);
});

test('Web ranking only exposes the one-day snapshot and cannot bypass paid queries', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  const darkFunds = fs.readFileSync(path.join(webRoot, 'dark-funds.js'), 'utf8');
  const payment = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'payment.js'), 'utf8');

  assert.match(html, /dark-funds\.js\?v=2026120501/);
  assert.doesNotMatch(darkFunds, /查看完整7日数据/);
  assert.doesNotMatch(darkFunds, /data-wdf-ranking-result/);
  assert.doesNotMatch(darkFunds, /dark-ranking\//);
  assert.doesNotMatch(payment, /\/api\/dark-funds\/ranking\/:stockCode/);
});

test('Web fund-flow page uses the mini-program privilege copy', () => {
  const darkFunds = fs.readFileSync(path.join(webRoot, 'dark-funds.js'), 'utf8');

  assert.match(darkFunds, /获取特权/);
  assert.match(darkFunds, /1元获取10次特权/);
  assert.match(darkFunds, /折合仅0\.1元\/次/);
  assert.match(darkFunds, /额度从不过期/);
  assert.match(darkFunds, /<div class="nav-title">资金流向<\/div>/);
  assert.match(darkFunds, /<h3>资金流向<\/h3>/);
});

test('Web enterprise-WeChat entry offers a free dark-fund query without the legacy repurchase block', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  const features = fs.readFileSync(path.join(webRoot, 'features.js'), 'utf8');

  assert.match(html, /features\.js\?v=2026100705/);
  assert.match(features, /加企微免费查暗盘/);
  assert.match(features, /添加企业微信，免费查询暗盘/);
  assert.doesNotMatch(features, /咨询人工/);
  assert.doesNotMatch(features, /老客扫码复购/);
  assert.doesNotMatch(features, /wechat-payment-code/);
});

test('Mini-program exposes customer service to profile guests', () => {
  const miniRoot = path.join(__dirname, '..', '..', 'miniprogram');
  const entries = require(path.join(miniRoot, 'utils/function-entries'));
  const profile = fs.readFileSync(path.join(miniRoot, 'pages/profile/profile.js'), 'utf8');
  assert.equal(entries.profileEntries().find(item => item.id === 'service').title, '联系客服');
  assert.match(profile, /if \(id === 'service'\) return this.openCustomerService\(\)/);
  assert.doesNotMatch(profile, /serviceQrAccess|加企微领暗盘|openWechatPayment/);
});
