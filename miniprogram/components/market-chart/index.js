const { paintChart } = require('./paint');
Component({
  properties: { chart: { type: Object, value: {}, observer() { if (this._ready) this.draw(); } } },
  data: { renderError: '' },
  lifetimes: {
    ready() {
      this._ready = true;
      this.draw();
      if (this.createIntersectionObserver) {
        this._visibility = this.createIntersectionObserver({ thresholds: [0, 0.01] });
        this._visibility.relativeToViewport().observe('.card', entry => {
          if (entry.intersectionRatio > 0) this.draw();
        });
      }
    },
    detached() {
      this._ready = false;
      this._drawVersion = (this._drawVersion || 0) + 1;
      clearTimeout(this._drawTimer);
      if (this._visibility) this._visibility.disconnect();
    },
  },
  pageLifetimes: { resize() { this.draw(); }, show() { if (this._ready) this.draw(); } },
  methods: {
    retryDraw() { this.draw(); },
    renderFailed() { if (this._ready) { this.setData({ renderError: '图表绘制失败，点击重试' }); this.triggerEvent('painted',{key:this.data.chart.key,ok:false}); } },
    draw(attempt = 0) {
      const version = this._drawVersion = (this._drawVersion || 0) + 1;
      clearTimeout(this._drawTimer);
      wx.nextTick(() => {
        if (!this._ready || version !== this._drawVersion) return;
        if (this.data.chart.empty) { this.triggerEvent('painted',{key:this.data.chart.key,ok:true}); return; }
        // Scoped same-layer 2D node; no legacy native overlay or screen coordinates.
        this.createSelectorQuery().select('#plot').fields({ node: true, size: true }).exec(results => {
          if (!this._ready || version !== this._drawVersion) return;
          const result = results && results[0];
          if (!result || !result.node || !result.width || !result.height) {
            if (attempt < 5) this._drawTimer = setTimeout(() => this.draw(attempt + 1), 100);
            else this.renderFailed();
            return;
          }
          try {
            const canvas = result.node;
            const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
            const ratio = Math.max(1, Math.min(4, Number(info.pixelRatio) || 1));
            canvas.width = Math.round(result.width * ratio);
            canvas.height = Math.round(result.height * ratio);
            const ctx = canvas.getContext('2d');
            ctx.scale(ratio, ratio);
            paintChart(ctx, this.data.chart, result.width, result.height);
            this.triggerEvent('painted',{key:this.data.chart.key,ok:true});
            if (this.data.renderError) this.setData({ renderError: '' });
          } catch (_) { this.renderFailed(); }
        });
      });
    },
  },
});
