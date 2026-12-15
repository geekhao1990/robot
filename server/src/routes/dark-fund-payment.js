const crypto = require('crypto');
const db = require('../db');
const auth = require('../auth');
const wechatPay = require('../wechat-pay');
const { addManualDarkFundQuota, refreshDarkFundQuota, activateCloseDarkFund, activateCourse, closeDarkFundActiveAt, closeDarkFundDailyLimit, serviceActiveAt } = require('../membership');
const { trialRemaining } = require('../dark-fund-trial');
const { pubUser, reviewModeApplies } = require('../util');
const { pushNotification } = require('../notifications');
const { PRODUCTS, paymentOrderView } = require('../payment-orders');

const DAY_MS = 24 * 3600 * 1000;
const digest = (code) => crypto.createHash('sha256').update(code).digest('hex');

function orderNo(prefix) {
  return `${prefix}${Date.now()}${crypto.randomBytes(5).toString('hex')}`.slice(0, 32);
}

function issueAgentCourseCard(data, order) {
  const cards = Array.isArray(data.giftCards) ? data.giftCards : [];
  let card = cards.find((item) => item.sourceOrderId === order.id);
  if (!card) {
    const known = new Set(cards.map((item) => item.codeHash));
    let rawCode;
    do {
      rawCode = crypto.randomBytes(16).toString('hex').toUpperCase();
    } while (known.has(digest(rawCode)));
    const code = rawCode.match(/.{4}/g).join('-');
    card = {
      id: crypto.randomUUID(),
      batchId: `agent:${order.id}`,
      type: 'course_month',
      label: '直播课月卡',
      days: 30,
      quota: 0,
      code,
      codeHash: digest(rawCode),
      createdAt: Date.now(),
      status: 'unused',
      source: 'agent_internal_purchase',
      sourceOrderId: order.id,
      agentUserId: order.userId,
    };
    data.giftCards = cards.concat(card);
  }
  order.giftCardId = card.id;
  order.cardCode = card.code;
  return card;
}

function transactionMatches(transaction, order) {
  const amount = transaction && transaction.amount || {};
  return transaction
    && transaction.trade_state === 'SUCCESS'
    && transaction.appid === process.env.WECHAT_APP_ID
    && transaction.mchid === process.env.WECHAT_PAY_MCH_ID
    && transaction.out_trade_no === order.id
    && Number(amount.total) === order.amount
    && amount.currency === 'CNY';
}

function activateOrder(data, order, transactionId) {
  if (order.status === 'SUCCESS' && order.creditedAt) return false;
  const user = (data.users || []).find((item) => item.id === order.userId);
  if (!user) throw Object.assign(new Error('支付订单用户不存在'), { status: 404 });
  const product = PRODUCTS[order.product];
  if (order.product === PRODUCTS.agent_course_month.id) {
    issueAgentCourseCard(data, order);
  } else if (product && product.quota) {
    addManualDarkFundQuota(user, product.quota);
    user.darkFundEnabled = true;
  } else if (order.product === 'course_month') {
    const now = Date.now();
    activateCourse(user, 30, now);
    // Honor an already-created legacy order, never attach gold to new orders.
    if (order.goldDays === 30) user.goldExpire = Math.max(Number(user.goldExpire) || 0, user.courseExpire);
  } else if (product && product.days) {
    activateCloseDarkFund(user, Date.now(), product.days);
    // Only explicit legacy order promises remain; new SKUs have no goldDays.
    if (order.goldDays === 30 && order.product === 'dark_fund_month') {
      user.goldExpire = order.rulesVersion >= 2
        ? Math.max(Number(user.goldExpire) || 0, user.darkFundCloseExpire)
        : Math.max(Number(user.goldExpire) || 0, Date.now()) + 30 * DAY_MS;
    }
  } else if (order.product === PRODUCTS.gold_year.id) {
    const now = Date.now();
    user.goldExpire = Math.max(Number(user.goldExpire) || 0, now) + (order.rulesVersion >= 2 ? 365 : 360) * DAY_MS;
  } else {
    throw Object.assign(new Error('支付商品无效'), { status: 400 });
  }
  order.status = 'SUCCESS';
  order.paidAt = order.paidAt || Date.now();
  order.creditedAt = order.creditedAt || Date.now();
  order.transactionId = transactionId || order.transactionId || '';
  const notification = order.product === PRODUCTS.gold_year.id
    ? {
      type: 'gold_opened',
      title: '金手指已开通',
      content: `${(order.amount / 100).toFixed(2)}元购买成功，金手指有效期已增加${order.rulesVersion >= 2 ? 365 : 360}天，查看需观看激励广告。`,
      targetType: 'gold',
      dedupeKey: `gold-payment:${order.id}`,
    }
    : order.product === 'course_month' ? {
      type: 'gold_opened', title: '所有老师直播课已开通', content: '所有老师直播课有效期已增加30天。', targetType: 'none', dedupeKey: `course-payment:${order.id}`,
    } : order.product === PRODUCTS.agent_course_month.id ? {
      type: 'agent_internal_purchase',
      title: '代理内购卡密已发放',
      content: '课程月卡（30天）卡密已发放，请在内购订单中查看。',
      targetType: 'none',
      dedupeKey: `agent-internal-payment:${order.id}`,
    } : {
      type: 'dark_recharge',
      title: product.days ? '普通查询套餐已开通' : '暗盘查询次数到账',
      content: product.days ? `${(order.amount / 100).toFixed(2)}元购买成功，普通查询有效期已增加${product.days}天。` : `${(order.amount / 100).toFixed(2)}元购买成功，已增加${product.quota}次长期有效暗盘查询。`,
      targetType: 'dark_history',
      dedupeKey: `dark-fund-payment:${order.id}`,
    };
  pushNotification(data, user.id, notification);
  db.save();
  return true;
}

function publicOrder(order, user, options = {}) {
  const quota = refreshDarkFundQuota(user);
  return {
    ...paymentOrderView(order, options),
    creditedQuota: Number((PRODUCTS[order.product] || {}).quota) || 0,
    remaining: quota.total + trialRemaining(user),
    closeMonthlyActive: closeDarkFundActiveAt(user),
    closeDailyLimit: closeDarkFundDailyLimit(user),
    closeMonthlyExpireAt: Number(user.darkFundCloseExpire) || 0,
    expiringRemaining: quota.service,
    permanentRemaining: quota.manual + trialRemaining(user),
    serviceExpireAt: Number(user.serviceExpire) || 0,
    darkFundUnlimited: serviceActiveAt(user),
    user: pubUser(user),
  };
}

module.exports = function register(router, HttpError) {
  const authenticatedUser = (ctx) => {
    const uid = auth.userIdFor(ctx.headers.authorization);
    if (!uid) throw new HttpError(401, '未登录');
    const user = (db.get().users || []).find((item) => item.id === uid);
    if (!user) throw new HttpError(401, '用户不存在');
    return user;
  };
  const currentUser = (ctx) => {
    if (reviewModeApplies(ctx, db.get())) throw new HttpError(403, '功能暂未开放');
    return authenticatedUser(ctx);
  };

  const createOrder = async (ctx, product) => {
    const user = currentUser(ctx);
    if (product.agentOnly && user.isAgent !== true) throw new HttpError(403, '仅代理可访问内购');
    if (!user.wxOpenId || user.wxOpenId === 'local-preview-user') {
      throw new HttpError(503, '请使用真实微信账号登录后支付');
    }
    wechatPay.requireConfig();
    const data = db.get();
    data.paymentOrders = Array.isArray(data.paymentOrders) ? data.paymentOrders : [];
    const order = {
      id: orderNo(product.prefix),
      userId: user.id,
      product: product.id,
      amount: product.amount,
      goldDays: product.goldDays || 0,
      rulesVersion: 2,
      productName: product.orderName,
      internalPurchase: product.internalPurchase === true,
      status: 'CREATED',
      createdAt: Date.now(),
    };
    data.paymentOrders.push(order);
    db.save();
    try {
      const result = await wechatPay.createJsapiPayment({
        outTradeNo: order.id,
        description: product.description,
        merchantGoodsId: product.id,
        goodsName: product.goodsName,
        amount: order.amount,
        openid: user.wxOpenId,
      });
      // A fast payment callback may already have completed this order.
      if (order.status === 'CREATED') order.status = 'NOTPAY';
      order.prepayId = result.prepayId;
      db.save();
      return { orderId: order.id, amount: order.amount, payment: result.payment };
    } catch (error) {
      if (order.status !== 'SUCCESS') {
        order.status = 'FAILED';
        order.error = String(error && error.message || '微信支付下单失败').slice(0, 300);
      }
      db.save();
      throw error;
    }
  };

  const getOrder = async (ctx, product) => {
    const user = currentUser(ctx);
    if (product.agentOnly && user.isAgent !== true) throw new HttpError(403, '仅代理可访问内购');
    const data = db.get();
    const order = (data.paymentOrders || []).find((item) => item.id === ctx.params.id && item.userId === user.id && item.product === product.id);
    if (!order) throw new HttpError(404, '支付订单不存在');
    if (order.status !== 'SUCCESS') {
      const transaction = await wechatPay.queryPayment(order.id);
      if (transaction.trade_state === 'SUCCESS') {
        if (!transactionMatches(transaction, order)) throw new HttpError(400, '微信支付订单信息不匹配');
        activateOrder(data, order, transaction.transaction_id);
      } else {
        order.status = String(transaction.trade_state || order.status || 'NOTPAY');
      }
      db.save();
    }
    return publicOrder(order, user, { includeCard: product.internalPurchase === true });
  };

  router.post('/api/dark-funds/topup-orders', (ctx) => {
    const sku = String((ctx.body || {}).sku || '').trim();
    const product = PRODUCTS.dark_fund_10.id === sku ? PRODUCTS.dark_fund_10 : null;
    if (!product) throw new HttpError(400, '请选择有效的暗盘次数套餐');
    return createOrder(ctx, product);
  });
  router.get('/api/dark-funds/topup-orders/:id', (ctx) => {
    const data = db.get();
    const order = (data.paymentOrders || []).find((item) => item.id === ctx.params.id);
    const product = order && [PRODUCTS.dark_fund_10, PRODUCTS.dark_fund_week, PRODUCTS.dark_fund_100, PRODUCTS.dark_fund_300, PRODUCTS.dark_fund_month, PRODUCTS.dark_fund_500, PRODUCTS.dark_fund_1000].find((item) => item.id === order.product);
    if (!product) throw new HttpError(404, '支付订单不存在');
    return getOrder(ctx, product);
  });
  router.post('/api/gold/purchase-orders', (ctx) => {
    authenticatedUser(ctx);
    throw new HttpError(410, '金手指已向注册用户免费开放，无需购买');
  });
  router.get('/api/gold/purchase-orders/:id', (ctx) => getOrder(ctx, PRODUCTS.gold_year));
  router.post('/api/course/purchase-orders', (ctx) => createOrder(ctx, PRODUCTS.course_month));
  router.get('/api/course/purchase-orders/:id', (ctx) => getOrder(ctx, PRODUCTS.course_month));

  router.get('/api/agent/internal-purchase/catalog', (ctx) => {
    const user = currentUser(ctx);
    if (user.isAgent !== true) throw new HttpError(403, '仅代理可访问内购');
    const product = PRODUCTS.agent_course_month;
    return {
      isAgent: true,
      products: [{
        sku: product.id,
        name: '课程月卡（30天）',
        amount: product.amount,
        priceText: (product.amount / 100).toFixed(2),
        days: product.courseDays,
      }],
    };
  });

  router.get('/api/agent/internal-purchase/orders', (ctx) => {
    const user = currentUser(ctx);
    if (user.isAgent !== true) throw new HttpError(403, '仅代理可访问内购');
    const page = Math.max(1, Number(ctx.query.page) || 1);
    const size = Math.max(1, Math.min(50, Number(ctx.query.size) || 20));
    const orders = (db.get().paymentOrders || [])
      .filter((order) => order.userId === user.id && order.internalPurchase === true)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const start = (page - 1) * size;
    return {
      list: orders.slice(start, start + size).map((order) => paymentOrderView(order, { includeCard: true })),
      page,
      size,
      total: orders.length,
      pages: Math.max(1, Math.ceil(orders.length / size)),
    };
  });

  router.post('/api/agent/internal-purchase/orders', (ctx) => {
    const sku = String((ctx.body || {}).sku || '').trim();
    if (sku !== PRODUCTS.agent_course_month.id) throw new HttpError(400, '请选择有效的内购商品');
    return createOrder(ctx, PRODUCTS.agent_course_month);
  });

  router.get('/api/agent/internal-purchase/orders/:id', (ctx) => getOrder(ctx, PRODUCTS.agent_course_month));

  router.get('/api/payment-orders', (ctx) => {
    const user = authenticatedUser(ctx);
    const page = Math.max(1, Number(ctx.query.page) || 1);
    const size = Math.max(1, Math.min(50, Number(ctx.query.size) || 20));
    const orders = (db.get().paymentOrders || [])
      .filter((order) => order.userId === user.id)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const start = (page - 1) * size;
    return {
      list: orders.slice(start, start + size).map(paymentOrderView),
      page,
      size,
      total: orders.length,
      pages: Math.max(1, Math.ceil(orders.length / size)),
    };
  });

  router.post('/api/payments/notify', (ctx) => {
    const transaction = wechatPay.verifyAndDecryptNotification(ctx.headers, ctx.rawBody || '');
    if (!transaction) return { code: 'SUCCESS', message: '成功' };
    const data = db.get();
    const order = (data.paymentOrders || []).find((item) => item.id === transaction.out_trade_no && PRODUCTS[item.product]);
    if (!order) throw new HttpError(404, '支付订单不存在');
    if (!transactionMatches(transaction, order)) throw new HttpError(400, '支付回调订单信息不匹配');
    activateOrder(data, order, transaction.transaction_id);
    return { code: 'SUCCESS', message: '成功' };
  });
};
