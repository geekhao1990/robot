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

module.exports = { feishuTokens, parseFeishuWebhooks, sendFeishuTargets };
