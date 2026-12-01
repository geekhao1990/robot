const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const { feishuTokens, sendFeishuTargets } = require('./feishu-webhooks');
const { screenshotHtml } = require('./replay-browser');

const WIDTH = 1080;
const HEIGHT = 1250;
const POSTER_VERSION = 5;
const UPLOAD_DIR = process.env.GOLD_SHARE_UPLOAD_DIR
  ? path.resolve(process.env.GOLD_SHARE_UPLOAD_DIR)
  : path.resolve(__dirname, '../public/uploads');
const QR_FILE = path.resolve(__dirname, '../public/assets/gold-miniapp-qr.png');
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || 'https://app.nankaitechschool.com').replace(/\/+$/, '');

function sortedRecords(data) {
  const records = new Map();
  for (const item of data.goldFingerRecords || []) {
    const date = String(item.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const current = records.get(date);
    if (!current || Number(item.updatedAt) >= Number(current.updatedAt)) records.set(date, item);
  }
  return [...records.values()]
    .map((item) => {
      const yang = Math.max(0, Math.min(100, Number(item.yang) || 0));
      return { ...item, yang, yin: 100 - yang };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.updatedAt) - Number(a.updatedAt));
}

function latestRecord(data) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  return sortedRecords(data).find(item => item.date <= today) || null;
}

function trendText(value) {
  return String(value) === 'down' ? '下跌' : '上涨';
}

function fingerText(value) {
  return String(value) === 'silver' ? '银手指' : '金手指';
}

async function generatePoster({ data, record, records, screenshot = screenshotHtml, now = Date.now(), signal } = {}) {
  if (!record) throw new Error('暂无可分享的金手指数据');
  if (!fs.existsSync(QR_FILE)) throw new Error('缺少金手指小程序二维码图片');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const output = path.join(UPLOAD_DIR, `gold-share-${record.date}.png`);
  const yang = Math.max(0, Math.min(100, Number(record.yang) || 0));
  const yin = 100 - yang;
  const position = Math.max(0, Math.min(100, Number(record.position) || 0));
  const finger = fingerText(record.finger);
  const trend = trendText(record.trend);
  const qr = `data:image/png;base64,${fs.readFileSync(QR_FILE).toString('base64')}`;
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  *{box-sizing:border-box}
  html,body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:#edf1f5;color:#202632;font-family:"WenQuanYi Zen Hei","Noto Sans CJK SC","Microsoft YaHei",sans-serif}
  .poster{width:100%;height:100%;padding:32px 58px;background:linear-gradient(180deg,#f8fafc 0%,#edf1f5 100%)}
  .top-meta{display:flex;justify-content:flex-end;margin-bottom:12px;color:#7b8491;font-size:24px;font-weight:500}
  .screen{position:relative;width:964px;height:748px;overflow:hidden;border:1px solid #dce2e8;border-radius:28px;background:#f6f7f9;box-shadow:0 16px 40px rgba(37,49,64,.11)}
  .status{height:42px;padding:11px 30px 0;display:flex;justify-content:space-between;color:#586170;font-size:16px;background:#fff}
  .nav{height:68px;display:flex;align-items:center;justify-content:center;position:relative;border-bottom:1px solid #eef0f3;background:#fff}
  .back{position:absolute;left:28px;font-size:40px;line-height:1;color:#222}
  .nav-title{font-size:29px;font-weight:700}
  .content{padding:22px 24px 20px}
  .hero{padding:24px 30px 26px;border-radius:22px;background:linear-gradient(145deg,#202632,#394251);color:#fff;box-shadow:0 12px 28px rgba(32,38,50,.18)}
  .hero-top{display:flex;align-items:flex-start;justify-content:space-between}
  .eyebrow{font-size:17px;letter-spacing:3px;color:rgba(255,255,255,.58)}
  .date{margin-top:6px;font-size:23px;font-weight:650}
  .updated{padding:7px 13px;border-radius:999px;background:rgba(255,255,255,.1);font-size:16px;color:#d8dee8}
  .finger{margin-top:27px;text-align:center;font-family:serif;font-size:64px;letter-spacing:8px;font-weight:900;text-shadow:0 5px 20px rgba(220,228,240,.25)}
  .finger.silver{color:#e9edf3}
  .finger.gold{color:#f4cf78;text-shadow:0 5px 20px rgba(244,207,120,.22)}
  .finger-caption{margin-top:5px;text-align:center;color:rgba(255,255,255,.5);font-size:16px;letter-spacing:4px}
  .metrics{display:flex;gap:16px;margin-top:16px}
  .metric{flex:1;padding:21px;background:#fff;border:1px solid #e7eaf0;border-radius:18px}
  .label{font-size:18px;color:#89919c}
  .value{margin-top:8px;font-size:46px;font-weight:850}
  .yang{color:#c44c38}
  .yin{color:#38445d}
  .signals{display:grid;grid-template-columns:1.15fr 1fr 1fr;gap:14px;margin-top:15px}
  .signal{padding:19px 20px;background:#fff;border:1px solid #e7eaf0;border-radius:18px}
  .signal-value{margin-top:7px;font-size:27px;font-weight:800;white-space:nowrap}
  .silver-value{color:#4a566b}
  .gold-value{color:#ac7725}
  .down{color:#168c62}
  .up{color:#d34936}
  .position{color:#3f3327}
  .cta{display:flex;align-items:center;height:390px;margin-top:24px;padding:38px 42px;border-radius:26px;background:#fff;border:1px solid #dfe5eb;box-shadow:0 12px 30px rgba(37,49,64,.08)}
  .qr{width:270px;height:270px;object-fit:contain;border-radius:12px;background:#fff}
  .cta-text{margin-left:42px}
  .cta-label{font-size:19px;color:#ff1757;font-weight:750;letter-spacing:2px}
  .cta-title{margin-top:14px;font-size:40px;font-weight:850;line-height:1.3}
  .cta-sub{margin-top:17px;font-size:25px;color:#687280;line-height:1.65}
  .brand-line{margin-top:21px;font-size:23px;font-weight:750;color:#ac7725}
</style>
</head>
<body>
<div class="poster">
  <div class="top-meta">${record.date}</div>
  <div class="screen">
    <div class="status"><span>15:00</span><span>●●●　▰</span></div>
    <div class="nav"><div class="back">‹</div><div class="nav-title">金手指阴阳谱</div></div>
    <div class="content">
      <div class="hero">
        <div class="hero-top"><div><div class="eyebrow">TODAY</div><div class="date">${record.date}</div></div><div class="updated">今日数据</div></div>
        <div class="finger ${record.finger === 'silver' ? 'silver' : 'gold'}">${finger}</div>
        <div class="finger-caption">金手指阴阳谱</div>
      </div>
      <div class="metrics">
        <div class="metric"><div class="label">阳谱</div><div class="value yang">${yang}%</div></div>
        <div class="metric"><div class="label">阴谱</div><div class="value yin">${yin}%</div></div>
      </div>
      <div class="signals">
        <div class="signal"><div class="label">点金</div><div class="signal-value ${record.finger === 'silver' ? 'silver' : 'gold'}-value">${finger}</div></div>
        <div class="signal"><div class="label">趋势</div><div class="signal-value ${record.trend === 'down' ? 'down' : 'up'}">${record.trend === 'down' ? '↓ ' : '↑ '}${trend}</div></div>
        <div class="signal"><div class="label">建议水位</div><div class="signal-value position">${position}%</div></div>
      </div>
    </div>
  </div>
  <div class="cta">
    <img class="qr" src="${qr}">
    <div class="cta-text">
      <div class="cta-label">指标仓库</div>
      <div class="cta-title">查看实时金手指和暗盘资金</div>
      <div class="cta-sub">搜索“指标仓库”小程序<br>长按识别小程序码</div>
      <div class="brand-line">金手指阴阳谱 · 每日更新</div>
    </div>
  </div>
</div>
<script>
  const img = document.querySelector('.qr');
  Promise.resolve(img.decode ? img.decode() : Promise.resolve())
    .then(() => document.fonts && document.fonts.ready)
    .then(() => { document.title = 'gold-share-ready'; })
    .catch(() => { document.title = 'gold-share-error'; });
</script>
</body>
</html>`;
  await screenshot({ html, output, width: WIDTH, height: HEIGHT, timeout: 30000, signal });
  if (!fs.existsSync(output) || fs.statSync(output).size <= 0) throw new Error('金手指分享图生成失败');
  return {
    record,
    rows: [],
    file: output,
    url: `${PUBLIC_BASE_URL}/uploads/${path.basename(output)}`,
    generatedAt: now,
  };
}

function webhookStatus(response, result, channel) {
  if (channel === 'dingTalk') {
    if (response.ok && result.errcode === 0) return { state: 'sent', error: '' };
    return { state: 'failed', error: String(result.errmsg || `HTTP ${response.status}`) };
  }
  if (response.ok && result.code === 0) return { state: 'sent', error: '' };
  return { state: 'failed', error: String(result.msg || `HTTP ${response.status}`) };
}

async function sendPosterToChannel(options) {
  if (options.channel !== 'feishu') return sendPosterToTarget(options);
  const tokens = feishuTokens(options.settings);
  if (!tokens.length) return { state: 'disabled', error: '' };
  const result = await sendFeishuTargets(tokens, token => sendPosterToTarget({
    ...options, settings: { ...options.settings, replayFeishuToken: token },
  }));
  return { ...result, state: result.state === 'unknown' ? 'failed' : result.state };
}

async function sendPosterToTarget({ channel, settings, poster, request = fetch }) {
  const token = channel === 'dingTalk' ? settings.replayRobotToken : settings.replayFeishuToken;
  if (!token) return { state: 'disabled', error: '' };
  const summary = `${poster.record.date}｜${fingerText(poster.record.finger)}｜阳谱 ${poster.record.yang}%｜阴谱 ${poster.record.yin}%｜趋势 ${trendText(poster.record.trend)}｜建议水位 ${Number(poster.record.position) || 0}%`;
  if (channel === 'dingTalk') {
    const url = `https://oapi.dingtalk.com/robot/send?access_token=${encodeURIComponent(token)}`;
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'markdown', markdown: { title: '金手指分享图', text: `### 金手指阴阳谱\\n${summary}\\n\\n![金手指分享图](${poster.url})` } }),
    });
    return webhookStatus(response, await response.json().catch(() => ({})), channel);
  }
  const url = `https://open.feishu.cn/open-apis/bot/v2/hook/${encodeURIComponent(token)}`;
  const response = await request(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ msg_type: 'post', content: { post: { zh_cn: { title: '金手指分享图', content: [
      [{ tag: 'a', text: `查看${poster.record.date}今日金手指`, href: poster.url }],
    ] } } } }),
  });
  return webhookStatus(response, await response.json().catch(() => ({})), channel);
}

function posterSignature(record) {
  return JSON.stringify([
    POSTER_VERSION,
    record.date,
    record.yang,
    record.yin,
    record.finger,
    record.trend,
    Number(record.position) || 0,
  ]);
}

function deliveryStatus(data, date) {
  const delivery = data.goldShareBotDeliveries && data.goldShareBotDeliveries[date];
  return delivery ? {
    state: delivery.state || 'pending',
    error: delivery.error || '',
    updatedAt: Number(delivery.updatedAt) || 0,
    channels: delivery.channels || {},
  } : {
    state: 'pending',
    error: '',
    updatedAt: 0,
    channels: {},
  };
}

function robotConfiguration(data) {
  const settings = data.settings || {};
  return {
    dingTalk: Boolean(settings.replayRobotToken),
    feishu: feishuTokens(settings).length > 0,
  };
}

function createService({ store = db, request = fetch, generator = generatePoster, now = Date.now } = {}) {
  function state(data) {
    data.goldShareBotDeliveries ||= {};
    return data.goldShareBotDeliveries;
  }
  async function poster({ force = false } = {}) {
    const data = store.get();
    const record = latestRecord(data);
    if (!record) throw new Error('暂无可分享的金手指数据');
    const previous = state(data)[record.date];
    const signature = posterSignature(record);
    const cachedFile = path.join(UPLOAD_DIR, `gold-share-${record.date}.png`);
    if (!force && previous?.posterUrl && previous.signature === signature && fs.existsSync(cachedFile)) {
      return { record, file: cachedFile, url: previous.posterUrl, generatedAt: previous.generatedAt };
    }
    const result = await generator({ data, record, records: data.goldFingerRecords || [], now: now() });
    state(data)[record.date] = {
      ...(previous || {}), posterUrl: result.url, generatedAt: result.generatedAt, signature,
      channels: previous?.channels || {}, state: previous?.state || 'pending',
    };
    await store.save();
    return result;
  }
  async function send({ manual = false, force = false, autoKey = '' } = {}) {
    const data = store.get();
    const current = await poster({ force: force || manual });
    const delivery = state(data)[current.record.date];
    const automaticAlreadySent = autoKey
      ? delivery.state === 'sent' && delivery.autoKey === autoKey
      : delivery.state === 'sent';
    if (!manual && automaticAlreadySent) {
      return {
        ...delivery,
        record: current.record,
        posterUrl: current.url,
        generatedAt: current.generatedAt,
        skipped: true,
      };
    }
    const tasks = await Promise.allSettled(['dingTalk', 'feishu'].map(async channel => [
      channel,
      await sendPosterToChannel({ channel, settings: data.settings || {}, poster: current, request }),
    ]));
    const channels = {};
    for (const task of tasks) {
      if (task.status === 'fulfilled') channels[task.value[0]] = task.value[1];
      else channels[tasks.indexOf(task) === 0 ? 'dingTalk' : 'feishu'] = { state: 'failed', error: task.reason?.message || '发送失败' };
    }
    const configured = Object.values(channels).filter(item => item.state !== 'disabled');
    const failures = Object.entries(channels)
      .filter(([, item]) => item.state === 'failed')
      .map(([channel, item]) => `${channel === 'dingTalk' ? '钉钉' : '飞书'}：${item.error || '发送失败'}`);
    delivery.channels = channels;
    delivery.error = failures.join('；');
    delivery.state = configured.length && configured.every(item => item.state === 'sent') ? 'sent'
      : configured.some(item => item.state === 'failed') ? 'failed' : 'pending';
    if (!configured.length) delivery.state = 'disabled';
    delivery.updatedAt = now();
    delivery.manual = manual;
    if (!manual && delivery.state === 'sent' && autoKey) delivery.autoKey = autoKey;
    await store.save();
    return {
      ...delivery,
      record: current.record,
      posterUrl: current.url,
      generatedAt: current.generatedAt,
    };
  }
  return { poster, send };
}

module.exports = {
  WIDTH, HEIGHT, latestRecord, trendText, fingerText,
  generatePoster, sendPosterToChannel, createService, deliveryStatus, robotConfiguration,
  ...createService(),
};
