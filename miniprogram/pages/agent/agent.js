const api = require('../../utils/api');
const store = require('../../utils/store');
const { refreshTabBar } = require('../../utils/util');

const ENTERPRISE_WECHAT_QR = '/images/enterprise-wechat.jpg';
const PROMO_TEXT = 'AI 回答不满意？需要金手指、暗盘或服务包，请联系客服 👇';
const GOLD_REPLY_TEXT = '请添加客服领取金手指，点击或长按下方二维码 👇';
const AUTO_MESSAGE_KEY = 'agent_auto_message';

Page({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    headerHeight: 64,
    messages: [],
    draft: '',
    loading: false,
    scrollTo: 'bottom',
    meInitial: '我',
    suggests: ['MACD 指标', '复盘技巧', '缠论', '视频教程'],
  },

  _id: 0,

  nextId() {
    return ++this._id;
  },

  onLoad() {
    const app = getApp();
    const user = store.getUser();
    this.setData({
      statusBarHeight: app.globalData.statusBarHeight,
      navBarHeight: app.globalData.navBarHeight,
      headerHeight: app.globalData.statusBarHeight + app.globalData.navBarHeight,
      meInitial: user && user.name ? user.name.slice(0, 1) : '我',
    });
  },

  onShow() {
    refreshTabBar(this, 1);
    const autoMessage = wx.getStorageSync(AUTO_MESSAGE_KEY);
    if (autoMessage) {
      wx.removeStorageSync(AUTO_MESSAGE_KEY);
      if (autoMessage === '金手指') this.replyGoldFinger();
    }
  },

  replyGoldFinger() {
    const typingId = this.nextId();
    const messages = this.data.messages.concat(
      { id: this.nextId(), role: 'user', content: '金手指' },
      { id: typingId, role: 'assistant', content: '', typing: true, typingText: '正在回复' }
    );
    this.setData({ messages, draft: '' });
    this.scrollToBottom();
    setTimeout(() => {
      const nextMessages = this.data.messages.map((message) => (
        message.id === typingId
          ? {
            id: typingId,
            role: 'assistant',
            promo: true,
            content: GOLD_REPLY_TEXT,
            qr: ENTERPRISE_WECHAT_QR,
          }
          : message
      ));
      this.setData({ messages: nextMessages });
      this.scrollToBottom();
    }, 500);
  },

  pushMessage(message) {
    this.setData({ messages: this.data.messages.concat({ id: this.nextId(), ...message }) });
    this.scrollToBottom();
  },

  onInput(event) {
    this.setData({ draft: event.detail.value });
  },

  onSuggest(event) {
    this.setData({ draft: event.currentTarget.dataset.q });
    this.onSend();
  },

  onSend() {
    const text = this.data.draft.trim();
    if (!text || this.data.loading) return;
    this.setData({ draft: '', loading: true });
    this.pushMessage({ role: 'user', content: text });

    const typingId = this.nextId();
    this.setData({
      messages: this.data.messages.concat({ id: typingId, role: 'assistant', content: '', typing: true }),
    });
    this.scrollToBottom();

    api.search(text)
      .then((list) => {
        const notes = (list || []).slice(0, 6);
        const content = notes.length
          ? `为你找到 ${notes.length} 篇与「${text}」相关的笔记：`
          : `没有找到与「${text}」相关的笔记，换个关键词试试～`;
        const messages = this.data.messages.map((message) => (
          message.id === typingId ? { ...message, content, typing: false, notes } : message
        ));
        messages.push({
          id: this.nextId(),
          role: 'assistant',
          promo: true,
          content: PROMO_TEXT,
          qr: ENTERPRISE_WECHAT_QR,
        });
        this.setData({ messages, loading: false });
        this.scrollToBottom();
      })
      .catch(() => {
        const messages = this.data.messages.map((message) => (
          message.id === typingId
            ? {
              ...message,
              content: '搜索服务暂时不可用，请稍后再试。',
              typing: false,
            }
            : message
        ));
        this.setData({ messages, loading: false });
        this.scrollToBottom();
      });
  },

  goNote(event) {
    wx.navigateTo({ url: `/pages/detail/detail?id=${encodeURIComponent(event.currentTarget.dataset.id)}` });
  },

  previewQr(event) {
    const url = event.currentTarget.dataset.url;
    if (url) wx.previewImage({ urls: [url], current: url });
  },

  scrollToBottom() {
    this.setData({ scrollTo: '' });
    wx.nextTick(() => this.setData({ scrollTo: 'bottom' }));
  },
});
