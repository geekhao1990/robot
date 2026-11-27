const api = require('../../utils/api');
const store = require('../../utils/store');
function quote(value) {
  const n = value == null || value === '' ? NaN : Number(value);
  return { change: Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(2)}%` : '--', color: n > 0 ? 'up' : n < 0 ? 'down' : '' };
}
function stocks(items, block = false) {
  return (items || []).map(s => ({
    code: block ? s.code : s.stockCode, name: block ? s.name : s.stockName,
    ...quote(block ? s.change_rate : s.risePercent),
    reason: block ? s.reason_type : s.reason, high: block ? s.high : '',
  }));
}
Page({
  onUnifiedRefresh() { return require('../../utils/page-refresh').refreshPage(this); },
  data: { enabled: false, tabs: ['热点题材', '热点概念', '最强风口'], tab: 0, events: [], blocks: [], loading: false, error: '', date: '', selected: '', detailLoading: false, detailError: '', summary: '', chips: [], chip: 'all', stocks: [] },
  onLoad() {
    this._visible = true;
    if (!store.isLogin()) { wx.navigateTo({ url: '/pages/login/login' }); return; }
    const cached = api.getCachedAppSettings();
    if (cached.tonghuaHotEnabled === true) {
      this.setData({ enabled: true });
      this.load();
    }
    api.getAppSettings().then((settings) => {
      const enabled = settings.tonghuaHotEnabled === true;
      this.setData({ enabled, error: enabled ? '' : '该功能已关闭' });
      if (enabled && !this.data.date && !this.data.loading) this.load();
    }).catch(() => this.setData({ enabled: false, error: '该功能已关闭' }));
  },
  onShow() { this._visible = true; if (this.data.enabled && store.isLogin() && !this.data.date && !this.data.loading) this.load(); },
  onUnload() { this._visible = false; this._request = (this._request || 0) + 1; this._detail = (this._detail || 0) + 1; clearTimeout(this._pendingTimer); },
  onHide() { this._visible = false; clearTimeout(this._pendingTimer); },
  pending(result) {
    clearTimeout(this._pendingTimer);
    if (!result.pending) { this._pendingAttempts = 0; return false; }
    this.setData({ error: result.updateError || '正在准备数据，请稍候' });
    if (this._visible && (this._pendingAttempts = (this._pendingAttempts || 0) + 1) <= 12) this._pendingTimer = setTimeout(() => this.load(), 5000);
    return true;
  },
  onPullDownRefresh() { return Promise.resolve(this.data.enabled ? this.load() : null).finally(() => wx.stopPullDownRefresh()); },
  async load() {
    clearTimeout(this._pendingTimer);
    const seq = this._request = (this._request || 0) + 1;
    this._detail = (this._detail || 0) + 1;
    this.setData({ loading: true, error: '', selected: '', detailError: '', detailLoading: false, stocks: [], chips: [], summary: '' });
    try {
      if (this.data.tab === 2) {
        const result = await api.getTonghuaHotBlocks();
        if (seq !== this._request) return;
        if (this.pending(result)) return;
        this.setData({ date: result.date, blocks: result.blocks.map(b => ({ ...b, ...quote(b.change) })) });
      } else {
        const result = await api.getTonghuaHot();
        if (seq !== this._request) return;
        if (this.pending(result)) return;
        this.setData({ date: result.date, events: result.events.map(e => ({ ...e, lead: stocks(e.topStocks)[0] || null, concepts: (e.themes || []).map(t => t.showName).join(' · ') })) });
      }
    } catch (e) {
      if (seq === this._request) this.setData({ error: e.statusCode === 401 ? '请先登录后查看' : '加载失败，请点击重试' });
    } finally { if (seq === this._request) this.setData({ loading: false }); }
  },
  switchTab(e) { const tab = Number(e.currentTarget.dataset.index); if (tab === this.data.tab) return; this.setData({ tab }); this.load(); },
  select(e) {
    const id = String(e.currentTarget.dataset.id);
    if (this.data.selected === id && !this.data.detailError) { this._detail = (this._detail || 0) + 1; this.setData({ selected: '' }); return; }
    this.showDetail(id);
  },
  async showDetail(id) {
    const seq = this._detail = (this._detail || 0) + 1;
    this.setData({ selected: id, detailLoading: true, detailError: '', summary: '', chips: [], stocks: [], chip: 'all' });
    if (this.data.tab === 2) {
      const block = this.data.blocks.find(b => String(b.code) === id);
      this.setData({ detailLoading: false, stocks: stocks((block && block.stock_list || []).filter(s => s.is_st !== 1 && s.is_new !== 1), true) });
      return;
    }
    try {
      const result = await api.getTonghuaHotDetail(id);
      if (seq !== this._detail) return;
      const groups = [];
      function collect(themes) { (themes || []).forEach(t => { groups.push({ id: String(groups.length), name: t.showName, stocks: stocks(t.topStocks), ...quote(t.risePercent), limit: t.limitUpCount }); collect(t.children); }); }
      collect(result.themes);
      const all = new Map(); groups.forEach(g => g.stocks.forEach(s => all.set(s.code, s)));
      this._groups = [{ id: 'all', name: '全部', stocks: Array.from(all.values()) }, ...groups];
      this.setData({ summary: result.summary, chips: this._groups, stocks: this._groups[0].stocks });
    } catch (_) { if (seq === this._detail) this.setData({ detailError: '详情加载失败，点此重试' }); }
    finally { if (seq === this._detail) this.setData({ detailLoading: false }); }
  },
  retryDetail() { this.showDetail(this.data.selected); },
  chooseChip(e) { const group = (this._groups || []).find(g => g.id === e.currentTarget.dataset.id); if (group) this.setData({ chip: group.id, stocks: group.stocks }); },
});
