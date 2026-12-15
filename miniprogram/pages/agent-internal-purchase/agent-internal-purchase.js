const api = require('../../utils/api');
const store = require('../../utils/store');

function formatTime(timestamp) {
  const date = new Date(Number(timestamp) || 0);
  if (!timestamp || !Number.isFinite(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function errorText(error) {
  return (error && (error.errMsg || error.message || (error.data && error.data.error))) || '请稍后重试';
}

function redirectHome() {
  wx.reLaunch({ url: '/pages/index/index' });
}

Page({
  data: {
    loading: true,
    verified: false,
    product: null,
    orders: [],
    ordersLoading: false,
    purchasing: false,
    refreshingOrderId: '',
    loadError: '',
  },

  onLoad() {
    this.verifyAccess();
  },

  onShow() {
    if (this._shownOnce) this.verifyAccess(false);
    this._shownOnce = true;
  },

  verifyAccess(showLoading = true) {
    if (!store.isLogin()) {
      redirectHome();
      return Promise.resolve();
    }
    if (showLoading) this.setData({ loading: true, loadError: '' });
    return api.getAgentInternalPurchaseCatalog()
      .then((result) => {
        const products = Array.isArray(result && result.products) ? result.products : [];
        this.setData({
          verified: true,
          loading: false,
          loadError: '',
          product: products.length ? products[0] : null,
        });
        return this.loadOrders();
      })
      .catch((error) => {
        const status = Number(error && error.statusCode);
        if (status === 401 || status === 403) {
          redirectHome();
          return;
        }
        this.setData({ loading: false, loadError: errorText(error) });
      });
  },

  loadOrders() {
    if (this.data.ordersLoading) return Promise.resolve();
    this.setData({ ordersLoading: true });
    return api.getAgentInternalPurchaseOrders(1, 50)
      .then((result) => {
        const orders = (result && result.list || []).map((order) => ({
          ...order,
          amountText: (Number(order.amount || 0) / 100).toFixed(2),
          createdText: formatTime(order.createdAt),
          paidText: formatTime(order.paidAt),
        }));
        this.setData({ orders });
      })
      .catch((error) => {
        const status = Number(error && error.statusCode);
        if (status === 401 || status === 403) redirectHome();
      })
      .finally(() => this.setData({ ordersLoading: false }));
  },

  purchase() {
    if (this.data.purchasing || !this.data.verified || !this.data.product) return;
    const sku = this.data.product.sku;
    let orderId = '';
    this.setData({ purchasing: true });
    wx.showLoading({ title: '创建订单', mask: true });
    return api.createAgentInternalPurchaseOrder(sku)
      .then((order) => {
        wx.hideLoading();
        orderId = String(order && order.orderId || '');
        if (!orderId || !order.payment) throw new Error('支付订单创建失败');
        return new Promise((resolve, reject) => wx.requestPayment({
          ...order.payment,
          success: resolve,
          fail: reject,
        }));
      })
      .then(() => this.confirmPaidOrder(orderId))
      .then((order) => {
        if (order && order.cardCode) {
          wx.showModal({
            title: '购买成功',
            content: `课程月卡（30天）卡密：\n${order.cardCode}`,
            confirmText: '复制卡密',
            showCancel: false,
            success: (result) => {
              if (result.confirm) wx.setClipboardData({ data: order.cardCode });
            },
          });
        } else {
          wx.showToast({ title: '支付已确认，正在发放卡密', icon: 'none' });
        }
        return this.loadOrders();
      })
      .catch((error) => {
        const message = errorText(error);
        if (/cancel/i.test(message)) return;
        wx.showModal({ title: '购买失败', content: message, showCancel: false });
      })
      .finally(() => {
        wx.hideLoading();
        this.setData({ purchasing: false });
      });
  },

  async confirmPaidOrder(orderId) {
    let lastError;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const order = await api.getAgentInternalPurchaseOrder(orderId);
        if (order && order.status === 'SUCCESS') return order;
      } catch (error) {
        lastError = error;
        if ([401, 403].includes(Number(error && error.statusCode))) throw error;
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 800));
    }
    if (lastError) throw lastError;
    return null;
  },

  refreshOrder(event) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.refreshingOrderId) return;
    this.setData({ refreshingOrderId: id });
    api.getAgentInternalPurchaseOrder(id)
      .then((order) => {
        const orders = this.data.orders.map((item) => item.orderId === id ? {
          ...item,
          ...order,
          amountText: (Number(order.amount || 0) / 100).toFixed(2),
          createdText: formatTime(order.createdAt),
          paidText: formatTime(order.paidAt),
        } : item);
        this.setData({ orders });
      })
      .catch((error) => {
        const status = Number(error && error.statusCode);
        if (status === 401 || status === 403) redirectHome();
        else wx.showToast({ title: errorText(error), icon: 'none' });
      })
      .finally(() => this.setData({ refreshingOrderId: '' }));
  },

  copyCard(event) {
    const code = String(event.currentTarget.dataset.code || '');
    if (code) wx.setClipboardData({ data: code });
  },
});
