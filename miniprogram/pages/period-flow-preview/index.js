const exportLongEdge = 2560;

function takeSnapshot(page, selector) {
  return new Promise((resolve, reject) => {
    page.createSelectorQuery().select(selector).node().exec(([result]) => {
      if (!result || !result.node) return reject(new Error('Snapshot node unavailable'));
      result.node.takeSnapshot({
        type: 'file', format: 'png',
        success: file => resolve(file.tempFilePath), fail: reject,
      });
    });
  });
}

Page({
  data: { width: 0, height: 0, nativeSnapshot: false },
  onLoad() {
    this.getOpenerEventChannel().on('chart', ({ fundView, flow, width, height, plotHeight, openMenu }) => {
      this.openMenuOnReady = openMenu;
      this.setData({
        ...flow, fundView, width, height, nativeSnapshot: this.renderer === 'skyline',
        plotStyle: 'height:' + plotHeight + 'px;padding-top:0;',
      }, () => {
        this.chartSet = true;
        this.handleInitialPress();
      });
    });
  },
  onReady() {
    this.pageReady = true;
    this.handleInitialPress();
  },
  handleInitialPress() {
    if (this.pageReady && this.chartSet && this.openMenuOnReady) {
      this.openMenuOnReady = false;
      this.showSaveMenu();
    }
  },
  closePreview() {
    wx.navigateBack();
  },
  showDayFlowInfo() {
    this.closePreview();
  },
  showSaveMenu() {
    wx.showActionSheet({
      itemList: ['保存图片'],
      success: () => this.saveSnapshot(),
    });
  },
  async captureNativeChart() {
    const original = await takeSnapshot(this, '#chartSnapshot');
    const info = await wx.getImageInfo({ src: original });
    const edge = Math.max(info.width, info.height);
    if (edge >= exportLongEdge || !edge) return original;

    // Measure the encoder's actual density on this device before sizing the export surface.
    const scale = exportLongEdge / edge;
    const { width, height } = this.data;
    await new Promise(resolve => this.setData({
      exportFrame: { scale, width: Math.ceil(width * scale), height: Math.ceil(height * scale) },
    }, resolve));
    try {
      return await takeSnapshot(this, '#exportSnapshot');
    } finally {
      this.setData({ exportFrame: null });
    }
  },
  async saveSnapshot() {
    try {
      let path;
      if (this.data.nativeSnapshot) {
        path = await this.captureNativeChart();
      } else {
        const { exportPeriodFlow } = require('../../utils/period-flow-image');
        const file = await exportPeriodFlow(this, this.data, this.data.fundView, exportLongEdge);
        path = file.path;
      }
      await wx.saveImageToPhotosAlbum({ filePath: path });
      wx.showToast({ title: '已保存' });
    } catch (error) {
      wx.showToast({ title: '图片保存失败', icon: 'none' });
    }
  },
});
