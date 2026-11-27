Component({
  properties: {
    top: { type: Number, value: 0 },
    tabbar: { type: Boolean, value: true },
    background: { type: String, value: '#f5f5f5' },
  },
  data: { refreshing: false, refreshReady: false },
  lifetimes: { attached() { this._gone = false; }, detached() { this._gone = true; } },
  pageLifetimes: { hide() { this.finish(); } },
  methods: {
    pulling(e) {
      if (this.data.refreshing) return;
      const refreshReady = Number(e.detail && e.detail.dy) >= 64;
      if (refreshReady !== this.data.refreshReady) this.setData({ refreshReady });
    },
    refresh() {
      if (this.data.refreshing) return;
      this.setData({ refreshing: true, refreshReady: false });
      this.triggerEvent('refresh');
    },
    restore() { if (this.data.refreshReady) this.setData({ refreshReady: false }); },
    bottom() { this.triggerEvent('bottom'); },
    finish() { if (!this._gone) this.setData({ refreshing: false, refreshReady: false }); },
  },
});
