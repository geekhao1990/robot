const store = require('../../utils/store');
const config = require('../../utils/config');

function safeRedirect(value) {
  const raw = String(value || '').trim();
  let decoded = raw;
  if (raw && !raw.startsWith('/pages/')) {
    try { decoded = decodeURIComponent(raw); } catch (error) {}
  }
  return /^\/pages\/[a-z0-9_-]+\/[a-z0-9_-]+(?:\?[^#]*)?$/i.test(decoded) ? decoded : '';
}

Page({
  data: {
    loggingIn: false,
    agreementAccepted: false,
    loginText: config.wechatAuthRemote ? '微信快捷登录' : '注册并进入预览',
    loginTip: config.wechatAuthRemote ? '使用微信账号快捷登录' : '连接本地后台并创建预览账号',
  },

  onLoad(options) {
    this._redirectUrl = safeRedirect(options && options.redirect);
    store.captureInvite(options);
  },

  onAgreementChange(event) {
    const values = (event && event.detail && event.detail.value) || [];
    this.setData({ agreementAccepted: values.includes('agree') });
  },

  openUserAgreement() {
    wx.navigateTo({ url: '/pages/legal/legal?type=terms' });
  },

  openPrivacyPolicy() {
    const fallback = () => wx.navigateTo({ url: '/pages/legal/legal?type=privacy' });
    if (typeof wx.openPrivacyContract !== 'function') return fallback();
    wx.openPrivacyContract({
      fail: fallback,
    });
  },

  onWechatLogin() {
    if (this.data.loggingIn) return;
    if (!this.data.agreementAccepted) {
      if (this._agreementPromptPending) return;
      this._agreementPromptPending = true;
      wx.showModal({
        title: '用户协议与隐私政策',
        content: '您是否已阅读并同意《用户服务协议》和《隐私政策》？可取消后点击页面中的协议链接阅读。',
        confirmText: '同意',
        cancelText: '暂不同意',
        success: ({ confirm }) => {
          if (confirm) this.setData({ agreementAccepted: true }, () => this.onWechatLogin());
        },
        fail: (error) => {
          this._agreementPromptPending = false;
          console.error('[LoginAgreementModal]', error);
          wx.showToast({ title: '协议弹窗打开失败，请重试', icon: 'none' });
        },
        complete: () => { this._agreementPromptPending = false; },
      });
      return;
    }
    this.setData({ loggingIn: true, loginText: '登录中…' });
    wx.showLoading({ title: config.wechatAuthRemote ? '微信登录中' : '连接后台中' });
    if (!config.wechatAuthRemote) {
      return this.doLogin({
        preview: true,
        name: '微信用户',
        avatar: '/images/login-day-01.jpg',
      });
    }
    wx.login({
      timeout: 10000,
      success: ({ code }) => {
        if (!code) return this.loginFailed('未获取到微信登录凭证');
        this.doLogin({ code });
      },
      fail: (err) => this.loginFailed(err.errMsg || '无法调起微信登录'),
    });
  },

  doLogin(payload) {
    store.login(payload).then(() => {
      wx.hideLoading();
      this.setData({ loggingIn: false, loginText: '已登录' });
      wx.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => this.enterApp(), 250);
    }).catch((err) => {
      const detail = (err && (err.errMsg || (err.data && err.data.error))) || '未知错误';
      this.loginFailed(detail);
    });
  },

  enterApp() {
    if (this._redirectUrl) {
      const redirectUrl = this._redirectUrl;
      this._redirectUrl = '';
      return wx.redirectTo({
        url: redirectUrl,
        fail: () => this.enterApp(),
      });
    }
    const pages = getCurrentPages();
    if (pages.length > 1) wx.navigateBack();
    else wx.switchTab({ url: '/pages/profile/profile' });
  },

  loginFailed(detail) {
    wx.hideLoading();
    this.setData({
      loggingIn: false,
      loginText: config.wechatAuthRemote ? '微信快捷登录' : '注册并进入预览',
    });
    wx.showModal({ title: '微信登录失败', content: detail, showCancel: false });
  },
});
