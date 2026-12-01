const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');
const membership = require('../src/membership');
const { pubUser } = require('../src/util');

function setup(data = { users: [{ id: 'a' }, { id: 'b' }] }) {
  const db = { get: () => data, save: async () => {} };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/gift-cards.js'), 'utf8'), {
    module: mod,
    require: (id) => ({ '../db': db, '../auth': { isAdmin: (token) => token === 'admin', userIdFor: (token) => token }, '../membership': membership, '../util': { pubUser }, '../notifications': require('../src/notifications') }[id] || require(id)),
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, user = 'admin', query = {}) => Promise.resolve().then(() => {
    const match = router.match(method, url);
    return match.handler({ body, headers: { authorization: user }, query, params: match.params });
  });
  // Seed cards issued before the generation catalog was restricted.
  const legacy = ({type, days, count=1}) => {
    const definitions = {gold:{label:'金手指卡',days:360,quota:5},dark_month:{label:'暗盘包月卡',days:30,quota:0},dark_50:{label:'暗盘50次卡',quota:50}};
    const definition={...definitions[type],...(days===undefined?{}:{days})};
    const codes=Array.from({length:count},()=>require('crypto').randomBytes(16).toString('hex').toUpperCase());
    data.giftCards ||= [];
    for(const code of codes)data.giftCards.push({id:code,code,type,...definition,status:'unused',codeHash:require('crypto').createHash('sha256').update(code).digest('hex')});
    return {codes,...definition};
  };
  return { data, db, call, legacy };
}

test('gold durations validate input and legacy cards default to 360 days', async () => {
  const { call, data, legacy } = setup();
  for (const days of [0, -1, 1.5, 3651, 'bad']) {
    await assert.rejects(call('POST', '/api/admin/gift-cards', { type: 'gold', days }), { status: 400 });
  }
  const batch = await legacy({ type: 'gold', count: 1 });
  delete data.giftCards[0].days;
  const before = Date.now();
  const result = await call('POST', '/api/gift-cards/redeem', { code: batch.codes[0] }, 'a');
  assert.equal(result.days, 360);
  assert(result.expireAt >= before + 360 * 86400000);
});

test('only admin can generate 1-10 unique codes; admin history can copy codes', async () => {
  const { call, data, legacy } = setup();
  await assert.rejects(call('POST', '/api/admin/gift-cards', { type: 'service_month' }, 'a'), { status: 401 });
  await assert.rejects(call('POST', '/api/admin/gift-cards', { type: 'service_month', count: 11 }), { status: 400 });
  const batch = await call('POST', '/api/admin/gift-cards', { type: 'service_month', days: 30 });
  assert.equal(batch.days, 30);
  assert.equal(new Set(batch.codes).size, 10);
  assert(JSON.stringify(data).includes(batch.codes[0]));
  const history = await call('GET', '/api/admin/gift-cards');
  assert.equal(history.total, 10);
  assert(history.list.every((item) => item.code && !item.codeHash));
  const annual = await call('POST', '/api/admin/gift-cards', { type: 'service_month', count: 1 });
  assert.equal(annual.days, 30);
});

test('admin can delete a gift card and deleted code can no longer be redeemed', async () => {
  const { call, legacy } = setup();
  const batch = await legacy({ type: 'gold', count: 1 });
  const history = await call('GET', '/api/admin/gift-cards');
  await assert.rejects(call('DELETE', `/api/admin/gift-cards/${history.list[0].id}`, {}, 'a'), { status: 401 });
  const removed = await call('DELETE', `/api/admin/gift-cards/${history.list[0].id}`);
  assert.equal(removed.ok, true);
  await assert.rejects(call('POST', '/api/gift-cards/redeem', { code: batch.codes[0] }, 'a'), { status: 400 });
  await assert.rejects(call('DELETE', `/api/admin/gift-cards/${history.list[0].id}`), { status: 404 });
});

test('gold redemption extends gold and adds five permanent dark-fund uses exactly once', async () => {
  const { call, data, legacy } = setup();
  const future = Date.now() + 86400000;
  data.users[0].goldExpire = future;
  const { codes } = await legacy({ type: 'gold', count: 1, days: 7 });
  const body = { code: '  ' + codes[0].toLowerCase() + '  ' };
  const results = await Promise.allSettled([
    call('POST', '/api/gift-cards/redeem', body, 'a'),
    call('POST', '/api/gift-cards/redeem', body, 'b'),
  ]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(data.users[0].goldExpire, future + 7 * 86400000);
  assert.equal(data.users[0].vip, undefined);
  assert.equal(data.users[0].darkFundManualRemaining, 5);
  assert.equal(data.users[0].courseAccessPermanent, undefined);
  assert.equal(data.users[0].darkFundEnabled, true);
  assert.equal(data.systemNotifications.a.length, 1);
  assert.equal(data.systemNotifications.a[0].type, 'dark_recharge');
  assert.equal(data.systemNotifications.a[0].targetType, 'dark_home');
  const restarted = setup(JSON.parse(JSON.stringify(data)));
  const retry = await restarted.call('POST', '/api/gift-cards/redeem', body, 'a');
  assert.equal(retry.alreadyRedeemed, true);
  assert.equal(retry.user.goldExpire, future + 7 * 86400000);
  assert.equal(retry.days, 7);
  assert.equal(retry.user.darkFundManualRemaining, 5);
  await assert.rejects(restarted.call('POST', '/api/gift-cards/redeem', body, 'b'), { status: 409 });
});

test('service packages and dark-fund cards grant distinct permissions', async () => {
  const { call, data, legacy } = setup();
  const month = await call('POST', '/api/admin/gift-cards', { type: 'service_month', count: 1 });
  const monthResult = await call('POST', '/api/gift-cards/redeem', { code: month.codes[0] }, 'a');
  assert.equal(monthResult.user.serviceActive, true);
  assert.equal(monthResult.user.goldAccess, true);
  assert.equal(monthResult.user.courseAccess, true);
  assert.equal(monthResult.user.darkFundUnlimited, true);
  assert.equal(monthResult.user.rewardedAdExempt, true);
  assert.equal(monthResult.user.darkFundServiceRemaining, 15);
  assert.equal(monthResult.user.darkFundManualRemaining, 0);

  const countCard = await legacy({ type: 'dark_50', count: 1 });
  const countResult = await call('POST', '/api/gift-cards/redeem', { code: countCard.codes[0] }, 'b');
  assert.equal(countResult.user.courseAccess, false);
  assert.equal(countResult.user.goldAccess, true);
  assert.equal(countResult.user.rewardedAdExempt, false);
  assert.equal(countResult.user.darkFundManualRemaining, 50);
  assert.equal(data.users[1].courseAccessPermanent, undefined);
});

test('dark-fund monthly card grants 30 rolling days of unlimited close-query access without adding uses', async () => {
  const { call, data, legacy } = setup();
  const before = Date.now();
  const monthly = await legacy({ type: 'dark_month', count: 1 });
  const result = await call('POST', '/api/gift-cards/redeem', { code: monthly.codes[0] }, 'a');
  assert.equal(result.user.darkFundCloseMonthlyActive, true);
  assert(result.user.darkFundCloseExpire >= before + 30 * 86400000);
  assert.equal(result.user.darkFundManualRemaining, 0);
  assert.equal(result.user.darkFundServiceRemaining, 0);
  assert.equal(data.users[0].darkFundEnabled, true);
});

test('month cards are no longer generated or redeemed', async () => {
  const { call, data, legacy } = setup();
  await assert.rejects(call('POST', '/api/admin/gift-cards', { type: 'month', count: 1 }), { status: 400 });
  const oldCode = '0123456789ABCDEF0123456789ABCDEF';
  data.giftCards = [{ id: 'old', type: 'month', status: 'unused', codeHash: require('crypto').createHash('sha256').update(oldCode).digest('hex') }];
  await assert.rejects(call('POST', '/api/gift-cards/redeem', { code: oldCode }, ''), { status: 401 });
  await assert.rejects(call('POST', '/api/gift-cards/redeem', { code: oldCode }, 'a'), { status: 410 });
  assert.equal(data.users[0].goldExpire, undefined);
});

test('expired rights restart from redemption, invalid codes and failed writes grant nothing', async () => {
  const { call, data, db, legacy } = setup();
  data.users[0].goldExpire = 1;
  const { codes } = await legacy({ type: 'gold', count: 1 });
  await assert.rejects(call('POST', '/api/gift-cards/redeem', { code: 'INVALID' }, 'a'), { status: 400 });
  db.save = async () => { throw new Error('DB unavailable'); };
  await assert.rejects(call('POST', '/api/gift-cards/redeem', { code: codes[0] }, 'a'), /DB unavailable/);
  assert.equal(data.users[0].goldExpire, 1);
  assert.equal(data.giftCards[0].status, 'unused');
  assert.equal(data.systemNotifications && data.systemNotifications.a, undefined);
  db.save = async () => {};
  const before = Date.now();
  const redeemed = await call('POST', '/api/gift-cards/redeem', { code: codes[0] }, 'a');
  assert(redeemed.user.goldExpire >= before + 360 * 86400000);
  assert.equal(redeemed.user.goldActive, true);
  assert.equal(redeemed.user.darkFundManualRemaining, 5);
});


test('only the six service and course gift cards can be generated, redeemed and extended', async () => {
  const durations={service_month:30,service_half_year:180,service_year:360,course_month:30,course_half_year:180,course_year:365};
  for(const [type,days] of Object.entries(durations)) {
    const {call,data}=setup();
    const field=type.startsWith('course_')?'courseExpire':'serviceExpire';
    const future=Date.now()+86400000;data.users[0][field]=future;
    const batch=await call('POST','/api/admin/gift-cards',{type,count:1,days:999});
    assert.equal(batch.days,days);
    const result=await call('POST','/api/gift-cards/redeem',{code:batch.codes[0]},'a');
    assert.equal(result.expireAt,future+days*86400000);
    assert.equal(result.user.courseAccess,true);
    assert.equal(result.user.serviceActive,!type.startsWith('course_'));
    if(type.startsWith('course_')) {
      assert.equal(result.user.darkFundUnlimited,false);
      assert.equal(result.user.rewardedAdExempt,false);
      assert.equal(result.user.darkFundManualRemaining,0);
      assert.match(data.systemNotifications.a[0].title,/直播课/);
    }
    const again=await call('POST','/api/gift-cards/redeem',{code:batch.codes[0]},'a');
    assert.equal(again.alreadyRedeemed,true);
    assert.equal(data.users[0][field],future+days*86400000);
  }
  const {call}=setup();
  for(const type of ['gold','dark_month','dark_1','dark_50','dark_100','dark_180','month','__proto__','toString','']) {
    await assert.rejects(call('POST','/api/admin/gift-cards',{type,count:1}),{status:400});
  }
});
