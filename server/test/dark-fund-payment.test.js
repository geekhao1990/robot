const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');

function setup(options = {}) {
  const data = {
    users: [{
      id: 'u1', name: '新用户', wxOpenId: 'openid-u1', darkFundEnabled: false,
      darkFundRemaining: 0, darkFundManualRemaining: 0, darkFundServiceRemaining: 0,
    }],
    paymentOrders: [],
  };
  const db = { get: () => data, save: () => {} };
  const paymentInputs = [];
  const payment = {
    requireConfig: () => true,
    createJsapiPayment: async (input) => {
      assert.equal(input.openid, 'openid-u1');
      paymentInputs.push(input);
      return {
        prepayId: 'wx-prepay-id',
        payment: { timeStamp: '1', nonceStr: 'nonce', package: 'prepay_id=wx-prepay-id', signType: 'RSA', paySign: 'signature' },
      };
    },
    queryPayment: async (id) => ({
      trade_state: options.tradeState || 'SUCCESS',
      appid: 'wx-test-app', mchid: '1900000001', out_trade_no: id,
      transaction_id: 'wx-transaction-1', amount: { total: options.amount || 10, currency: 'CNY' },
    }),
    verifyAndDecryptNotification: () => options.notification || null,
  };
  const mod = { exports: {} };
  const dependencies = {
    '../db': db,
    '../auth': { userIdFor: (token) => token === 'Bearer u1' ? 'u1' : '' },
    '../wechat-pay': payment,
    '../membership': require('../src/membership'),
    '../dark-fund-trial': require('../src/dark-fund-trial'),
    '../util': require('../src/util'),
    '../notifications': require('../src/notifications'),
    '../payment-orders': require('../src/payment-orders'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/dark-fund-payment.js'), 'utf8'), {
    module: mod,
    require: (id) => dependencies[id] || require(id),
    process: { env: { WECHAT_APP_ID: 'wx-test-app', WECHAT_PAY_MCH_ID: '1900000001' } },
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, token = 'Bearer u1', headers = {}) => Promise.resolve().then(() => {
    const match = router.match(method, url);
    assert(match, `${method} ${url} route missing`);
    return match.handler({ body, rawBody: JSON.stringify(body), headers: { authorization: token, ...headers }, params: match.params, query: {} });
  });
  return { data, call, paymentInputs, router };
}

test('all-teacher course month charges 19, grants only course days, callback is idempotent', async()=>{
 const {data,call,paymentInputs}=setup({amount:1900});
 const before=Date.now();
 const order=await call('POST','/api/course/purchase-orders',{amount:1,goldDays:30});
 assert.equal(data.paymentOrders[0].goldDays,0);
 assert.equal(data.paymentOrders[0].productName,'所有老师直播课 · 30天');
 assert.equal(order.amount,1900);
 assert.equal(paymentInputs[0].amount,1900);
 assert.equal(paymentInputs[0].description,'所有老师直播课30天');
 const result=await call('GET',`/api/course/purchase-orders/${order.orderId}`);
 const u=data.users[0], expiry=u.courseExpire;
 assert(expiry>=before+30*86400000&&expiry<=Date.now()+30*86400000);
 assert.equal(u.goldExpire,undefined);assert.equal(result.user.courseAccess,true);
 await call('GET',`/api/course/purchase-orders/${order.orderId}`);assert.equal(u.courseExpire,expiry);
 const renewal=await call('POST','/api/course/purchase-orders');
 await call('GET',`/api/course/purchase-orders/${renewal.orderId}`);
 assert.equal(u.courseExpire,expiry+30*86400000);assert.equal(u.goldExpire,undefined);
});

test('bundles never shorten already longer gold entitlement',async()=>{
 for(const [route,sku,amount] of [['/api/course/purchase-orders',null,1900],['/api/dark-funds/topup-orders','dark_fund_10',100]]){
  const {data,call}=setup({amount});const expiry=Date.now()+365*86400000;data.users[0].goldExpire=expiry;
  const order=await call('POST',route,{sku});await call('GET',`${route}/${order.orderId}`);
  assert.equal(data.users[0].goldExpire,expiry);
 }
});

test('the only new dark-fund topup charges one yuan for ten permanent queries', async () => {
  const { data, call, paymentInputs } = setup({ amount: 100 });
  const order = await call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_10' });
  assert.equal(order.amount, 100);
  assert.equal(paymentInputs[0].amount, 100);
  assert.equal(paymentInputs[0].description, '获取10次资金流向特权');
  const paid = await call('GET', `/api/dark-funds/topup-orders/${order.orderId}`);
  assert.equal(paid.creditedQuota, 10);
  assert.equal(data.users[0].darkFundManualRemaining, 10);
  for (const sku of ['dark_fund_week', 'dark_fund_month', 'dark_fund_100']) {
    await assert.rejects(call('POST', '/api/dark-funds/topup-orders', { sku }), { status: 400 });
  }
});

test('legacy course order explicitly promising gold still settles without altering new product rules',async()=>{
 const {data,call}=setup({amount:2000});
 data.paymentOrders.push({id:'legacy-course',userId:'u1',product:'course_month',amount:2000,goldDays:30,rulesVersion:2,status:'NOTPAY'});
 await call('GET','/api/course/purchase-orders/legacy-course');
 assert.equal(data.users[0].goldExpire,data.users[0].courseExpire);
});
test('historical monthly orders settle their stored amount without new gifts', async () => {
  for (const [product, amount, route] of [['dark_fund_week', 990, 'topup-orders'], ['dark_fund_month', 3000, 'topup-orders'], ['dark_fund_10', 600, 'topup-orders']]) {
    const { data, call } = setup({ amount });
    data.paymentOrders.push({ id: 'legacy', userId: 'u1', product, amount, status: 'NOTPAY' });
    const paid = await call('GET', `/api/dark-funds/${route}/legacy`);
    assert.equal(paid.status, 'SUCCESS');
    assert.equal(paid.amount, amount);
    assert.equal(data.users[0].goldExpire, undefined);
  }
});

test('0.10 dark-fund single-purchase routes are removed', async () => {
  const { data, paymentInputs, router } = setup();
  assert.equal(router.match('POST', '/api/dark-funds/purchase-orders'), null);
  assert.equal(router.match('GET', '/api/dark-funds/purchase-orders/legacy'), null);
  assert.equal(paymentInputs.length, 0);
  assert.equal(data.paymentOrders.length, 0);
});

test('dark-fund week and month packs reject new orders', async () => {
  const { data, call, paymentInputs } = setup();
  for (const sku of ['dark_fund_week', 'dark_fund_month']) {
    await assert.rejects(call('POST', '/api/dark-funds/topup-orders', { sku }), { status: 400 });
  }
  assert.equal(paymentInputs.length, 0);
  assert.equal(data.paymentOrders.length, 0);
});

test('dark-fund 100-use topup charges 50 yuan and rejects unknown SKUs', async () => {
  const { data, call, paymentInputs } = setup({ amount: 5000 });
  await assert.rejects(
    call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_fake' }),
    { status: 400 },
  );
  await assert.rejects(call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_100' }), { status: 400 });
  const created = { orderId: 'legacy100' };
  data.paymentOrders.push({ id: created.orderId, userId: 'u1', product: 'dark_fund_100', amount: 5000, status: 'NOTPAY' });
  const paid = await call('GET', `/api/dark-funds/topup-orders/${created.orderId}`);
  assert.equal(paid.creditedQuota, 100);
  assert.equal(data.users[0].darkFundManualRemaining, 100);
});

test('dark-fund bulk topups credit 300 and 1000 permanent uses at their exact prices', async () => {
  const threeHundred = setup({ amount: 9900 });
  await assert.rejects(
    threeHundred.call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_500' }),
    { status: 400 },
  );
  await assert.rejects(threeHundred.call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_300' }), { status: 400 });
  const first = { orderId: 'legacy300' };
  threeHundred.data.paymentOrders.push({ id: first.orderId, userId: 'u1', product: 'dark_fund_300', amount: 9900, status: 'NOTPAY' });
  const firstPaid = await threeHundred.call('GET', `/api/dark-funds/topup-orders/${first.orderId}`);
  assert.equal(firstPaid.creditedQuota, 300);
  assert.equal(threeHundred.data.users[0].darkFundManualRemaining, 300);

  const oneThousand = setup({ amount: 24000 });
  await assert.rejects(oneThousand.call('POST', '/api/dark-funds/topup-orders', { sku: 'dark_fund_1000' }), { status: 400 });
  const second = { orderId: 'legacy1000' };
  oneThousand.data.paymentOrders.push({ id: second.orderId, userId: 'u1', product: 'dark_fund_1000', amount: 24000, status: 'NOTPAY' });
  const secondPaid = await oneThousand.call('GET', `/api/dark-funds/topup-orders/${second.orderId}`);
  assert.equal(secondPaid.creditedQuota, 1000);
  assert.equal(oneThousand.data.users[0].darkFundManualRemaining, 1000);
});

test('customer order center only returns the signed-in user payment orders', async () => {
  const { data, call } = setup();
  data.users.push({ id: 'u2', name: '其他用户' });
  data.paymentOrders.push(
    { id: 'DF300-order', userId: 'u1', product: 'dark_fund_300', amount: 9900, status: 'SUCCESS', createdAt: 100, paidAt: 200 },
    { id: 'DF100-order', userId: 'u2', product: 'dark_fund_100', amount: 5000, status: 'SUCCESS', createdAt: 300, paidAt: 400 },
  );
  await assert.rejects(call('GET', '/api/payment-orders', {}, ''), { status: 401 });
  const result = await call('GET', '/api/payment-orders');
  assert.equal(result.total, 1);
  assert.equal(result.list[0].orderId, 'DF300-order');
  assert.equal(result.list[0].productName, '暗盘查询次数 · 300次');
  assert.equal(result.list[0].statusLabel, '已付款');
  assert.equal(result.list[0].paidAt, 200);
});

test('gold is free: new orders are blocked but existing paid orders settle exactly once', async () => {
  const { data, call, paymentInputs } = setup({ amount: 990 });
  const before = Date.now();
  await assert.rejects(call('POST', '/api/gold/purchase-orders'), {status:410});
  assert.equal(paymentInputs.length,0);
  const created={orderId:'legacy-gold-order'};
  data.paymentOrders.push({id:created.orderId,userId:'u1',product:'gold_year',amount:990,rulesVersion:2,status:'NOTPAY'});
  const first = await call('GET', `/api/gold/purchase-orders/${created.orderId}`);
  const expireAfterFirstCheck = data.users[0].goldExpire;
  const second = await call('GET', `/api/gold/purchase-orders/${created.orderId}`);
  assert.equal(first.status, 'SUCCESS');
  assert.equal(second.status, 'SUCCESS');
  assert.equal(data.users[0].goldExpire, expireAfterFirstCheck);
  assert.ok(expireAfterFirstCheck >= before + 365 * 24 * 3600 * 1000);
  assert.equal(data.systemNotifications.u1.length, 1);
  assert.equal(data.systemNotifications.u1[0].type, 'gold_opened');
});

test('legacy paid single-query notification still credits exactly one query once', async () => {
  const transaction = {
    trade_state: 'SUCCESS', appid: 'wx-test-app', mchid: '1900000001', out_trade_no: 'DFP-legacy',
    transaction_id: 'wx-legacy-single', amount: { total: 10, currency: 'CNY' },
  };
  const { data, call } = setup({ notification: transaction });
  data.paymentOrders.push({ id: 'DFP-legacy', userId: 'u1', product: 'dark_fund_once', amount: 10, status: 'NOTPAY' });
  await call('POST', '/api/payments/notify', {});
  await call('POST', '/api/payments/notify', {});
  assert.equal(data.users[0].darkFundManualRemaining, 1);
  assert.equal(data.users[0].darkFundEnabled, true);
  assert.equal(data.systemNotifications.u1.length, 1);
});

test('mismatched paid amount never credits a query', async () => {
  const transaction = {
    trade_state: 'SUCCESS', appid: 'wx-test-app', mchid: '1900000001', out_trade_no: 'DFP-mismatch',
    transaction_id: 'wx-mismatch', amount: { total: 1, currency: 'CNY' },
  };
  const { data, call } = setup({ notification: transaction });
  data.paymentOrders.push({ id: 'DFP-mismatch', userId: 'u1', product: 'dark_fund_once', amount: 10, status: 'NOTPAY' });
  await assert.rejects(call('POST', '/api/payments/notify', {}), { status: 400 });
  assert.equal(data.users[0].darkFundManualRemaining, 0);
  assert.equal(data.users[0].darkFundEnabled, false);
});

test('verified payment notification is idempotent', async () => {
  const order = { id: 'DFP-notify', userId: 'u1', product: 'dark_fund_once', amount: 10, status: 'NOTPAY' };
  const transaction = {
    trade_state: 'SUCCESS', appid: 'wx-test-app', mchid: '1900000001', out_trade_no: order.id,
    transaction_id: 'wx-notify-1', amount: { total: 10, currency: 'CNY' },
  };
  const notified = setup({ notification: transaction });
  notified.data.paymentOrders.push({ ...order });
  await notified.call('POST', '/api/payments/notify', {});
  await notified.call('POST', '/api/payments/notify', {});
  assert.equal(notified.data.users[0].darkFundManualRemaining, 1);
  assert.equal(notified.data.systemNotifications.u1.length, 1);
});
