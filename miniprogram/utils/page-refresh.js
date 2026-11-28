// All refreshable module pages share the home-page indicator and await their actual work.
function refreshPage(page) {
  if (page._pageRefresh) return page._pageRefresh;
  const indicator = page.selectComponent('#page-refresher');
  page._pageRefresh = Promise.resolve().then(() => page.onPullDownRefresh())
    .catch(() => wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' }))
    .finally(() => { page._pageRefresh = null; if (indicator) indicator.finish(); });
  return page._pageRefresh;
}
module.exports = { refreshPage };
