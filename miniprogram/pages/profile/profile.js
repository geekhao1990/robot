const api = require('../../utils/api');
const store = require('../../utils/store');
const config = require('../../utils/config');
const { refreshTabBar } = require('../../utils/util');
const { openGoldEntry } = require('../../utils/gold-entry');
const { profileEntries } = require('../../utils/function-entries');
const giftCardFocus = require('../../utils/gift-card-focus');

Page({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    user: null,
    loggedIn: false,
    tabs: ['收藏', '赞过'],
    functionEntries: profileEntries(),
    tabIndex: 0,
    currentNotes: [], left: [], right: [],
    emptyText: '还没有收藏的笔记',
    editingProfile: false,
    avatarPreviewVisible: false,
    savingProfile: false,
    draftPassword: '',
    giftCode: '',
    giftInputFocused: false,
    redeemingGift: false,
    giftModalVisible: false,
    customerServiceVisible: false,
    entitlements: [],
    refreshing: false,
    refreshReady: false,
    profileScrollTop: 0,
    messageUnread: 0,
    goldEntryNoteId: '',
    reviewModeEnabled: false,
    isAgent: false,
    profileBottomAdUnitId: /^adunit-/i.test(String(config.profileBottomAdUnitId || '')) ? String(config.profileBottomAdUnitId) : '',
    profileBottomAdLoadFailed: false,
  },
  onLoad() {
    const app = getApp();
    this.setData({ statusBarHeight: app.globalData.statusBarHeight, navBarHeight: app.globalData.navBarHeight });
    api.getAppSettings().then((settings) => {
      const id = String((settings && settings.profileAdUnitId) || config.profileAdUnitId || '');
      const bottomId = String((settings && settings.profileBottomAdUnitId) || config.profileBottomAdUnitId || '');
      this.setData({
        reviewModeEnabled: settings && settings.reviewModeEnabled === true,
        functionEntries: profileEntries(settings),
        goldEntryNoteId: String((settings && settings.featuredNoteId) || '').trim(),
        profileBottomAdUnitId: /^adunit-/i.test(bottomId) ? bottomId : '',
        profileBottomAdLoadFailed: false,
      });
      if (/^adunit-/i.test(id)) this.createProfileInterstitialAd(id);
    });
  },
  onShow() {
    refreshTabBar(this, 4);
    this.loadGoldEntrySettings();
    if (this._returningFromDetail) {
      this._returningFromDetail = false;
      this.showProfileInterstitialAd();
      return;
    }
    this.refreshProfile().finally(() => this.consumePendingProfileAction());
    this.showProfileInterstitialAd();
  },
  consumePendingProfileAction() {
    const app = getApp();
    const action = app.globalData.pendingProfileAction;
    if (!action) return;
    delete app.globalData.pendingProfileAction;
    if (action === 'gift') this.openGiftModal();
    if (action === 'service') this.openCustomerService();
  },
  loadGoldEntrySettings() {
    return api.getAppSettings().then((settings) => {
      this.setData({
        reviewModeEnabled: settings && settings.reviewModeEnabled === true,
        functionEntries: profileEntries(settings),
        goldEntryNoteId: String((settings && settings.featuredNoteId) || '').trim(),
      });
    }).catch(() => {});
  },
  createProfileInterstitialAd(adUnitId) {
    if (this._profileInterstitialAd || !wx.createInterstitialAd) return;
    this._profileInterstitialAd = wx.createInterstitialAd({ adUnitId });
    this._profileInterstitialAd.onError((error) => {
      this._profileInterstitialShowing = false;
      console.error('[ProfileInterstitialAd]', error);
    });
    this._profileInterstitialAd.onClose(() => {
      this._profileInterstitialShowing = false;
    });
    this.showProfileInterstitialAd();
  },
  showProfileInterstitialAd() {
    if (!store.isLogin() || !this._profileInterstitialAd || this._profileInterstitialShowing) return;
    this._profileInterstitialShowing = true;
    const show = () => this._profileInterstitialAd.show();
    show().catch((firstError) => {
      if (!this._profileInterstitialAd || typeof this._profileInterstitialAd.load !== 'function') throw firstError;
      return this._profileInterstitialAd.load().then(show);
    }).catch((error) => {
      this._profileInterstitialShowing = false;
      console.error('[ProfileInterstitialAd:show]', error);
    });
  },
  onUnload() {
    if (this._profileInterstitialAd && this._profileInterstitialAd.destroy) this._profileInterstitialAd.destroy();
    this._profileInterstitialAd = null;
  },
  onProfileBottomAdError() {
    this.setData({ profileBottomAdLoadFailed: true });
  },
  refreshProfile() {
    const proceed = () => {
      const user = store.getUser();
      const entitlements = this.entitlementRows(user);
      this.setData({
        user,
        entitlements,
        loggedIn: !!user,
        isAgent: !!user && user.isAgent === true,
      });
      if (user) {
        return Promise.all([
          this.loadTab(this.data.tabIndex),
          api.getSystemNotificationSummary()
            .then((result) => this.setData({ messageUnread: Math.min(99, Number(result && result.unread) || 0) }))
            .catch(() => this.setData({ messageUnread: 0 })),
        ]);
      } else {
        this._loadRequestId = (this._loadRequestId || 0) + 1;
        this.setData({ currentNotes: [], left: [], right: [], emptyText: '登录后查看', messageUnread: 0 });
        return Promise.resolve();
      }
    };
    const request = store.isLogin() && (config.useRemote || config.previewAuthRemote || config.wechatAuthRemote)
      ? store.syncMe().then(proceed)
      : proceed();
    return Promise.resolve(request).finally(() => this.finishRefresh());
  },
  onTab(e) {
    const index = Number(e.currentTarget.dataset.index);
    this._currentScrollTop = 0;
    this.setData({ tabIndex: index, profileScrollTop: 0 });
    this.loadTab(index);
  },
  entitlementRows(user) {
    if (!user) return [];
    const now = Date.now();
    const serviceActive = user.serviceActive || Number(user.serviceExpire) > now;
    if (serviceActive) return [{ type: 'service', name: user.servicePlan === 'service_year' ? '服务包年卡' : '服务包' }];
    return [];
  },
  openGiftModal() {
    this.setData({
      giftModalVisible: true,
      customerServiceVisible: false,
      giftCode: '',
      giftInputFocused: false,
    }, () => giftCardFocus.focusInput(this));
  },
  closeGiftModal() {
    if (this.data.redeemingGift) return;
    giftCardFocus.clearTimers(this);
    this.setData({ giftModalVisible: false, giftInputFocused: false });
  },
  noop() {},
  showEntryPending() { wx.showToast({ title: '入口待配置', icon: 'none' }); },
  onFunctionEntry(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.data.functionEntries.some(item => item.id === id)) return;
    if (id === 'dark') return this.goDarkFunds();
    if (id === 'hot') return wx.navigateTo({ url: '/pages/tonghua-hot/tonghua-hot' });
    if (id === 'rank') return wx.navigateTo({ url: '/pages/dark-funds/dark-funds?tab=ranking' });
    if (id === 'calendar') return wx.navigateTo({ url: '/pages/market-board/market-board?board=calendar' });
    if (id === 'gold') return this.goGoldNote();
    if (id === 'video') return this.goLiveCourses();
    if (id === 'service') return this.openCustomerService();
    if (id === 'gift') return this.openGiftModal();
    if (id === 'orders') return this.goOrderCenter();
    this.showEntryPending();
  },
  goAgentInternalPurchase() {
    if (!store.isLogin()) return this.goLogin();
    if (!this.data.isAgent) return;
    wx.navigateTo({
      url: '/pages/agent-internal-purchase/agent-internal-purchase',
      fail: () => wx.showToast({ title: '页面打开失败，请重试', icon: 'none' }),
    });
  },
  goLiveCourses() {
    const app = getApp();
    app.globalData.pendingFeedTab = 'live';
    wx.switchTab({
      url: '/pages/index/index',
      success: () => {
        const pages = getCurrentPages();
        const page = pages[pages.length - 1];
        if (page && typeof page.consumeFeedIntent === 'function') page.consumeFeedIntent();
      },
      fail: () => {
        delete app.globalData.pendingFeedTab;
        wx.showToast({ title: '页面打开失败，请重试', icon: 'none' });
      },
    });
  },
  openCustomerService() { this.setData({ customerServiceVisible: true }); },
  closeCustomerService() { this.setData({ customerServiceVisible: false }); },
  onGiftCodeInput(e) { this.setData({ giftCode: e.detail.value }); },
  onGiftInputFocus() { giftCardFocus.clearTimers(this); },
  redeemGift() {
    if (this.data.redeemingGift) return;
    if (!store.isLogin()) return this.goLogin();
    const code = this.data.giftCode.trim();
    if (!code) return wx.showToast({ title: '请输入礼品卡卡密', icon: 'none' });
    this.setData({ redeemingGift: true });
    api.redeemGiftCard(code).then((result) => {
      store.setUser(result.user);
      const entitlements = this.entitlementRows(result.user);
      this.setData({ user: result.user, giftCode: '', giftModalVisible: false, entitlements });
      const detail = result.days ? `${result.days}天` : `${result.quota || 0}次`;
      wx.showModal({ title: result.alreadyRedeemed ? '该卡已兑换' : '兑换成功', content: result.alreadyRedeemed ? '权益已在当前账号生效。' : `${result.label || '礼品卡'}已生效（${detail}）。`, showCancel: false });
    }).catch((error) => wx.showModal({ title: '兑换失败', content: this.errorText(error), showCancel: false }))
      .finally(() => this.setData({ redeemingGift: false }));
  },
  loadTab(index) {
    const user = store.getUser();
    const requestId = (this._loadRequestId || 0) + 1;
    this._loadRequestId = requestId;
    const promise = !user ? Promise.resolve([]) : (index === 0 ? api.getMyCollects() : api.getMyLikes());
    const emptyText = !user ? '登录后查看' : (index === 0 ? '还没有收藏的笔记' : '还没有赞过的笔记');
    return promise.then((notes) => {
      if (requestId !== this._loadRequestId || !store.isLogin()) return;
      const left = [], right = []; let lh = 0, rh = 0;
      notes.forEach((n) => { const h = n.coverRatio || 1.3; if (lh <= rh) { left.push(n); lh += h; } else { right.push(n); rh += h; } });
      this.setData({ currentNotes: notes, left, right, emptyText });
    }).catch(() => {
      if (requestId === this._loadRequestId) {
        this.setData({ currentNotes: [], left: [], right: [], emptyText: '暂无权限查看' });
      }
    });
  },
  finishRefresh() {
    if (this.data.refreshing || this.data.refreshReady) this.setData({ refreshing: false, refreshReady: false });
  },
  onRefresherPulling(e) {
    if (this.data.refreshing) return;
    const refreshReady = Number(e.detail && e.detail.dy) >= 64;
    if (refreshReady !== this.data.refreshReady) this.setData({ refreshReady });
  },
  onRefresherRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true, refreshReady: false });
    this.refreshProfile();
  },
  onRefresherRestore() {
    if (this.data.refreshReady) this.setData({ refreshReady: false });
  },
  onRefresherAbort() {
    if (this.data.refreshReady) this.setData({ refreshReady: false });
  },
  openProfileEditor() {
    const user = store.getUser();
    if (!user) return this.goLogin();
    this.setData({
      editingProfile: true,
      draftPassword: '',
    });
  },
  openAvatarPreview() {
    if (this.data.user?.avatar) this.setData({ avatarPreviewVisible: true });
  },
  closeAvatarPreview() {
    this.setData({ avatarPreviewVisible: false });
  },
  closeProfileEditor() {
    if (!this.data.savingProfile) this.setData({ editingProfile: false });
  },
  onPasswordInput(e) {
    this.setData({ draftPassword: e.detail.value });
  },
  copyUserId() {
    const user = this.data.user;
    if (!user || !user.id) return;
    wx.setClipboardData({
      data: String(user.id),
      success: () => wx.showToast({ title: 'ID已复制', icon: 'success' }),
    });
  },
  saveProfile() {
    if (this.data.savingProfile) return;
    const password = String(this.data.draftPassword || '');
    if (password) {
      if (password.length < 6) return wx.showToast({ title: '密码至少6位', icon: 'none' });
      if (password.length > 64) return wx.showToast({ title: '密码最多64位', icon: 'none' });
    }
    this.setData({ savingProfile: true });
    wx.showLoading({ title: '保存中' });
    store.updateProfile({ password, confirmPassword: password })
      .then((user) => {
        this.setData({ user, editingProfile: false });
        wx.hideLoading();
        wx.showToast({ title: '资料已更新', icon: 'success' });
      })
      .catch((err) => {
        wx.hideLoading();
        wx.showModal({ title: '保存失败', content: this.errorText(err), showCancel: false });
      })
      .finally(() => {
        this.setData({ savingProfile: false });
      });
  },
  errorText(err) {
    return (err && (err.errMsg || (err.data && err.data.error) || err.message)) || '请稍后重试';
  },
  goLogin() { wx.navigateTo({ url: '/pages/login/login' }); },
  goDarkFunds() {
    if (!store.isLogin()) return this.goLogin();
    wx.navigateTo({ url: '/pages/dark-funds/dark-funds' });
  },
  goGoldNote() {
    if (!store.isLogin()) return this.goLogin();
    return openGoldEntry({
      source: 'goldProfile',
      beforeNavigate: (noteId) => this.setData({ goldEntryNoteId: noteId }),
    });
  },
  goMessageCenter() {
    if (!store.isLogin()) return this.goLogin();
    wx.switchTab({ url: '/pages/message-center/message-center' });
  },
  goOrderCenter() {
    if (!store.isLogin()) return this.goLogin();
    wx.navigateTo({ url: '/pages/order-center/order-center' });
  },
  onLogout() {
    wx.showModal({
      title: '提示',
      content: '确定要退出登录吗？',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ editingProfile: false });
        store.logout();
        this.onShow();
      },
    });
  },
  onProfileScroll(e) {
    this._currentScrollTop = Number(e.detail && e.detail.scrollTop) || 0;
  },
  goDetail(e) {
    const id = e.detail && e.detail.id;
    if (!id) return;
    this._returningFromDetail = true;
    const profileScrollTop = Number(this._currentScrollTop) || 0;
    this.setData({ profileScrollTop }, () => {
      wx.navigateTo({
        url: `/pages/detail/detail?id=${encodeURIComponent(id)}`,
        fail: () => { this._returningFromDetail = false; },
      });
    });
  },
});
