const PRODUCTS = Object.freeze({
  // 历史单次支付仅用于已创建订单的微信支付回调和旧订单展示，不再开放新下单。
  dark_fund_once: Object.freeze({
    id: 'dark_fund_once', amount: 10, quota: 1, prefix: 'DFP', description: '暗盘单次查询（历史）', goodsName: '暗盘单次查询（历史）', orderName: '暗盘单次查询（历史）', legacyOnly: true,
  }),
  // 当前唯一的新购暗盘次数套餐。
  dark_fund_10: Object.freeze({
    id: 'dark_fund_10', amount: 100, quota: 10, prefix: 'DF10', description: '获取10次资金流向特权', goodsName: '资金流向特权10次', orderName: '资金流向特权 · 10次',
  }),
  // 历史周卡、月卡和大额次数包仅用于查询及结算旧订单。
  dark_fund_week: Object.freeze({
    id: 'dark_fund_week', amount: 990, days: 7, prefix: 'DFW', description: '普通查询7天不限次', goodsName: '普通查询7天', orderName: '普通查询 · 7天',
  }),
  dark_fund_100: Object.freeze({
    id: 'dark_fund_100', amount: 5000, quota: 100, prefix: 'DF100', description: '充值暗盘次数（100次）', goodsName: '暗盘查询次数充值100次', orderName: '暗盘查询次数 · 100次',
  }),
  // 历史商品只用于查询旧订单，不再进入新下单 SKU 列表。
  dark_fund_500: Object.freeze({
    id: 'dark_fund_500', amount: 20000, quota: 500, prefix: 'DF500', description: '充值暗盘次数（500次）', goodsName: '暗盘查询次数充值500次', orderName: '暗盘查询次数 · 500次（历史）',
  }),
  dark_fund_300: Object.freeze({
    id: 'dark_fund_300', amount: 9900, quota: 300, prefix: 'DF300', description: '充值暗盘次数（300次）', goodsName: '暗盘查询次数充值300次', orderName: '暗盘查询次数 · 300次',
  }),
  dark_fund_month: Object.freeze({
    id: 'dark_fund_month', amount: 2900, days: 30, prefix: 'DFM', description: '普通查询包月', goodsName: '普通查询包月30天', orderName: '普通查询包月 · 30天',
  }),
  dark_fund_1000: Object.freeze({
    id: 'dark_fund_1000', amount: 24000, quota: 1000, prefix: 'DF1000', description: '充值暗盘次数（1000次）', goodsName: '暗盘查询次数充值1000次', orderName: '暗盘查询次数 · 1000次',
  }),
  gold_year: Object.freeze({
    id: 'gold_year', amount: 990, goldDays: 365, prefix: 'GYP', description: '金手指年度权益（需看激励广告）', goodsName: '金手指365天', orderName: '金手指 · 365天',
  }),
  course_month: Object.freeze({
    id: 'course_month', amount: 1900, courseDays: 30, prefix: 'CRM', description: '所有老师直播课30天', goodsName: '所有老师直播课30天', orderName: '所有老师直播课 · 30天',
  }),
  agent_course_month: Object.freeze({
    id: 'agent_course_month',
    amount: 1000,
    courseDays: 30,
    prefix: 'AGCM',
    description: '代理内购课程月卡30天',
    goodsName: '课程月卡30天',
    orderName: '课程月卡 · 30天',
    agentOnly: true,
    internalPurchase: true,
  }),
});

const STATUS_LABELS = Object.freeze({
  CREATED: '创建中',
  NOTPAY: '待付款',
  USERPAYING: '支付中',
  SUCCESS: '已付款',
  CLOSED: '已关闭',
  REVOKED: '已撤销',
  PAYERROR: '支付失败',
  FAILED: '下单失败',
  REFUND: '已退款',
});

function paymentOrderView(order, options = {}) {
  const product = PRODUCTS[order && order.product] || {};
  const status = String(order && order.status || 'CREATED').toUpperCase();
  const view = {
    orderId: String(order && order.id || ''),
    product: String(order && order.product || ''),
    productName: order.productName || (order.product === 'gold_year' && !(order.rulesVersion >= 2) ? '金手指会员 · 360天' : product.orderName) || product.goodsName || String(order && order.product || '支付订单'),
    amount: Number(order && order.amount) || 0,
    status,
    statusLabel: STATUS_LABELS[status] || status,
    createdAt: Number(order && order.createdAt) || 0,
    paidAt: Number(order && order.paidAt) || 0,
    creditedAt: Number(order && order.creditedAt) || 0,
  };
  if (options.admin === true) {
    view.userId = String(order && order.userId || '');
    view.transactionId = String(order && order.transactionId || '');
    view.error = String(order && order.error || '');
  }
  if (product.internalPurchase || order && order.internalPurchase === true) {
    view.internalPurchase = true;
    if (options.includeCard === true) view.cardCode = String(order && order.cardCode || '');
  }
  return view;
}

module.exports = { PRODUCTS, STATUS_LABELS, paymentOrderView };
