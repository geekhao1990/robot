const config = require('../../utils/config');
Page({
  data:{ cover:config.baseUrl+'/admin/assets/sentiment-game.jpg' },
  onShow() {
    const bar=this.getTabBar && this.getTabBar();
    if (bar) bar.setData({selected:1});
  }
});
