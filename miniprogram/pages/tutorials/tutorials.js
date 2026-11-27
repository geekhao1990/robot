const api = require('../../utils/api');
const config = require('../../utils/config');
Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: { videos: [], current: null, loading: false, error: '' },
  onShow() { const bar = this.getTabBar && this.getTabBar(); if (bar) bar.setData({ selected: 1 }); this.load(); },
  async load() {
    const seq = this._seq = (this._seq || 0) + 1;
    this.setData({ loading: true, error: '' });
    try {
      const result = await api.getTutorials();
      if (seq !== this._seq) return;
      const videos = (result.list || []).map(v => ({ ...v, cover: v.cover?.startsWith('/uploads/') ? config.baseUrl + v.cover : v.cover }));
      const current = this.data.current && videos.find(v => v.id === this.data.current.id && v.url === this.data.current.url);
      this.setData({ videos, current: current || null });
    } catch (e) { if (seq === this._seq) this.setData({ error: '教程暂时加载失败，点击重试' }); }
    finally { if (seq === this._seq) this.setData({ loading: false }); }
  },
  onUnload() { this._seq = (this._seq || 0) + 1; },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  onVideoError() { wx.showToast({ title: '视频暂时无法播放，请稍后重试', icon: 'none' }); },
  onHide() { if (this.data.current) wx.createVideoContext('tutorial-player', this).pause(); },
  play(e) {
    const item = this.data.videos.find(v => v.id === e.currentTarget.dataset.id);
    if (item && item.url) this.setData({ current: item });
  },
});
