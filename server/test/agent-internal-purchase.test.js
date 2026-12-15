const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { createRouter, HttpError } = require('../src/router');

function setup() {
  process.env.WECHAT_APP_ID ||= 'wx-agent-test';
  process.env.WECHAT_PAY_MCH_ID ||= '1900000001';
  const data = {
    users: [
      { id: 'agent-user', name: '代理', isAgent: true, wxOpenId: 'openid-agent' },
      { id: 'normal-user', name: '普通用户', wxOpenId: 'openid-normal' },
    ],
    paymentOrders: [],
    giftCards: [],
    systemNotifications: {},
    settings: {},
  };
  const transactions = {};
  const db = { get: () => data, save: () => {} };
  const wechatPay = {
    requireConfig() {},
    async createJsapiPayment(options) {
      return {
        prepayId: 'prepay-' + options.outTradeNo,
        payment: {
          timeStamp: '1',
          nonceStr: 'nonce',
          package: 'prepay_id=prepay-' + options.outTradeNo,
          signType: 'RSA',
          paySign: 'sign',
        },
      };
    },
    async queryPayment(orderId) {
      return transactions[orderId] || { trade_state: 'NOTPAY' };
    },
    verifyAndDecryptNotification() {
      return transactions.__notification || null;
    },
  };
  const mod = { exports: {} };
  const dependencyMap = {
    '../db': db,
    '../auth': {
      userIdFor: (token) => token === 'admin' ? '' : token,
    },
    '../wechat-pay': wechatPay,
    '../membership': require('../src/membership'),
    '../dark-fund-trial': require('../src/dark-fund-trial'),
    '../util': require('../src/util'),
    '../notifications': require('../src/notifications'),
    '../payment-orders': require('../src/payment-orders'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/dark-fund-payment.js'), 'utf8'), {
    module: mod,
    require: (id) => dependencyMap[id] || require(id),
    process,
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, token = 'agent-user', query = {}) => Promise.resolve().then(() => {
    const match = router.match(method, url);
    assert(match, `${method} ${url} 未注册`);
    return match.handler({
      body,
      query,
      params: match.params,
      rawBody: '',
      headers: { authorization: token },
    });
  });
  return { data, transactions, call };
}

test('agent internal purchase requires server-side agent identity', async () => {
  const { call } = setup();
  await assert.rejects(call('GET', '/api/agent/internal-purchase/catalog', {}, ''), { status: 401 });
  await assert.rejects(call('GET', '/api/agent/internal-purchase/catalog', {}, 'normal-user'), { status: 403 });
  await assert.rejects(
    call('POST', '/api/agent/internal-purchase/orders', { sku: 'agent_course_month' }, 'normal-user'),
    { status: 403 },
  );
  const catalog = await call('GET', '/api/agent/internal-purchase/catalog');
  assert.equal(catalog.isAgent, true);
  assert.deepEqual(Array.from(catalog.products, (item) => ({
    sku: item.sku,
    name: item.name,
    amount: item.amount,
    days: item.days,
  })), [{ sku: 'agent_course_month', name: '课程月卡（30天）', amount: 1000, days: 30 }]);
});

test('paid agent order issues one reusable course card and never exposes it to ordinary users', async () => {
  const { data, transactions, call } = setup();
  const created = await call('POST', '/api/agent/internal-purchase/orders', { sku: 'agent_course_month' });
  assert.equal(created.amount, 1000);
  assert.equal(created.payment.package, 'prepay_id=prepay-' + created.orderId);
  assert.equal(data.paymentOrders[0].internalPurchase, true);

  transactions[created.orderId] = {
    appid: process.env.WECHAT_APP_ID,
    mchid: process.env.WECHAT_PAY_MCH_ID,
    out_trade_no: created.orderId,
    trade_state: 'SUCCESS',
    transaction_id: 'wx-transaction-1',
    amount: { total: 1000, currency: 'CNY' },
  };
  const paid = await call('GET', `/api/agent/internal-purchase/orders/${created.orderId}`);
  assert.equal(paid.status, 'SUCCESS');
  assert.equal(paid.internalPurchase, true);
  assert.match(paid.cardCode, /^[A-F0-9]{4}(?:-[A-F0-9]{4}){7}$/);
  assert.equal(data.giftCards.length, 1);
  assert.equal(data.giftCards[0].type, 'course_month');
  assert.equal(data.giftCards[0].days, 30);
  assert.equal(data.giftCards[0].status, 'unused');
  assert.equal(data.giftCards[0].sourceOrderId, created.orderId);
  const rawCode = paid.cardCode.replace(/-/g, '');
  assert.equal(data.giftCards[0].codeHash, crypto.createHash('sha256').update(rawCode).digest('hex'));

  transactions.__notification = transactions[created.orderId];
  await call('POST', '/api/payments/notify', {}, '');
  await call('POST', '/api/payments/notify', {}, '');
  assert.equal(data.giftCards.length, 1);
  assert.equal(data.systemNotifications['agent-user'].filter((item) => item.type === 'agent_internal_purchase').length, 1);

  const list = await call('GET', '/api/agent/internal-purchase/orders');
  assert.equal(list.total, 1);
  assert.equal(list.list[0].cardCode, paid.cardCode);
  const generalOrders = await call('GET', '/api/payment-orders');
  assert.equal(generalOrders.list[0].internalPurchase, true);
  assert.equal(generalOrders.list[0].cardCode, undefined);
  await assert.rejects(
    call('GET', `/api/agent/internal-purchase/orders/${created.orderId}`, {}, 'normal-user'),
    { status: 403 },
  );
});

test('profile only shows the internal purchase entry below the bottom ad and verifies again on direct entry', () => {
  const root = path.join(__dirname, '../..');
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/profile/profile.wxml'), 'utf8');
  const adIndex = wxml.indexOf('class="profile-bottom-ad"');
  const entryIndex = wxml.indexOf('class="agent-internal-entry"');
  assert(adIndex >= 0);
  assert(entryIndex > adIndex);
  assert.match(wxml, /wx:if="\{\{loggedIn && isAgent\}\}"[^>]*class="agent-internal-entry"/);
  const page = fs.readFileSync(path.join(root, 'miniprogram/pages/agent-internal-purchase/agent-internal-purchase.js'), 'utf8');
  assert.match(page, /getAgentInternalPurchaseCatalog/);
  assert.match(page, /status === 401 \|\| status === 403/);
  assert.match(page, /wx\.reLaunch\(\{ url: '\/pages\/index\/index' \}\)/);
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
  assert(appJson.pages.includes('pages/agent-internal-purchase/agent-internal-purchase'));
});
