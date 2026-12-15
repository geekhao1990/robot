const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');
const { latestTradingDate } = require('../src/trading-date');

function setup(options = {}) {
  let closeFetchCount = 0;
  let collectorDispatchCount = 0;
  const data = {
    users: [
      { id: 'u1', name: '查询用户', wxOpenId: 'openid-1', vip: false, darkFundEnabled: true, decisionPioneerEnabled: true, darkFundRemaining: 2 },
      { id: 'u2', name: '其他用户', wxOpenId: 'openid-2', vip: false, darkFundEnabled: false, darkFundRemaining: 0 },
    ],
    notes: [], paymentOrders: [], darkFundOrders: [],
  };
  const db = { get: () => data, save: () => {}, flush: async () => {} };
  if (!options.newUser) data.users.forEach(user => { user.darkFundTrialChecked = true; });
  const collector = {
    callbackAuthorized: (headers) => headers['x-stock-callback-token'] === 'callback-secret',
    dispatchStockAnalysis: async (order) => {
      collectorDispatchCount += 1;
      if (options.dispatchError) throw Object.assign(new Error('采集机离线'), { status: 502 });
      assert.match(order.tradeDate, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(typeof order.createdAt, 'number');
      return { ok: true, order_id: order.id, status: 'queued' };
    },
  };
  const collectorImages = {
    persistCollectorImages: () => [
      'https://app.nankaitechschool.com/uploads/fund.png',
      'https://app.nankaitechschool.com/uploads/guide.jpg',
    ],
  };
  const fetchCloseStub = async () => {
    closeFetchCount += 1;
    if (options.closeResult) return options.closeResult;
    if (options.closeError) throw options.closeError;
    throw Object.assign(new Error('盘后数据接口尚未配置，可改用采集器查询'), { status: 503 });
  };
  const mod = { exports: {} };
  const dependencyMap = {
    '../db': db,
    '../auth': { userIdFor: (token) => token === 'Bearer u2' ? 'u2' : (token === 'Bearer u1' ? 'u1' : ''), isAdmin: (token) => token === 'admin' },
    '../membership': require('../src/membership'), '../util': require('../src/util'),
    '../dark-fund-trial': require('../src/dark-fund-trial'),
    '../trading-date': options.legacyTradingDate ? { ...require('../src/trading-date'), isTradingTime: undefined } : require('../src/trading-date'), '../dark-fund-orders': require('../src/dark-fund-orders'),
    '../dark-fund-close': {
      fetchCloseDarkFund: fetchCloseStub,
      fetchCloseKline: options.fetchCloseKline || (async () => ({
        bars: [{ date: '2026-09-30', open: 10, high: 11, low: 9, close: 10.5 }],
        quantBars: [], latest: null, priceDecimals: 2, srLadder: null,
        signals: { events: [], riskVolDump: false }, trendLine: [], isIntradayEstimate: false, adjustLabel: '前复权',
      })),
      isReusableCloseResult: options.isReusableCloseResult || require('../src/dark-fund-close').isReusableCloseResult,
      nextTradingOpenAt: require('../src/dark-fund-close').nextTradingOpenAt,
    },
    '../dark-fund-close-queue': {
      requestCloseDarkFund: fetchCloseStub,
      getQueueStatus: () => ({ userAhead: Number(options.closeQueueAhead) || 0 }),
    },
    '../collector-client': collector, '../collector-images': collectorImages,
    '../notifications': require('../src/notifications'),
    '../stock-lookup': require('../src/stock-lookup'),
    '../dark-fund-ranking': require('../src/dark-fund-ranking'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/payment.js'), 'utf8'), {
    module: mod, require: (id) => dependencyMap[id] || require(id), process,
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, token = 'Bearer u1', extraHeaders = {}, query = {}) => Promise.resolve().then(() => {
    const match = router.match(method, url);
    assert(match, `${method} ${url} route missing`);
    return match.handler({ body, headers: { authorization: token, ...extraHeaders }, query, params: match.params, rawBody: '' });
  });
  return {
    data,
    call,
    closeFetchCount: () => closeFetchCount,
    collectorDispatchCount: () => collectorDispatchCount,
  };
}

function successCallback(order) {
  return {
    order_id: order.id, stock_code: order.stockCode, stock_name: '永鼎股份', trading_date: order.tradeDate,
    captured_at: '2026-09-19T15:05:00+08:00', latest_price: 46.47, pct_change: 2.95, fund_unit: 1,
    main_net: 9.15, bright_net: 2.26, dark_net: 6.89, source: 'cache',
    images: { fund: { mime_type: 'image/png', data_base64: 'AA==' }, guide: { mime_type: 'image/jpeg', data_base64: 'AA==' } },
    analysis: {
      title: '【暗盘追踪】明暗同步流入，资金表现如何？', score: 9.5,
      paragraph_1: '第一段', paragraph_2: '第二段', paragraph_3: '第三段',
    },
  };
}

test('service plans grant ordinary-query privileges but never enable decision queries', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD,'600105');
  const {data,call}=setup({closeResult,isReusableCloseResult:()=>true});
  Object.assign(data.users[0],{serviceExpire:Date.now()+86400000,darkFundEnabled:false,decisionPioneerEnabled:false,darkFundRemaining:0,darkFundManualRemaining:0,goldExpire:0});
  const state=await call('GET','/api/dark-funds/trade-date');
  assert.equal(state.darkFundUnlimited,true);assert.equal(state.rewardedAdExempt,true);assert.equal(state.decisionPioneerEnabled,false);
  assert.equal(state.serviceExpireAt,data.users[0].serviceExpire);
  for(const [index,url] of ['/api/dark-funds/orders/close','/api/dark-funds/orders/gold','/api/dark-funds/orders/gold'].entries()){
    const result=await call('POST',url,{stockCode:'600105',request_id:'service_unlimited_'+index});
    assert.equal(result.quotaSource,'service_unlimited');
  }
  await assert.rejects(call('POST','/api/dark-funds/orders',{stockCode:'600105',request_id:'service_decision_blocked'}),{status:403});
  data.users[0].decisionPioneerEnabled=true;
  const decision=await call('POST','/api/dark-funds/orders',{stockCode:'600105',request_id:'service_decision_enabled'});
  assert.equal(decision.quotaSource,'service_unlimited');
  assert.equal(data.users[0].darkFundManualRemaining,0);assert.equal(data.users[0].goldDarkFundLastUsedDate,undefined);
  const first=data.darkFundOrders[0];
  const same=await call('POST','/api/dark-funds/orders/close',{stockCode:'600105',request_id:first.clientRequestId});
  assert.equal(same.duplicate,true);assert.equal(data.darkFundOrders.length,4);
  data.users[0].serviceExpire=Date.now()-1;
  await assert.rejects(call('POST','/api/dark-funds/orders/close',{stockCode:'600105',request_id:'expired_service_001'}),{status:403});
  const expired=await call('GET','/api/dark-funds/trade-date');assert.equal(expired.darkFundUnlimited,false);assert.equal(expired.rewardedAdExempt,false);
  const failed=setup({dispatchError:true});Object.assign(failed.data.users[0],{serviceExpire:Date.now()+86400000,darkFundManualRemaining:3});
  await assert.rejects(failed.call('POST','/api/dark-funds/orders',{stockCode:'600105',request_id:'service_failed_001'}));
  assert.equal(failed.data.users[0].darkFundManualRemaining,3);
});

test('legacy trading-date without isTradingTime still serves the trade-date endpoint', async () => {
  const { call } = setup({ legacyTradingDate: true });
  const result = await call('GET', '/api/dark-funds/trade-date');
  assert.equal(typeof result.isTradingTime, 'boolean');
  assert.match(result.tradeDate, /^\d{4}-\d{2}-\d{2}$/);
});

test('legacy time fallback matches trading sessions including lunch and holidays', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/routes/payment.js'), 'utf8');
  const helpers = source.slice(source.indexOf('function beijingDateKey'), source.indexOf('function goldDailyState'));
  const context = { isTradingTime: undefined, latestTradingDate };
  vm.createContext(context);
  vm.runInContext(helpers, context);
  for (const value of ['2026-10-12T10:00:00+08:00','2026-10-12T12:00:00+08:00','2026-10-12T14:00:00+08:00','2026-10-12T15:00:00+08:00','2026-10-11T10:00:00+08:00','2026-10-01T10:00:00+08:00']) {
    const now = Date.parse(value);
    assert.equal(context.tradingTimeNow(now), require('../src/trading-date').isTradingTime(now), value);
  }
});

test('unused users receive one ordinary-only trial; repeat visits and concurrent queries cannot duplicate it', async () => {
  const { normalizeCloseDarkFund, SAMPLE_CLOSE_PAYLOAD } = require('../src/dark-fund-close');
  const { data, call } = setup({ newUser: true, closeResult: normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, '600105') });
  data.users[0].darkFundRemaining = 0;
  for (let i=0;i<2;i++) {
    const quota = await call('GET','/api/dark-funds/trade-date');
    assert.equal(quota.remaining,1);
    assert.equal(quota.ordinaryTrialRemaining,1);
    assert.equal(quota.permanentRemaining,1);
  }
  await assert.rejects(call('POST','/api/dark-funds/orders/intraday',{stockCode:'600105',request_id:'trial_intraday_01'}),{status:403});
  const results = await Promise.allSettled([1,2].map(i=>call('POST','/api/dark-funds/orders/close',{stockCode:'600105',request_id:`trial_concurrent_${i}`})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(data.darkFundOrders.length,1);
  assert.equal(data.darkFundOrders[0].quotaSource,'ordinary_trial');
  assert.equal((await call('GET','/api/dark-funds/trade-date')).remaining,0);
  const duplicate = await call('POST','/api/dark-funds/orders/close',{stockCode:'600105',request_id:data.darkFundOrders[0].clientRequestId});
  assert.equal(duplicate.duplicate,true);
  assert.equal(data.users[0].darkFundTrialRemaining,0);
});

test('history excludes old users and failed upstream leaves the trial available', async () => {
  const old = setup({newUser:true});
  old.data.darkFundOrders.push({id:'old',userId:'u1',status:'READY'});
  assert.equal((await old.call('GET','/api/dark-funds/trade-date')).ordinaryTrialRemaining,0);
  const fresh = setup({newUser:true});
  fresh.data.users[0].darkFundRemaining=0;
  await assert.rejects(fresh.call('POST','/api/dark-funds/orders/close',{stockCode:'600105',request_id:'trial_failed_0001'}),{status:503});
  assert.equal((await fresh.call('GET','/api/dark-funds/trade-date')).ordinaryTrialRemaining,1);
  const {refundDarkFundQuota}=require('../src/membership');
  fresh.data.users[0].darkFundTrialRemaining=0;
  refundDarkFundQuota(fresh.data.users[0],'ordinary_trial');
  refundDarkFundQuota(fresh.data.users[0],'ordinary_trial');
  assert.equal(fresh.data.users[0].darkFundTrialRemaining,1);
  assert.equal(fresh.data.users[0].darkFundManualRemaining,0);
});

test('latest trading date skips the 2026 Mid-Autumn holiday and weekend', () => {
  assert.equal(latestTradingDate(Date.parse('2026-09-26T04:00:00Z')), '2026-09-24');
});

test('Beijing exchange code is rejected without creating an order or consuming quota', async () => {
  const { data, call } = setup();
  await assert.rejects(
    call('POST', '/api/dark-funds/orders', { stockCode: '920001', request_id: 'df_beijing_001' }),
    { status: 503, message: '系统繁忙' },
  );
  assert.equal(data.darkFundOrders.length, 0);
  assert.equal(data.users[0].darkFundRemaining, 2);
});

test('review mode blocks mini-program dark funds but leaves Web available', async () => {
  const { data, call } = setup();
  data.settings = { reviewModeEnabled: true };
  await assert.rejects(call('GET', '/api/dark-funds/trade-date'), { status: 403, message: '功能暂未开放' });
  await assert.rejects(
    call('POST', '/api/dark-funds/orders/close', { stockCode: '600105', request_id: 'df_review_mode_001' }),
    { status: 403, message: '功能暂未开放' },
  );
  const webResult = await call('GET', '/api/dark-funds/trade-date', {}, 'Bearer u1', { 'x-client-surface': 'web' });
  assert.equal(webResult.darkFundEnabled, true);
  assert.equal(webResult.remaining, 2);
  assert.equal(data.darkFundOrders.length, 0);
  assert.equal(data.users[0].darkFundRemaining, 2);
});

test('dark fund order history uses fixed pages of 10 while preserving the legacy list response', async () => {
  const { data, call } = setup();
  for (let index = 1; index <= 23; index += 1) {
    data.darkFundOrders.push({
      id: `DF${index}`,
      userId: 'u1',
      stockCode: String(600000 + index),
      tradeDate: '2026-09-30',
      status: index <= 2 ? 'READY' : 'QUEUED',
      viewedAt: 0,
      createdAt: index,
    });
  }
  const second = await call('GET', '/api/dark-funds/orders', {}, 'Bearer u1', {}, { page: '2' });
  assert.equal(second.list.length, 10);
  assert.equal(second.page, 2);
  assert.equal(second.pageSize, 10);
  assert.equal(second.total, 23);
  assert.equal(second.totalPages, 3);
  assert.equal(second.unread, 2);
  assert.equal(second.list[0].id, 'DF13');
  const legacy = await call('GET', '/api/dark-funds/orders');
  assert.equal(Array.isArray(legacy), true);
  assert.equal(legacy.length, 23);
});

test('online membership payment routes are removed', () => {
  const data = { users: [] };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/payment.js'), 'utf8'), {
    module: mod,
    require: (id) => ({
      '../db': { get: () => data },
      '../auth': {},
      '../membership': require('../src/membership'),
      '../dark-fund-trial': require('../src/dark-fund-trial'),
      '../trading-date': require('../src/trading-date'),
      '../dark-fund-orders': require('../src/dark-fund-orders'),
      '../dark-fund-close': require('../src/dark-fund-close'),
      '../dark-fund-close-queue': { requestCloseDarkFund: async () => ({}) },
      '../collector-client': { callbackAuthorized: () => false, dispatchStockAnalysis: async () => ({}) },
      '../collector-images': { persistCollectorImages: () => [] },
      '../notifications': require('../src/notifications'),
      '../stock-lookup': require('../src/stock-lookup'),
      '../dark-fund-ranking': require('../src/dark-fund-ranking'),
      '../util': { reviewModeEnabled: () => false },
    }[id] || require(id)),
    process,
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  assert.equal(router.match('POST', '/api/payments/orders'), null);
  assert.equal(router.match('POST', '/api/payments/notify'), null);
});

test('query dispatches immediately and authenticated callback completes it idempotently', async () => {
  const { data, call } = setup();
  const quota = await call('GET', '/api/dark-funds/trade-date');
  assert.equal(quota.remaining, 2);
  assert.equal(quota.expiringRemaining, 0);
  assert.equal(quota.permanentRemaining, 2);
  await assert.rejects(call('POST', '/api/dark-funds/orders', { stockCode: '123' }), { status: 400 });
  const created = await call('POST', '/api/dark-funds/orders', { stockCode: '600105' });
  assert.equal(created.stockName, '永鼎股份');
  assert.equal(created.status, 'QUEUED');
  assert.equal(created.ready, false);
  assert.equal(created.remaining, 1);
  assert.equal(created.expiringRemaining, 0);
  assert.equal(created.permanentRemaining, 1);
  await assert.rejects(call('POST', '/api/stock-analysis/callback', successCallback(data.darkFundOrders[0]), '', {}), { status: 401 });
  assert.equal((await call('POST', '/api/stock-analysis/callback', successCallback(data.darkFundOrders[0]), '', { 'x-stock-callback-token': 'callback-secret' })).ok, true);
  assert.equal(data.darkFundOrders[0].status, 'READY');
  assert.equal(data.systemNotifications.u1.length, 1);
  assert.equal(data.systemNotifications.u1[0].type, 'dark_ready');
  assert.equal(data.systemNotifications.u1[0].targetType, 'dark_history');
  assert.equal(data.notes[0].title, '【暗盘追踪】明暗同步流入，资金表现如何？');
  assert.equal(data.notes[0].visibility, 'private');
  assert.equal(data.notes[0].ownerUserId, 'u1');
  assert.equal(data.notes[0].content, '第一段\n\n第二段\n\n第三段');
  assert.deepEqual(data.notes[0].tags, ['暗盘资金', '600105', 'score9.5']);
  assert.deepEqual(data.notes[0].images, [
    'https://app.nankaitechschool.com/uploads/fund.png',
    'https://app.nankaitechschool.com/uploads/guide.jpg',
  ]);
  const refreshed = successCallback(data.darkFundOrders[0]);
  refreshed.analysis.title = '【暗盘追踪】新标题';
  refreshed.analysis.score = 8;
  assert.equal((await call('POST', '/api/stock-analysis/callback', refreshed, '', { 'x-stock-callback-token': 'callback-secret' })).duplicate, true);
  assert.equal(data.notes[0].title, '【暗盘追踪】新标题');
  assert.deepEqual(data.notes[0].tags, ['暗盘资金', '600105', 'score8']);
  const viewed = await call('GET', `/api/dark-funds/orders/${created.orderId}`);
  assert.equal(viewed.unread, false);
  await assert.rejects(call('GET', `/api/dark-funds/orders/${created.orderId}`, {}, 'Bearer u2'), { status: 404 });
});

test('trade date exposes real queue counts and wait estimates', async () => {
  const { data, call } = setup({ closeQueueAhead: 3 });
  data.darkFundOrders.push(
    { id: 'pending-1', queryMode: 'intraday', status: 'QUEUED' },
    { id: 'pending-2', queryMode: 'intraday', status: 'CREATED' },
    { id: 'ready-1', queryMode: 'intraday', status: 'READY' },
    { id: 'close-1', queryMode: 'close', status: 'QUEUED' },
  );
  const result = await call('GET', '/api/dark-funds/trade-date');
  assert.equal(result.queue.intraday.ahead, 2);
  assert.equal(result.queue.intraday.estimatedWaitSeconds, 30);
  assert.equal(result.queue.close.ahead, 3);
  assert.equal(result.queue.close.estimatedWaitSeconds, 4.5);
});

test('signed-in users without gold membership get one successful free query per Beijing day without consuming normal quota', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(
    require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD,
    '600105',
  );
  const { data, call, closeFetchCount } = setup({ closeResult, isReusableCloseResult: () => true });
  delete data.users[0].goldExpire;
  data.users[0].goldDarkFundLastUsedDate = '';
  const beforeQuota = data.users[0].darkFundRemaining;

  const state = await call('GET', '/api/dark-funds/trade-date');
  assert.equal(state.goldActive, true);
  assert.equal(state.goldDarkFundAvailable, true);

  const created = await call('POST', '/api/dark-funds/orders/gold', {
    stockCode: '600105', request_id: 'gold_daily_first_001',
  });
  assert.equal(created.ready, true);
  assert.equal(created.quotaSource, 'gold_daily');
  assert.equal(created.goldDarkFundAvailable, false);
  assert.equal(data.users[0].darkFundRemaining, beforeQuota);
  assert.match(data.users[0].goldDarkFundLastUsedDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(closeFetchCount(), 1);

  await assert.rejects(call('POST', '/api/dark-funds/orders/gold', {
    stockCode: '600105', request_id: 'gold_daily_second_001',
  }), { status: 409 });
  assert.equal(closeFetchCount(), 1);
  assert.equal(data.users[0].darkFundRemaining, beforeQuota);
});

test('close source errors return user-friendly messages without exposing upstream details', async () => {
  const cases = [
    [502, '源站用户名密码错误：example-secret', 503, '资金查询暂时不可用'],
    [429, 'upstream auth rate limited: example-secret', 503, '资金查询暂时繁忙'],
    [504, 'upstream: example-secret', 504, '资金数据响应超时'],
    [404, 'upstream: example-secret', 404, '暂未查到这只股票'],
    [502, 'upstream: example-secret', 502, '暂时无法获取资金数据'],
  ];
  for (const [status, detail, expectedStatus, message] of cases) {
    const { data, call } = setup({ closeError: Object.assign(new Error(detail), { status }) });
    await assert.rejects(call('POST', '/api/dark-funds/orders/close', { stockCode: '600105', request_id: 'close_error_example' }), error => {
      assert.equal(error.status, expectedStatus);
      assert.ok(error.message.includes(message));
      assert.ok(!error.message.includes('example-secret'));
      return true;
    });
    assert.equal(data.darkFundOrders.length, 0);
  }
});

test('failed upstream does not consume the daily free query even without gold membership', async () => {
  const failed = setup();
  failed.data.users[0].goldExpire = 1;
  failed.data.users[0].goldDarkFundLastUsedDate = '';
  await assert.rejects(failed.call('POST', '/api/dark-funds/orders/gold', {
    stockCode: '600105', request_id: 'gold_daily_failed_001',
  }), { status: 503 });
  assert.equal(failed.data.users[0].goldDarkFundLastUsedDate, '');
  assert.equal(failed.data.darkFundOrders.length, 0);
  await assert.rejects(failed.call('POST', '/api/dark-funds/orders/gold', {
    stockCode: '600105', request_id: 'gold_daily_retry_001',
  }), { status: 503 });
  assert.equal(failed.closeFetchCount(), 2);
});

test('same user and request_id returns the original order without consuming quota twice', async () => {
  const { data, call } = setup();
  const body = { stockCode: '600105', request_id: 'df_20260930_same_request' };
  const first = await call('POST', '/api/dark-funds/orders', body);
  const second = await call('POST', '/api/dark-funds/orders', body);
  assert.equal(second.orderId, first.orderId);
  assert.equal(second.duplicate, true);
  assert.equal(data.darkFundOrders.length, 1);
  assert.equal(data.users[0].darkFundRemaining, 1);
  await assert.rejects(call('POST', '/api/dark-funds/orders', { stockCode: '600106', request_id: body.request_id }), { status: 409 });
});

test('盘后查询只由查询类型决定且永不连接 Windows 采集器', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call, collectorDispatchCount } = setup({ closeResult });
  const created = await call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_close_web_20260930', query_mode: 'close', source: 'collector',
  });
  assert.equal(created.ready, true);
  assert.equal(created.resultType, 'close_snapshot');
  assert.equal(created.queryMode, 'close');
  assert.equal(created.querySource, 'web');
  assert.equal(collectorDispatchCount(), 0);
  assert.equal(data.notes.length, 0);
  assert.equal(data.users[0].darkFundRemaining, 1);
  const viewed = await call('GET', `/api/dark-funds/orders/${created.orderId}`);
  assert.equal(viewed.snapshot.result.stockName, '永鼎股份');
});

test('盘后独立接口忽略错误请求字段并且永不连接采集器', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { call, collectorDispatchCount } = setup({ closeResult });
  const created = await call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'df_close_dedicated_route', query_mode: 'intraday', source: 'collector',
  });
  assert.equal(created.ready, true);
  assert.equal(created.queryMode, 'close');
  assert.equal(created.querySource, 'web');
  assert.equal(collectorDispatchCount(), 0);
});

test('同一股票收盘快照在下个交易日开市前直接命中缓存', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call, closeFetchCount } = setup({ closeResult, isReusableCloseResult: () => true });
  data.users[0].darkFundRemaining = 3;
  await call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_close_cache_first', query_mode: 'close', source: 'web',
  });
  await call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_close_cache_second', query_mode: 'close', source: 'web',
  });
  assert.equal(closeFetchCount(), 1);
  assert.equal(data.darkFundCloseCache['600105'].result.stockCode, '600105');
  assert.equal(data.darkFundOrders[1].closeCacheHit, true);
  assert.equal(data.darkFundOrders[1].queryMode, 'close');
});

test('盘后缓存独立于订单列表保存并可直接复用', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call, closeFetchCount } = setup({ closeResult, isReusableCloseResult: () => true });
  data.users[0].darkFundRemaining = 3;
  await call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'df_close_cache_store',
  });
  data.darkFundOrders = [];
  const cached = await call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'df_close_cache_reuse',
  });
  assert.equal(closeFetchCount(), 1);
  assert.equal(cached.queryMode, 'close');
  assert.equal(cached.querySource, 'web');
  assert.equal(data.darkFundOrders[0].closeCacheHit, true);
});

test('15点后的盘中结果缓存到下个交易日开市前并跳过采集器', async () => {
  const { data, call, collectorDispatchCount } = setup();
  data.users[0].darkFundRemaining = 3;
  const first = await call('POST', '/api/dark-funds/orders/intraday', {
    stockCode: '600105', request_id: 'df_intraday_after_close_first',
  });
  const firstOrder = data.darkFundOrders.find((item) => item.id === first.orderId);
  firstOrder.createdAt = Date.parse('2026-09-30T07:01:00Z');
  assert.equal(collectorDispatchCount(), 1);
  await call('POST', '/api/stock-analysis/callback', successCallback(firstOrder), '', { 'x-stock-callback-token': 'callback-secret' });
  assert.equal(data.darkFundIntradayCache['600105'].result.stockCode, '600105');

  const second = await call('POST', '/api/dark-funds/orders/intraday', {
    stockCode: '600105', request_id: 'df_intraday_after_close_cached',
  });
  assert.equal(second.ready, true);
  assert.equal(second.queryMode, 'intraday');
  assert.equal(second.querySource, 'collector');
  assert.equal(second.source, 'cache');
  assert.equal(collectorDispatchCount(), 1);
  assert.equal(data.darkFundOrders.at(-1).intradayCacheHit, true);
});

test('暗盘包月只免除盘后查询扣次，盘中查询仍扣减次数', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call } = setup({ closeResult });
  data.users[0].darkFundCloseExpire = Date.now() + 30 * 86400000;
  data.users[0].darkFundRemaining = 0;
  data.users[0].darkFundManualRemaining = 0;
  const close = await call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_close_monthly_20260930', query_mode: 'close', source: 'web',
  });
  assert.equal(close.closeMonthlyActive, true);
  assert.equal(close.remaining, 0);
  assert.equal(data.users[0].darkFundRemaining, 0);
  assert.equal(data.darkFundOrders[0].quotaSource, 'close_month');

  data.users[0].darkFundManualRemaining = 1;
  data.users[0].darkFundRemaining = 1;
  const intraday = await call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_intraday_monthly_20260930', query_mode: 'intraday', source: 'collector',
  });
  assert.equal(intraday.remaining, 0);
  assert.equal(data.users[0].darkFundRemaining, 0);
});

test('monthly 99th request succeeds, concurrent 100th fails, retries remain idempotent, admin unlock works', async () => {
  const closeResult = require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call } = setup({ closeResult });
  data.users[0].darkFundCloseExpire = Date.now() + 30 * 86400000;
  data.darkFundOrders = Array.from({ length: 98 }, (_, i) => ({ id: 'seed' + i, userId: 'u1', quotaSource: 'close_month', createdAt: Date.now(), status: 'READY' }));
  const body = i => ({ stockCode: '600105', request_id: 'monthly_limit_test_' + i, source: 'web' });
  const results = await Promise.allSettled([call('POST', '/api/dark-funds/orders/close', body(99)), call('POST', '/api/dark-funds/orders/close', body(100))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const rejected = results.find(r => r.status === 'rejected');
  assert.equal(rejected.reason.status, 429);
  assert.equal(rejected.reason.message, '查询过于频繁，请稍后再试');
  const successful = data.darkFundOrders[98];
  const duplicate = await call('POST', '/api/dark-funds/orders/close', { ...body(99), request_id: successful.clientRequestId });
  assert.equal(duplicate.duplicate, true);
  assert.equal(data.darkFundOrders.length, 99);
  data.users[0].darkFundCloseUnlockedDate = require('../src/membership').closeDarkFundDay();
  await call('POST', '/api/dark-funds/orders/close', body(101));
  assert.equal(data.darkFundOrders.length, 100);
});

test('盘后接口未配置时不创建工单也不扣次数', async () => {
  const { data, call } = setup();
  await assert.rejects(call('POST', '/api/dark-funds/orders', {
    stockCode: '600105', request_id: 'df_close_missing_source', query_mode: 'close', source: 'web',
  }), { status: 503 });
  assert.equal(data.darkFundOrders.length, 0);
  assert.equal(data.users[0].darkFundRemaining, 2);
});

test('invalid or failed collector results do not silently complete an order', async () => {
  const { data, call } = setup();
  const created = await call('POST', '/api/dark-funds/orders', { stockCode: '600105' });
  const bad = successCallback(data.darkFundOrders[0]);
  bad.dark_net = 1;
  await assert.rejects(call('POST', '/api/stock-analysis/callback', bad, '', { 'x-stock-callback-token': 'callback-secret' }), { status: 400 });
  assert.equal(data.darkFundOrders[0].status, 'FAILED');
  assert.match(data.darkFundOrders[0].collectorError, /加总存在误差/);
  assert.equal(data.users[0].darkFundRemaining, 2);
  assert.equal((await call('POST', '/api/stock-analysis/callback', {
    order_id: created.orderId, stock_code: '600105', status: 'failed', error: '手机离线',
  }, '', { 'x-stock-callback-token': 'callback-secret' })).ok, true);
  assert.equal(data.darkFundOrders[0].status, 'FAILED');
  assert.equal(data.users[0].darkFundRemaining, 2);
});

test('a completed legacy order can receive its missing two images exactly once', async () => {
  const { data, call } = setup();
  const created = await call('POST', '/api/dark-funds/orders', { stockCode: '600105' });
  const payload = successCallback(data.darkFundOrders[0]);
  await call('POST', '/api/stock-analysis/callback', payload, '', { 'x-stock-callback-token': 'callback-secret' });
  const order = data.darkFundOrders[0];
  delete order.collectorResult.images;
  order.snapshot.result.images = [];
  order.snapshot.note.images = [];
  data.notes[0].images = [];
  data.notes[0].cover = '';
  const repaired = await call('POST', '/api/stock-analysis/callback', payload, '', { 'x-stock-callback-token': 'callback-secret' });
  assert.equal(repaired.imagesUpdated, true);
  assert.equal(data.notes[0].images.length, 2);
  const duplicate = await call('POST', '/api/stock-analysis/callback', payload, '', { 'x-stock-callback-token': 'callback-secret' });
  assert.equal(duplicate.imagesUpdated, false);
});

test('dispatch failure refunds quota and records a failed ticket', async () => {
  const { data, call } = setup({ dispatchError: true });
  await assert.rejects(call('POST', '/api/dark-funds/orders', { stockCode: '600105' }), /采集机离线/);
  assert.equal(data.users[0].darkFundRemaining, 2);
  assert.equal(data.darkFundOrders[0].status, 'DISPATCH_FAILED');
});

test('users without quota can inspect quota but cannot submit a query', async () => {
  const { data, call } = setup();
  const emptyQuota = await call('GET', '/api/dark-funds/trade-date', {}, 'Bearer u2');
  assert.equal(emptyQuota.remaining, 0);
  assert.equal(emptyQuota.darkFundEnabled, false);
  await assert.rejects(call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'new_user_without_quota_001',
  }, 'Bearer u2'), { status: 403 });
  data.users[0].darkFundRemaining = 0;
  await assert.rejects(call('POST', '/api/dark-funds/orders', { stockCode: '600105' }), { status: 403 });
});

test('决策先锋需要独立权限且不影响盘后查询', async () => {
  const { data, call } = setup({
    closeResult: require('../src/dark-fund-close').normalizeCloseDarkFund(require('../src/dark-fund-close').SAMPLE_CLOSE_PAYLOAD, '600105'),
  });
  data.users[0].decisionPioneerEnabled = false;
  const tradeDate = await call('GET', '/api/dark-funds/trade-date');
  assert.equal(tradeDate.decisionPioneerEnabled, false);
  await assert.rejects(call('POST', '/api/dark-funds/orders/intraday', {
    stockCode: '600105', request_id: 'decision_disabled_001',
  }), { status: 403 });
  const close = await call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'close_without_decision_001',
  });
  assert.equal(close.ready, true);
});

test('只开通决策拼单也可以使用盘中采集且不能使用盘后查询', async () => {
  const { data, call } = setup();
  data.users[0].darkFundEnabled = false;
  data.users[0].decisionPioneerEnabled = true;
  const intraday = await call('POST', '/api/dark-funds/orders/intraday', {
    stockCode: '600105', request_id: 'decision_only_intraday_001',
  });
  assert.equal(intraday.queryMode, 'intraday');
  await assert.rejects(call('POST', '/api/dark-funds/orders/close', {
    stockCode: '600105', request_id: 'decision_only_close_001',
  }), { status: 403 });
});

test('单次支付后并发续查只创建一个普通工单并扣一次', async () => {
  const { normalizeCloseDarkFund, SAMPLE_CLOSE_PAYLOAD } = require('../src/dark-fund-close');
  const { call, data } = setup({ closeResult: normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, '600105') });
  const body = { stockCode: '600105', request_id: 'df_paid_DFP20261121' };
  const submit = () => call('POST', '/api/dark-funds/orders/close', body);
  const [first, second] = await Promise.all([submit(), submit()]);
  assert.equal(first.orderId, second.orderId);
  assert.equal(data.darkFundOrders.length, 1);
  assert.equal(data.users[0].darkFundRemaining, 1);
});

test('watchlist refresh creates one ordinary order and preserves free credits', async () => {
  const { normalizeCloseDarkFund, SAMPLE_CLOSE_PAYLOAD } = require('../src/dark-fund-close');
  const result = normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call, collectorDispatchCount } = setup({ closeResult: result, isReusableCloseResult: () => true });
  const [user] = data.users;
  user.darkFundRemaining = 1;
  user.darkFundTrialRemaining = 1;
  const seeded = { id: 'previous-order', userId: user.id, stockCode: '600105', status: 'READY', snapshot: { result } };
  data.darkFundOrders.push(seeded);
  const item = '/api/dark-funds/watchlist/600105';
  await assert.rejects(call('PUT', item, { orderId: seeded.id }, 'Bearer u2'), { status: 404 });
  assert.equal((await call('PUT', item, { orderId: seeded.id })).saved, true);
  assert.equal((await call('GET', item)).result.stockCode, '600105');
  assert.equal((await call('GET', '/api/dark-funds/watchlist', {}, 'Bearer u2')).list.length, 0);
  const body = { request_id: 'stock_watchlist_refresh', query_mode: 'intraday', benefit: 'gold_daily' };
  const refresh = await call('POST', item + '/refresh', body);
  const duplicate = await call('POST', item + '/refresh', body);
  assert.equal(duplicate.orderId, refresh.orderId);
  assert.equal(data.darkFundOrders.length, 2);
  assert.equal(data.darkFundOrders[1].watchlistRefresh, true);
  assert.equal(data.darkFundOrders[1].queryMode, 'close');
  assert.notEqual(data.darkFundOrders[1].quotaSource, 'gold_daily');
  assert.equal(user.darkFundRemaining, 0);
  assert.equal(user.darkFundTrialRemaining, 1);
  assert.equal(user.goldDarkFundLastUsedDate, undefined);
  assert.equal(collectorDispatchCount(), 0);
  assert.equal((await call('GET', item)).orderId, refresh.orderId);
  await assert.rejects(call('POST', item + '/refresh', { request_id: 'another_watchlist_refresh' }), { status: 403 });
  assert.equal(user.darkFundTrialRemaining, 1);
  assert.equal((await call('DELETE', item)).saved, false);
  await assert.rejects(call('GET', item), { status: 404 });
});

test('a visible ranking snapshot can be saved and opened without charging for another query', async () => {
  const { normalizeCloseDarkFund, SAMPLE_CLOSE_PAYLOAD } = require('../src/dark-fund-close');
  const result = normalizeCloseDarkFund(SAMPLE_CLOSE_PAYLOAD, '600105');
  const { data, call, closeFetchCount } = setup();
  data.settings = { darkFundRankingEnabled: true };
  data.darkFundRankings = { [result.tradeDate]: { tradeDate: result.tradeDate, inflow: [{ stockCode: '600105' }], results: { '600105': result } } };
  const visible = await call('GET', '/api/dark-funds/ranking/600105');
  assert.equal(visible.result.tradeDate, result.tradeDate);
  await call('PUT', '/api/dark-funds/watchlist/600105', { rankingDate: result.tradeDate });
  const list = await call('GET', '/api/dark-funds/watchlist');
  assert.equal(list.list[0].main, result.days.at(-1).main);
  assert.equal((await call('GET', '/api/dark-funds/watchlist/600105')).rankingDate, result.tradeDate);
  assert.equal(closeFetchCount(), 0);
  assert.equal(data.darkFundOrders.length, 0);
});


test('legacy free-query endpoint ignores expired gold rights but preserves authentication, idempotency and daily limit', async () => {
  const source=require('../src/dark-fund-close');
  const closeResult=source.normalizeCloseDarkFund(source.SAMPLE_CLOSE_PAYLOAD,'600105');
  const {data,call,closeFetchCount}=setup({closeResult,isReusableCloseResult:()=>true});
  Object.assign(data.users[0],{goldExpire:1,darkFundEnabled:false,darkFundRemaining:0});
  const body={stockCode:'600105',request_id:'legacy_free_expired_01'};
  await assert.rejects(call('POST','/api/dark-funds/orders/gold',body,''),{status:401});
  const state=await call('GET','/api/dark-funds/trade-date');
  assert.equal(state.goldDarkFundAvailable,true);
  const results=await Promise.allSettled([call('POST','/api/dark-funds/orders/gold',body),call('POST','/api/dark-funds/orders/gold',{...body,request_id:'legacy_free_expired_02'})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(data.darkFundOrders.length,1);
  assert.equal(data.darkFundOrders[0].quotaSource,'gold_daily');
  assert.equal(data.users[0].darkFundRemaining,0);
  assert.equal(closeFetchCount(),1);
  const again=await call('POST','/api/dark-funds/orders/gold',body);
  assert.equal(again.duplicate,true);
  assert.equal((await call('GET','/api/dark-funds/trade-date')).goldDarkFundAvailable,false);
});

test('K 线补拉接口要求登录并在短时间内复用缓存', async () => {
  let fetchCount = 0;
  const { call } = setup({
    fetchCloseKline: async (stockCode) => {
      fetchCount += 1;
      assert.equal(stockCode, '600105');
      return {
        bars: [{ date: '2026-09-30', open: 10, high: 11, low: 9, close: 10.5 }],
        quantBars: [], latest: null, priceDecimals: 2, srLadder: null,
        signals: { events: [], riskVolDump: false }, trendLine: [], isIntradayEstimate: false, adjustLabel: '前复权',
      };
    },
  });
  await assert.rejects(call('GET', '/api/dark-funds/kline', {}, 'Bearer invalid', {}, { stockCode: '600105' }), { status: 401 });
  const first = await call('GET', '/api/dark-funds/kline', {}, 'Bearer u1', {}, { stockCode: '600105' });
  const second = await call('GET', '/api/dark-funds/kline', {}, 'Bearer u1', {}, { stockCode: '600105' });
  assert.equal(first.kline.bars.length, 1);
  assert.equal(second.kline.bars[0].close, 10.5);
  assert.equal(fetchCount, 1);
});
