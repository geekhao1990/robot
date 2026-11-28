const api = require('../utils/api');
const { openGoldEntry } = require('../utils/gold-entry');
const store = require('../utils/store');
const { quickEntries } = require('../utils/function-entries');
const giftCardFocus = require('../utils/gift-card-focus');

function makeList(settings = {}) {
  const middle = settings.reviewModeEnabled === true
    ? { spacer: true }
    : { action: 'quickEntry', text: '功能入口', plus: true };
  return [
    { pagePath: '/pages/index/index', text: '首页' },
    { pagePath: '/pages/tutorials/tutorials', text: '怎么用' },
    middle,
    { pagePath: '/pages/message-center/message-center', text: '通知' },
    { pagePath: '/pages/profile/profile', text: '我' },
  ];
}

Component({
  data: {
    selected: 0,
    list: makeList(),
    unread: 0,
    unreadLabel: '',
    quickVisible: false,
    quickEntries: quickEntries(),
    customerServiceVisible: false,
    giftModalVisible: false,
    giftCode: '',
    giftInputFocused: false,
    redeemingGift: false,
  },

  lifetimes: {
    attached() { this.syncRole(); this.startBadgeRefresh(); },
    detached() {
      if (this._settingsRetryTimer) clearTimeout(this._settingsRetryTimer);
      this.stopBadgeRefresh();
    },
  },

  pageLifetimes: {
    show() { this.syncRole(); this.startBadgeRefresh(); },
    hide() { this.closeQuickEntry(); this.stopBadgeRefresh(); },
  },

  methods: {
    startBadgeRefresh() {
      this.stopBadgeRefresh();
      this.refreshBadge();
      this._badgeTimer = setInterval(() => this.refreshBadge(), 30000);
    },
    stopBadgeRefresh() {
      if (this._badgeTimer) clearInterval(this._badgeTimer);
      this._badgeTimer = null;
      this._badgeSequence = (this._badgeSequence || 0) + 1;
    },
    setUnread(value) {
      this._badgeSequence = (this._badgeSequence || 0) + 1;
      const unread = Math.max(0, Math.floor(Number(value) || 0));
      this.setData({ unread, unreadLabel: unread > 99 ? '99+' : unread ? String(unread) : '' });
    },
    refreshBadge() {
      const settingsSequence = (this._syncSequence || 0) + 1;
      this._syncSequence = settingsSequence;
      this.refreshSettings(settingsSequence, 0);
      if (!store.isLogin()) { this.setUnread(0); return Promise.resolve(); }
      const userId = store.getUser().id;
      if (this._badgeUserId !== userId) { this._badgeUserId = userId; this.setUnread(0); }
      const sequence = (this._badgeSequence || 0) + 1;
      this._badgeSequence = sequence;
      return api.getSystemNotificationSummary().then(result => {
        if (sequence !== this._badgeSequence) return;
        if (!store.isLogin() || store.getUser().id !== userId) { this.setUnread(0); return; }
        this.setUnread(result && result.unread);
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
        const page = pages.length ? pages[pages.length - 1] : null;
        if (page && typeof page.applyNotificationVisibility === 'function') {
          page.applyNotificationVisibility(result && result.hidden === true, result && result.unread);
        }
      }).catch(() => {});
    },
    syncRole() {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const route = pages.length ? '/' + pages[pages.length - 1].route : '';
      this.setData({ selected: this.data.list.findIndex(item => item.pagePath === route) });
      const sequence = (this._syncSequence || 0) + 1;
      this._syncSequence = sequence;
      if (this._settingsRetryTimer) clearTimeout(this._settingsRetryTimer);
      this.applySettings(api.getCachedAppSettings());
      this.refreshSettings(sequence, 0);
    },

    refreshSettings(sequence, attempt) {
      if (typeof api.getAppSettings !== 'function') return;
      api.getAppSettings().then((settings) => {
        if (sequence !== this._syncSequence) return;
        this.applySettings(settings);
        if (settings._remoteFailed && attempt < 2) {
          this._settingsRetryTimer = setTimeout(() => this.refreshSettings(sequence, attempt + 1), 600 * (attempt + 1));
        }
      });
    },

    applySettings(settings) {
      const entries = quickEntries(settings);
      this.setData({
        list: makeList(settings),
        quickEntries: entries,
        ...(entries.length ? {} : { quickVisible: false }),
      });
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const page = pages.length ? pages[pages.length - 1] : null;
      if (page && typeof page.loadGoldEntrySettings === 'function') {
        page.loadGoldEntrySettings();
      }
      const shortcuts = page && typeof page.selectComponent === 'function'
        ? page.selectComponent('#module-shortcuts')
        : null;
      if (shortcuts && typeof shortcuts.update === 'function') {
        shortcuts._settings = settings;
        shortcuts.update();
      }
    },

    openQuickEntry() {
      this.setData({ quickVisible: true });
    },
    toggleQuickEntry() { this.setData({ quickVisible: !this.data.quickVisible }); },
    closeQuickEntry() { this.setData({ quickVisible: false }); },
    noop() {},
    chooseQuickEntry(event) {
      const id = event.currentTarget.dataset.id;
      if (!this.data.quickEntries.some(item => item.id === id)) return;
      this.closeQuickEntry();
      if (id === 'gold') return openGoldEntry({ source: 'quickTab' });
      if (id === 'dark') return wx.navigateTo({ url: '/pages/dark-funds/dark-funds', fail: () => wx.showToast({ title: '页面打开失败，请重试', icon: 'none' }) });
      if (id === 'gift') return this.openGiftModal();
      if (id === 'service') return this.openCustomerService();
      if (id !== 'video') return;
      // switchTab cannot carry a query string; consume this one-shot intent in the feed.
      const app = getApp();
      app.globalData.pendingFeedTab = 'live';
      wx.switchTab({ url: '/pages/index/index', success: () => {
        const pages = getCurrentPages();
        const page = pages[pages.length - 1];
        if (page && typeof page.consumeFeedIntent === 'function') page.consumeFeedIntent();
      }, fail: () => { delete app.globalData.pendingFeedTab; wx.showToast({ title: '页面打开失败，请重试', icon: 'none' }); } });
    },

    openGiftModal() {
      this.setData({ giftModalVisible: true, customerServiceVisible: false, giftInputFocused: false }, () => {
        if (giftCardFocus.schedule) giftCardFocus.schedule(this);
      });
    },
    closeGiftModal() {
      if (this.data.redeemingGift) return;
      if (giftCardFocus.stop) giftCardFocus.stop(this);
      this.setData({ giftModalVisible: false });
    },
    openCustomerService() {
      if (giftCardFocus.stop) giftCardFocus.stop(this);
      this.setData({ customerServiceVisible: true, giftModalVisible: false });
    },
    closeCustomerService() {
      this.setData({ customerServiceVisible: false });
    },
    onGiftCodeInput(event) {
      this.setData({ giftCode: event.detail.value });
    },
    onGiftInputFocus() {
      if (giftCardFocus.confirm) giftCardFocus.confirm(this);
    },
    onGiftInputBlur() {
      this._giftInputFocusConfirmed = false;
    },
    redeemGift() {
      if (this.data.redeemingGift) return;
      if (!store.isLogin()) {
        this.closeGiftModal();
        return wx.navigateTo({ url: '/pages/login/login' });
      }
      const code = String(this.data.giftCode || '').trim();
      if (!code) return wx.showToast({ title: '请输入礼品卡卡密', icon: 'none' });
      this.setData({ redeemingGift: true });
      api.redeemGiftCard(code).then((result) => {
        store.setUser(result.user);
        const detail = result.days ? `${result.days}天` : `${result.quota || 0}次`;
        if (giftCardFocus.stop) giftCardFocus.stop(this);
        this.setData({ giftCode: '', giftModalVisible: false });
        wx.showModal({
          title: result.alreadyRedeemed ? '该卡已兑换' : '兑换成功',
          content: result.alreadyRedeemed ? '权益已在当前账号生效。' : `${result.label || '礼品卡'}已生效（${detail}）。`,
          showCancel: false,
        });
      }).catch((error) => {
        const message = (error && (error.errMsg || error.message || (error.data && error.data.error))) || '请稍后重试';
        wx.showModal({ title: '兑换失败', content: message, showCancel: false });
      }).finally(() => {
        this.setData({ redeemingGift: false });
      });
    },

    switchTab(e) {
      const index = e.currentTarget.dataset.index;
      const item = this.data.list[index];
      if (!item || item.spacer) return;
      if (item.action === 'quickEntry') return this.toggleQuickEntry();
      if (this.data.quickVisible) return this.closeQuickEntry();
      if (item.action === 'pending') return wx.showToast({ title: '入口待配置', icon: 'none' });
      const url = item.pagePath;
      this.setData({ selected: index });
      if (url === '/pages/index/index') getApp().globalData.pendingFeedTab = 'discover';
      wx.switchTab({ url, success: () => {
        const pages = getCurrentPages();
        const page = pages[pages.length - 1];
        if (url === '/pages/index/index' && page && page.consumeFeedIntent) page.consumeFeedIntent();
      } });
    },
  },
});
