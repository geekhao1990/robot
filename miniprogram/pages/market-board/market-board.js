const api = require('../../utils/api');
const store = require('../../utils/store');
const model = require('../../utils/market-board');
Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: { board: '', title: '', tabs: [], tab: 0, rows: [], count: 0, loading: false, error: '', date: '', expanded: '', paused: false, crossStocks: [], collapsed: {}, analysis: null },
  onLoad(options) {
    this._visible = true;
    const board = model.titles[options.board] ? options.board : 'calendar';
    const cached = typeof api.getCachedAppSettings === 'function' ? api.getCachedAppSettings() : {};
    const paused = ['ladder', 'watch', 'risk'].includes(board) || (board === 'calendar' && cached.calendarEnabled !== true);
    this.setData({ board, paused, title: model.titles[board] });
    wx.setNavigationBarTitle({ title: model.titles[board] });
    if (board === 'calendar') {
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: '#1e1f2c' });
      wx.setBackgroundColor({ backgroundColor: '#1e1f2c', backgroundColorTop: '#1e1f2c', backgroundColorBottom: '#1e1f2c' });
      if (typeof api.getAppSettings === 'function') api.getAppSettings().then((settings) => {
        if (this.data.board === 'calendar') this.setData({ paused: settings.calendarEnabled !== true });
      }).catch(() => {});
    }
  },
  onShow() { this._visible = true; if (!this._snapshot && !this.data.loading) this.load(); },
  onUnload() { this._visible = false; this._seq = (this._seq || 0) + 1; clearTimeout(this._pendingTimer); },
  onHide() { this._visible = false; clearTimeout(this._pendingTimer); },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    clearTimeout(this._pendingTimer);
    if (this.data.paused) return;
    if (!store.isLogin()) { this.setData({ error: '请先登录后查看' }); return; }
    const seq = this._seq = (this._seq || 0) + 1;
    this.setData({ loading: true, error: '' });
    try {
      const result = await api.getMarketBoard(this.data.board);
      if (seq !== this._seq) return;
      if (result.pending) {
        this.setData({ error: result.updateError || '正在准备数据，请稍候' });
        if (this._visible && (this._pendingAttempts = (this._pendingAttempts || 0) + 1) <= 12) this._pendingTimer = setTimeout(() => this.load(), 5000);
        return;
      }
      clearTimeout(this._pendingTimer); this._pendingAttempts = 0;
      this._snapshot = result;
      const tabs = model.filters(this.data.board, result);
      this.setData({ tabs, tab: Math.min(this.data.tab, Math.max(0, tabs.length - 1)), date: result.date || '' });
      this.renderRows();
    } catch (e) { if (seq === this._seq) this.setData({ error: e.statusCode === 401 ? '请先登录后查看' : '数据暂不可用，请稍后重试' }); }
    finally { if (seq === this._seq) this.setData({ loading: false }); }
  },
  retry() { if (!store.isLogin()) return wx.navigateTo({ url: '/pages/login/login' }); this.load(); },
  renderRows() { this._rows = model.rows(this.data.board, this._snapshot, this.data.tab); this.setData({ rows: this._rows.slice(0, 30), count: this._rows.length, expanded: '', collapsed: {}, analysis: null, crossStocks: this.data.board === 'calendar' ? model.calendarCross(this._snapshot) : [] }); },
  selectTab(e) { this.setData({ tab: Number(e.currentTarget.dataset.index) }); this.renderRows(); },
  onReachBottom() { if (this._rows) this.setData({ rows: this._rows.slice(0, this.data.rows.length + 30) }); },
  expand(e) { const id = e.currentTarget.dataset.id; this.setData({ expanded: this.data.expanded === id ? '' : id }); },
  expandCalendar(e) { if (this.data.board === 'calendar') { const id = e.currentTarget.dataset.id; this.setData({ collapsed: { ...this.data.collapsed, [id]: !this.data.collapsed[id] } }); } },
  showAnalysis(e) {
    const { id, index } = e.currentTarget.dataset;
    const row = (this._rows || []).find(v => v.id === id);
    const stock = row && row.stocks[Number(index)];
    if (stock && stock.detail) this.setData({ analysis: stock });
  },
  closeAnalysis() { this.setData({ analysis: null }); },
  noop() {},
  copyNotice(e) { wx.setClipboardData({ data: e.currentTarget.dataset.url }); },
});
