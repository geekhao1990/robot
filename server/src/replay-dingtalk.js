const { isLiveCourse, courseTitle } = require('./live-course');
const { resourceList } = require('./resource-links');
const { shareUrl } = require('./replay-quark');

const { feishuTokens, sendFeishuTargets } = require('./feishu-webhooks');

const CHANNELS = {
  dingTalk: {
    label: '钉钉',
    endpoint: 'https://oapi.dingtalk.com/robot/send',
    setting: 'replayRobotToken',
    deliveries: 'replayDingTalkDeliveries',
  },
  feishu: {
    label: '飞书',
    endpoint: 'https://open.feishu.cn/open-apis/bot/v2/hook',
    setting: 'replayFeishuToken',
    deliveries: 'replayFeishuDeliveries',
  },
};

function quarkLink(note) {
  if (!isLiveCourse(note)) return '';
  const link = resourceList(note).find(item => item.provider === 'quark')?.url;
  if (!link) return '';
  try {
    shareUrl(link);
    return link;
  } catch {
    return '';
  }
}

function clipboardText(note, link) {
  const teacher = [...new Set((note.liveAnchors || []).map(value => String(value || '').trim()).filter(Boolean))].join('、') || '老师';
  const title = courseTitle(note.title, note.liveStartTime) || '课程回放';
  return `我用夸克网盘给你分享了【${teacher}】${title}，点击链接或复制整段内容，打开「夸克APP」即可获取。\n链接：${link}`;
}

function dingTalkTokenFromWebhook(input) {
  let url;
  try {
    url = new URL(input);
  } catch {}
  const token = url?.searchParams.get('access_token');
  if (!url || url.origin !== 'https://oapi.dingtalk.com' || url.pathname !== '/robot/send' ||
      url.username || url.password || !/^[\w-]{1,256}$/.test(token || '')) {
    throw new Error('请填写钉钉群自定义机器人的完整 Webhook 地址');
  }
  return token;
}

function feishuTokenFromWebhook(input) {
  let url;
  try {
    url = new URL(input);
  } catch {}
  const match = url?.pathname.match(/^\/open-apis\/bot\/v2\/hook\/([\w-]{1,256})$/);
  if (!url || url.origin !== 'https://open.feishu.cn' || !match ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('请填写飞书群自定义机器人的完整 Webhook 地址');
  }
  return match[1];
}

async function postText(channel, token, content, request) {
  const config = CHANNELS[channel];
  const url = new URL(config.endpoint);
  if (channel === 'dingTalk') url.searchParams.set('access_token', token);
  else url.pathname += `/${token}`;
  const body = channel === 'dingTalk'
    ? { msgtype: 'text', text: { content } }
    : { msg_type: 'text', content: { text: content } };
  const response = await request(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (channel === 'dingTalk') {
    if (response.ok && result.errcode === 0) return '';
    const reason = String(result.errmsg || '');
    if (/keyword|关键词/i.test(reason)) return '钉钉关键词未匹配';
    if (/whitelist|not in white|不在白名单/i.test(reason)) return '服务器 IP 未通过钉钉白名单校验';
    return '钉钉拒收，错误码 ' + (Number.isSafeInteger(result.errcode) ? result.errcode : response.status);
  }
  if (response.ok && result.code === 0) return '';
  const reason = String(result.msg || result.StatusMessage || '');
  if (/signature|sign|签名/i.test(reason)) return '飞书签名校验失败';
  if (/keyword|关键词/i.test(reason)) return '飞书关键词未匹配';
  return '飞书拒收，错误码 ' + (Number.isSafeInteger(result.code) ? result.code : response.status);
}

function combinedStatus(note, statuses) {
  const url = quarkLink(note);
  if (!url) return null;
  const channels = {};
  for (const [key, config] of Object.entries(CHANNELS)) {
    channels[key] = statuses[key] || { state: 'unsent' };
  }
  const values = Object.values(channels);
  if (values.every(item => item.state === 'sent')) return { state: 'sent', error: '', channels };
  if (values.some(item => item.state === 'sending')) return { state: 'sending', error: '', channels };
  if (values.some(item => item.state === 'pending')) return { state: 'pending', error: '', channels };
  if (values.some(item => ['failed', 'unknown'].includes(item.state))) {
    const errors = Object.entries(channels)
      .filter(([, item]) => item.error)
      .map(([key, item]) => `${CHANNELS[key].label}：${item.error}`);
    return { state: 'failed', error: errors.join('；'), channels };
  }
  return { state: 'unsent', error: '', channels };
}

function createRobot(store, request = fetch) {
  const data = () => store.get();
  const inFlight = new Map();
  const records = channel => (data()[CHANNELS[channel].deliveries] ||= {});

  function track(note, previous) {
    const url = quarkLink(note);
    if (url === quarkLink(previous)) return false;
    for (const channel of Object.keys(CHANNELS)) {
      const deliveries = records(channel);
      if (url) deliveries[note.id] = { url, state: 'pending' };
      else delete deliveries[note.id];
    }
    return !!url;
  }

  function channelStatus(note, channel) {
    const url = quarkLink(note);
    if (!url) return null;
    const key = `${channel}:${note.id}`;
    const record = records(channel)[note.id];
    if (!record || record.url !== url) return { state: 'unsent', error: '' };
    if (record.state === 'sending' && !inFlight.has(key)) {
      return { state: 'unknown', error: '上次发送结果未确认' };
    }
    return { state: record.state, error: record.error || '', ...(channel === 'feishu' && record.targets ? { targets: record.targets } : {}) };
  }

  function status(note) {
    const statuses = {};
    for (const channel of Object.keys(CHANNELS)) statuses[channel] = channelStatus(note, channel);
    return combinedStatus(note, statuses);
  }

  async function deliver(note, channel, record, manual) {
    const config = CHANNELS[channel];
    const token = data().settings?.[config.setting];
    const tokens = channel === 'feishu' ? feishuTokens(data().settings) : [];
    if (channel === 'feishu' ? !tokens.length : !token) {
      if (record.state === 'sent') return;
      Object.assign(record, { state: 'failed', error: `尚未配置${config.label}机器人` });
    } else {
      record.state = 'sending';
      record.error = '';
      await store.save();
      if (records(channel)[note.id] !== record ||
          quarkLink(data().notes.find(item => item.id === note.id)) !== record.url) {
        return;
      }
      if (!manual && data().settings?.reviewModeEnabled === true) {
        record.state = 'pending';
        await store.save();
        return;
      }
      try {
        if (channel === 'feishu') {
          Object.assign(record, await sendFeishuTargets(tokens, async target => {
            const error = await postText(channel, target, clipboardText(note, record.url), request);
            return { state: error ? 'failed' : 'sent', error };
          }));
        } else {
          record.error = await postText(channel, token, clipboardText(note, record.url), request);
          record.state = record.error ? 'failed' : 'sent';
        }
      } catch {
        record.state = 'unknown';
        record.error = `发送结果未确认，请先查看${config.label}群`;
      }
    }
    await store.save();
  }

  function sendChannel(noteId, channel, manual) {
    const note = data().notes.find(item => item.id === noteId);
    const url = quarkLink(note);
    if (!url) throw new Error('这节直播课还没有可发送的夸克链接');
    const key = `${channel}:${noteId}`;
    if (inFlight.has(key)) return inFlight.get(key);
    const deliveries = records(channel);
    if (manual && deliveries[noteId]?.url !== url) deliveries[noteId] = { url, state: 'pending' };
    const record = deliveries[noteId];
    if (!record || record.url !== url || (!manual && record.state !== 'pending')) {
      return Promise.resolve(channelStatus(note, channel));
    }
    const task = deliver(note, channel, record, manual)
      .finally(() => inFlight.delete(key))
      .then(() => channelStatus(note, channel));
    inFlight.set(key, task);
    return task;
  }

  async function send(noteId, manual = false) {
    const note = data().notes.find(item => item.id === noteId);
    if (!note || !quarkLink(note)) throw new Error('这节直播课还没有可发送的夸克链接');
    await Promise.all(Object.keys(CHANNELS).map(channel => sendChannel(noteId, channel, manual)));
    return status(note);
  }

  async function drain() {
    if (data().settings?.reviewModeEnabled === true) return;
    for (const channel of Object.keys(CHANNELS)) {
      for (const [id, record] of Object.entries(data()[CHANNELS[channel].deliveries] || {})) {
        if (data().settings?.reviewModeEnabled === true) return;
        if (record.state === 'pending' &&
            quarkLink(data().notes.find(note => note.id === id)) === record.url) {
          await sendChannel(id, channel, false);
        }
      }
    }
  }

  let draining;
  function kick() {
    if (!draining) {
      draining = drain()
        .catch(() => console.error('[课程机器人] 推送状态保存失败'))
        .finally(() => {
          draining = null;
        });
    }
    return draining;
  }

  async function idle() {
    await draining;
    await Promise.allSettled([...inFlight.values()]);
  }

  return {
    tokenFromWebhook: dingTalkTokenFromWebhook,
    feishuTokenFromWebhook,
    track,
    status,
    channelStatus,
    send,
    kick,
    idle,
  };
}

module.exports = { CHANNELS, createRobot, postText };
