const api = require('../../utils/api');
const { openGoldEntry } = require('../../utils/gold-entry');
const store = require('../../utils/store');
const { refreshTabBar } = require('../../utils/util');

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

const MESSAGE_ICONS = {
  followed_note: '/images/market-orders.svg',
  dark_recharge: '/images/market-dark.svg',
  dark_ready: '/images/market-dark.svg',
  gold_changed: '/images/market-gold.svg',
};

Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: {
    loading: true,
    list: [],
    unread: 0,
    page: 1,
    totalPages: 1,
    total: 0,
    error: '',
  },

  onShow() {
    refreshTabBar(this, 3);
    if (!store.isLogin()) return wx.redirectTo({ url: '/pages/login/login' });
    this.load();
  },

  load(page = 1) {
    if (this._loadingPromise) return this._loadingPromise;
    this.setData({ loading: true, error: '' });
    this._loadingPromise = api.getSystemNotifications(page)
      .then((result) => {
        const list = ((result && result.list) || []).map((item) => ({
          ...item,
          unread: !Number(item.readAt),
          icon: MESSAGE_ICONS[item.type] || '/images/notification.svg',
          title: item.type === 'gold_changed' ? '金手指阴阳谱' : item.title,
          content: item.type === 'gold_changed' ? '金手指数据已发生变化，请及时查看' : item.content,
          timeText: formatTime(item.createdAt),
        }));
        this._loadedOnce = true;
        this.setData({
          list,
          unread: Number(result && result.unread) || 0,
          page: Number(result && result.page) || 1,
          totalPages: Number(result && result.totalPages) || 1,
          total: Number(result && result.total) || 0,
        });
        this.updateUnreadBadge();
      })
      .catch(() => this.setData({ error: '通知暂时未能加载，请重试' }))
      .finally(() => { this._loadingPromise = null; this.setData({ loading: false }); });
    return this._loadingPromise;
  },

  onPullDownRefresh() { return this.load(this.data.page).finally(() => wx.stopPullDownRefresh()); },
  retry() { return this.load(this.data.page); },

  changePage(e) {
    const page = Number(e.currentTarget.dataset.page);
    if (!Number.isInteger(page) || page < 1 || page > this.data.totalPages || page === this.data.page) return;
    this.load(page);
  },
  updateUnreadBadge() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && tabBar.setUnread) tabBar.setUnread(this.data.unread);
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
      this.setData({
        unread: Number(result && result.unread) || 0,
        list: this.data.list.map((entry) => entry.id === item.id ? { ...entry, unread: false } : entry),
      });
      this.updateUnreadBadge();
      navigate();
    }).catch(navigate);
  },
});
