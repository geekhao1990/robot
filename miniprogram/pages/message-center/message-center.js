const api = require('../../utils/api');
const { openGoldEntry } = require('../../utils/gold-entry');
const store = require('../../utils/store');

function formatTime(timestamp) {
  const value = Number(timestamp) || 0;
  if (!value) return '';
  const diff = Math.max(0, Date.now() - value);
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const ICONS = {
  followed_note: '/images/note-service.svg',
  dark_recharge: '/images/market-gold.svg',
  dark_ready: '/images/market-dark.svg',
  gold_changed: '/images/market-gold.svg',
};
const GOLD_CHANGED_CONTENT = '金手指数据已发生变化，请及时查看';

Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  onPullDownRefresh() { return this.load(this.data.page || 1); },
  data: {
    loading: true,
    list: [],
    unread: 0,
    page: 1,
    totalPages: 1,
    total: 0,
    error: '',
    notificationsHidden: false,
  },

  onLoad() {
    if (!store.isLogin()) return wx.redirectTo({ url: '/pages/login/login' });
    return Promise.all([this.refreshVisibility(), this.load()]);
  },

  load(page = 1) {
    if (this._loadingPromise) return this._loadingPromise;
    if (this.data.notificationsHidden) return Promise.resolve();
    const sequence = this._loadSequence = (this._loadSequence || 0) + 1;
    this.setData({ loading: true, error: '' });
    const request = api.getSystemNotifications(page)
      .then((result) => {
        if (sequence !== this._loadSequence || this.data.notificationsHidden) return;
        const list = ((result && result.list) || []).map((item) => ({
          ...item,
          unread: !Number(item.readAt),
          icon: ICONS[item.type] || '/images/notification.svg',
          content: item.type === 'gold_changed' ? GOLD_CHANGED_CONTENT : item.content,
          timeText: formatTime(item.createdAt),
        }));
        const unread = Number(result && result.unread) || 0;
        this.setData({
          list,
          unread,
          page: Number(result && result.page) || 1,
          totalPages: Number(result && result.totalPages) || 1,
          total: Number(result && result.total) || 0,
        });
        this.updateUnreadBadge(unread);
      })
      .catch(() => {
        if (sequence !== this._loadSequence || this.data.notificationsHidden) return;
        this.setData({ error: '消息加载失败，点击重试' });
        if (wx.showToast) wx.showToast({ title: '消息加载失败', icon: 'none' });
      })
      .finally(() => {
        if (sequence === this._loadSequence && !this.data.notificationsHidden) {
          this.setData({ loading: false });
        }
        if (this._loadingPromise === request) this._loadingPromise = null;
      });
    this._loadingPromise = request;
    return request;
  },

  retry() {
    return this.load(this.data.page || 1);
  },

  refreshVisibility() {
    if (typeof api.getSystemNotificationSummary !== 'function') return Promise.resolve();
    const sequence = this._visibilitySequence = (this._visibilitySequence || 0) + 1;
    return api.getSystemNotificationSummary()
      .then((result) => {
        if (sequence !== this._visibilitySequence) return;
        this.applyNotificationVisibility(result && result.hidden === true, result && result.unread);
      })
      .catch(() => {});
  },

  applyNotificationVisibility(hidden, unread = 0) {
    const wasHidden = this.data.notificationsHidden === true;
    if (hidden) {
      this._loadSequence = (this._loadSequence || 0) + 1;
      this.setData({
        notificationsHidden: true,
        list: [],
        unread: 0,
        total: 0,
        loading: false,
        error: '',
      });
      this.updateUnreadBadge(0);
      return;
    }
    this.setData({ notificationsHidden: false });
    this.updateUnreadBadge(unread);
    if (wasHidden) this.load(1);
  },

  updateUnreadBadge(value = this.data.unread) {
    const unread = Math.max(0, Math.floor(Number(value) || 0));
    if (this.data.unread !== unread) this.setData({ unread });
    const bar = this.getTabBar && this.getTabBar();
    if (bar && bar.setUnread) bar.setUnread(unread);
  },

  changePage(e) {
    const page = Number(e.currentTarget.dataset.page);
    if (!Number.isInteger(page) || page < 1 || page > this.data.totalPages || page === this.data.page) return;
    return this.load(page);
  },

  openGoldNote(item) {
    return openGoldEntry({ source: 'goldNotification' });
  },

  openMessage(e) {
    const item = this.data.list.find((entry) => entry.id === e.currentTarget.dataset.id);
    if (!item) return;
    const navigate = () => {
      if (item.targetType === 'note' && item.targetId) {
        wx.navigateTo({ url: `/pages/detail/detail?id=${encodeURIComponent(item.targetId)}` });
      } else if (item.targetType === 'dark_home') {
        wx.navigateTo({ url: '/pages/dark-funds/dark-funds' });
      } else if (item.targetType === 'dark_history') {
        wx.navigateTo({ url: '/pages/dark-funds/dark-funds?tab=history' });
      } else if (item.targetType === 'gold') {
        // 金手指通知必须先进入入口笔记，再由笔记里的“点击领取”执行权益和广告校验。
        this.openGoldNote(item);
      }
    };
    if (!item.unread) return navigate();
    api.readSystemNotification(item.id).then((result) => {
      if (this.data.notificationsHidden) return;
      const unread = Number(result && result.unread) || 0;
      this.setData({
        unread,
        list: this.data.list.map((entry) => entry.id === item.id ? { ...entry, unread: false } : entry),
      });
      this.updateUnreadBadge();
      navigate();
    }).catch(() => {
      if (!this.data.notificationsHidden) navigate();
    });
  },
});
