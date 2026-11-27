const crypto = require('crypto');
const { lookupStock, stockDisplayName } = require('./stock-lookup');
const { compactDate } = require('./trading-date');

const DARK_FUND_AUTHOR_ID = 'u1787979756047';

function ensureDarkFundAuthor(data) {
  let author = data.users.find((item) => item.id === DARK_FUND_AUTHOR_ID);
  if (!author) {
    author = {
      id: DARK_FUND_AUTHOR_ID,
      name: '暗盘',
      avatar: '/images/profile-dark-funds.png',
      desc: '暗盘资金数据',
      follows: 0,
      likes: 0,
      goldExpire: 0,
      goldDarkFundLastUsedDate: '',
      goldQuotaGiftMigrated: true,
      serviceExpire: 0,
      servicePlan: '',
      courseAccessPermanent: false,
      official: true,
      darkFundEnabled: false,
      decisionPioneerEnabled: false,
      darkFundRemaining: 0,
      darkFundManualRemaining: 0,
      darkFundServiceRemaining: 0,
      createdAt: Date.now(),
      tags: [],
    };
    data.users.push(author);
  }
  author.name = '暗盘';
  author.official = true;
  return author;
}

function callbackNumber(value, field) {
  if (value === null || value === undefined || value === '') throw new Error(`${field}缺失`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${field}格式不正确`);
  return number;
}

function normalizeCollectorResult(payload, order) {
  const analysis = payload && payload.analysis && typeof payload.analysis === 'object' ? payload.analysis : {};
  const analysisTitle = String(analysis.title || '').trim();
  const score = callbackNumber(analysis.score, '综合评分');
  const paragraph1 = String(analysis.paragraph_1 || '').trim();
  const paragraph2 = String(analysis.paragraph_2 || '').trim();
  const paragraph3 = String(analysis.paragraph_3 || '').trim();
  const result = {
    orderId: String(payload.order_id || '').trim(),
    stockCode: String(payload.stock_code || '').trim(),
    stockName: String(payload.stock_name || '').trim(),
    tradingDate: String(payload.trading_date || '').trim(),
    capturedAt: String(payload.captured_at || '').trim(),
    latestPrice: callbackNumber(payload.latest_price, '最新价'),
    pctChange: callbackNumber(payload.pct_change, '涨跌幅'),
    fundUnit: callbackNumber(payload.fund_unit, '资金单位'),
    mainNet: callbackNumber(payload.main_net, '主力净流入'),
    brightNet: callbackNumber(payload.bright_net, '主力明盘'),
    darkNet: callbackNumber(payload.dark_net, '主力暗盘'),
    source: ['cache', 'phone'].includes(String(payload.source || '')) ? String(payload.source) : 'phone',
    images: Array.isArray(payload.image_urls) ? payload.image_urls.map((item) => String(item || '').trim()) : [],
    analysis: {
      title: analysisTitle,
      score,
      paragraph_1: paragraph1,
      ...(paragraph2 ? { paragraph_2: paragraph2 } : {}),
      paragraph_3: paragraph3,
    },
  };
  if (result.orderId !== order.id) throw new Error('回调订单号不匹配');
  if (result.stockCode !== order.stockCode) throw new Error('回调股票代码不匹配');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result.tradingDate)) throw new Error('交易日格式不正确');
  if (result.tradingDate !== order.tradeDate) throw new Error('回调交易日不匹配');
  if (!result.stockName) throw new Error('股票名称缺失');
  if (![0, 1].includes(result.fundUnit)) throw new Error('资金单位仅允许0（万元）或1（亿元）');
  if (!analysisTitle) throw new Error('笔记标题缺失');
  if (score < 0 || score > 10 || Math.round(score * 2) !== score * 2) {
    throw new Error('综合评分必须为0到10之间的0.5分档数字');
  }
  if (!paragraph1 || !paragraph3) throw new Error('三段论文字不完整');
  if (result.images.length !== 2 || result.images.some((item) => !/^https:\/\//i.test(item))) {
    throw new Error('工单图片不完整');
  }
  const tolerance = Math.max(0.02, Math.abs(result.mainNet) * 0.01);
  if (Math.abs(result.brightNet + result.darkNet - result.mainNet) > tolerance) {
    throw new Error('主力明盘与暗盘加总存在误差');
  }
  return result;
}

function activateDarkFundOrder(data, order, collectorResult, readyAt = Date.now()) {
  if (order.status === 'READY' || order.status === 'SUCCESS') return false;
  const shortDate = compactDate(order.tradeDate);
  const author = ensureDarkFundAuthor(data);
  const result = collectorResult || order.collectorResult;
  if (!result || !result.analysis) throw new Error('采集结果不存在');
  const paragraphs = [result.analysis.paragraph_1, result.analysis.paragraph_2, result.analysis.paragraph_3].filter(Boolean);
  order.status = 'READY';
  order.readyAt = readyAt;
  order.viewedAt = 0;
  order.collectorResult = result;
  order.callbackAt = readyAt;
  const images = result.images.slice(0, 2);
  const scoreText = Number.isInteger(result.analysis.score)
    ? String(result.analysis.score)
    : result.analysis.score.toFixed(1);
  const note = {
    id: `dark_${order.id}`,
    visibility: 'private',
    ownerUserId: order.userId,
    title: result.analysis.title,
    content: paragraphs.join('\n\n'),
    images,
    cover: images[0] || '',
    coverRatio: 1.25,
    authorId: author.id,
    author: { id: author.id, name: '暗盘', avatar: author.avatar || '' },
    category: '资料',
    type: 'material',
    tags: ['暗盘资金', order.stockCode, `score${scoreText}`],
    likes: crypto.randomInt(5, 101),
    collects: crypto.randomInt(5, 101),
    riskDisclaimerEnabled: true,
    visible: true,
    free: false,
    video: false,
    time: readyAt,
  };
  order.noteId = note.id;
  order.snapshot = {
    version: 2,
    product: '六位神奇数字',
    stockCode: order.stockCode,
    stockName: result.stockName,
    tradeDate: order.tradeDate,
    compactTradeDate: shortDate,
    generatedAt: readyAt,
    result,
    note,
  };
  data.notes = Array.isArray(data.notes) ? data.notes : [];
  if (!data.notes.some((item) => item.id === note.id)) data.notes.unshift(note);
  return true;
}

function activateCloseDarkFundOrder(order, closeResult, readyAt = Date.now()) {
  order.status = 'READY';
  order.readyAt = readyAt;
  order.viewedAt = 0;
  order.callbackAt = readyAt;
  order.closeResult = closeResult;
  order.snapshot = {
    version: 1,
    product: '盘后暗盘',
    resultType: 'close_snapshot',
    stockCode: order.stockCode,
    stockName: closeResult.stockName,
    tradeDate: closeResult.tradeDate,
    compactTradeDate: compactDate(closeResult.tradeDate),
    generatedAt: readyAt,
    result: closeResult,
  };
  return true;
}

function attachDarkFundImages(data, order, images) {
  if (!Array.isArray(images) || images.length !== 2) return false;
  if (order.collectorResult) order.collectorResult.images = images.slice();
  const noteId = order.noteId || (order.snapshot && order.snapshot.note && order.snapshot.note.id);
  const note = (data.notes || []).find((item) => item.id === noteId);
  if (note) {
    note.images = images.slice();
    note.cover = images[0];
  }
  if (order.snapshot) {
    if (order.snapshot.result) order.snapshot.result.images = images.slice();
    if (order.snapshot.note) {
      order.snapshot.note.images = images.slice();
      order.snapshot.note.cover = images[0];
    }
  }
  return true;
}

function refreshDarkFundOrderResult(data, order, result) {
  const noteId = order.noteId || (order.snapshot && order.snapshot.note && order.snapshot.note.id);
  const note = (data.notes || []).find((item) => item.id === noteId);
  if (!note || !result || !result.analysis) return false;
  const paragraphs = [result.analysis.paragraph_1, result.analysis.paragraph_2, result.analysis.paragraph_3].filter(Boolean);
  const scoreText = Number.isInteger(result.analysis.score)
    ? String(result.analysis.score)
    : result.analysis.score.toFixed(1);
  note.title = result.analysis.title;
  note.content = paragraphs.join('\n\n');
  note.tags = ['暗盘资金', order.stockCode, `score${scoreText}`];
  if (Array.isArray(result.images) && result.images.length === 2) {
    note.images = result.images.slice();
    note.cover = result.images[0];
  }
  order.collectorResult = result;
  order.callbackAt = Date.now();
  if (order.snapshot) {
    order.snapshot.result = result;
    order.snapshot.note = { ...order.snapshot.note, ...note };
  }
  return true;
}

function snapshotKind({ kind, versionLabel, versionKey }) {
  const token = String(kind || '').trim().toLowerCase();
  const label = String(versionLabel || '').trim();
  const key = String(versionKey || '').trim();
  if (['intraday', 'snapshot', 'realtime', 'live', '盘中'].includes(token)
      || /盘中|午间|午盘|实时|intraday|realtime/i.test(label + ' ' + key)) return 'intraday';
  if (token === 'close' || /收盘|盘后|close/i.test(label + ' ' + key)) return 'close';
  if (/T(?:[01]\d|2[0-3]):?[0-5]\d/i.test(key)) return 'intraday';
  return 'unknown';
}

function publicDarkFundOrder(order) {
  const ready = order.status === 'READY' || order.status === 'SUCCESS';
  const snapshotResult = order.snapshot && order.snapshot.result;
  let mappedStockName = '';
  try { mappedStockName = lookupStock(order.stockCode).stockName; } catch (error) {}
  const stockName = order.stockName || (snapshotResult && snapshotResult.stockName) || (order.collectorResult && order.collectorResult.stockName) || mappedStockName;
  return {
    id: order.id,
    stockCode: order.stockCode,
    stockName,
    stockDisplayName: stockDisplayName(stockName),
    queryMode: order.queryMode || 'intraday',
    querySource: order.querySource || 'collector',
    quotaSource: order.quotaSource || '',
    resultType: order.snapshot && order.snapshot.resultType || 'article',
    tradeDate: order.tradeDate,
    compactTradeDate: compactDate(order.tradeDate),
    amount: order.amount,
    status: order.status,
    ready,
    unread: order.status === 'READY' && !order.viewedAt,
    createdAt: order.createdAt,
    paidAt: order.paidAt || 0,
    readyAt: order.readyAt || order.paidAt || 0,
    viewedAt: order.viewedAt || 0,
    dispatchedAt: order.dispatchedAt || 0,
    failedAt: order.failedAt || 0,
    error: order.status === 'FAILED' || order.status === 'DISPATCH_FAILED'
      ? (order.collectorError || order.dispatchError || '查询失败')
      : '',
    source: order.collectorResult ? order.collectorResult.source : '',
    noteId: order.noteId || (order.snapshot && order.snapshot.note && order.snapshot.note.id) || '',
    snapshot: snapshotResult?.type === 'close_snapshot'
      ? { ...order.snapshot, result: { ...snapshotResult, kind: snapshotKind(snapshotResult) } }
      : order.snapshot || null,
  };
}

module.exports = {
  snapshotKind,
  attachDarkFundImages,
  activateDarkFundOrder,
  activateCloseDarkFundOrder,
  normalizeCollectorResult,
  publicDarkFundOrder,
  refreshDarkFundOrderResult,
};
