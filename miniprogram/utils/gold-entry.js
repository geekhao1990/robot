const api = require('./api');

function openGoldEntry(options = {}) {
  const source = String(options.source || 'goldEntry');
  return api.getAppSettings()
    .then((settings) => {
      if (settings && settings.reviewModeEnabled === true) {
        wx.showToast({ title: '功能暂未开放', icon: 'none' });
        return false;
      }
      if (settings && settings.goldFingerEntryEnabled === false) {
        wx.showToast({ title: '金手指入口暂未开放', icon: 'none' });
        return false;
      }
      if (typeof options.beforeNavigate === 'function') options.beforeNavigate('');
      return new Promise((resolve) => {
        const method = typeof getCurrentPages === 'function' && getCurrentPages().length >= 8 ? 'redirectTo' : 'navigateTo';
        wx[method]({
          url: `/pages/gold-finger/gold-finger?from=${encodeURIComponent(source)}`,
          success: () => resolve(true),
          fail: (error) => {
            if (typeof options.onNavigateFail === 'function') options.onNavigateFail(error);
            wx.showToast({ title: '页面打开失败，请重试', icon: 'none' });
            resolve(false);
          },
        });
      });
    })
    .catch(() => {
      wx.showToast({ title: '金手指暂时无法打开', icon: 'none' });
      return false;
    });
}

module.exports = { openGoldEntry };
