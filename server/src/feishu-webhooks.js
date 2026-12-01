const crypto = require('crypto');
const feishuTargetId = token => crypto.createHash('sha256').update(token).digest('hex');
function feishuTargetRows(settings) {
  return feishuTokens(settings).map((token, index) => ({ id: feishuTargetId(token), label: '已配置机器人 ' + (index + 1) }));
}
function prepareFeishuChanges(body, parseToken) {
  const add = body.replayFeishuWebhookAdd || [];
  const remove = body.replayFeishuWebhookRemove || [];
  if (!Array.isArray(add) || !Array.isArray(remove) || remove.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) {
    throw new Error('飞书机器人配置格式不正确');
  }
  return { add: parseFeishuWebhooks(add, parseToken), remove };
}
function applyFeishuChanges(settings, changes) {
  const remove = new Set(changes.remove);
  return [...new Set([...feishuTokens(settings).filter(token => !remove.has(feishuTargetId(token))), ...changes.add])];
}

function feishuTokens(settings = {}) {
  const values = Array.isArray(settings.replayFeishuTokens)
    ? settings.replayFeishuTokens : [settings.replayFeishuToken];
  return [...new Set(values.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))];
}

function parseFeishuWebhooks(input, parseToken) {
  let values = input;
  if (typeof values === 'string') {
    const text = values.trim();
    if (text.startsWith('[')) {
      try { values = JSON.parse(text); }
      catch { throw new Error('飞书 Webhook 数组格式不正确'); }
    } else values = text.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  }
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('飞书 Webhook 请使用地址数组或每行一个完整地址');
  }
  return [...new Set(values.map(value => parseToken(value.trim())))];
}

async function sendFeishuTargets(tokens, send) {
  const targets = await Promise.all(tokens.map(async (token, index) => {
    try { return { index: index + 1, ...await send(token) }; }
    catch { return { index: index + 1, state: 'unknown', error: '发送结果未确认，请先查看飞书群' }; }
  }));
  return {
    state: targets.every(item => item.state === 'sent') ? 'sent'
      : targets.some(item => item.state === 'unknown') ? 'unknown' : 'failed',
    error: targets.filter(item => item.error).map(item => `第${item.index}个机器人：${item.error}`).join('；'),
    targets,
  };
}

module.exports = { feishuTargetRows, prepareFeishuChanges, applyFeishuChanges, feishuTokens, parseFeishuWebhooks, sendFeishuTargets };
