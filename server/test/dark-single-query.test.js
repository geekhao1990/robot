const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '../../miniprogram/pages/dark-funds/dark-funds.js');

test('mini-program no longer contains the 0.10 single-query payment path', () => {
  const source = fs.readFileSync(file, 'utf8');
  for (const removed of [
    'createDarkFundPurchaseOrder',
    'getDarkFundPurchaseOrder',
    'openSinglePurchase',
    'finishSinglePurchase',
    'dark_fund_paid_query_',
    '¥0.10',
    '暗盘单次查询',
  ]) {
    assert.equal(source.includes(removed), false, removed);
  }
});

test('query without ordinary quota directly creates the 1-yuan-10-use payment', async () => {
  let page;
  let orderedSku = '';
  let payments = 0;
  const wx = {
    showModal() {},
    navigateTo() { throw new Error('should stay on query page'); },
    requestPayment(options) { payments += 1; options.success(); },
    showLoading() {},
    hideLoading() {},
    showToast() {},
  };
  const modules = {
    api: {
      createDarkFundTopupOrder: async sku => {
        orderedSku = sku;
        return { orderId: 'topup-1', payment: {} };
      },
      getDarkFundTopupOrder: async () => ({ status: 'SUCCESS', creditedQuota: 10, remaining: 10 }),
    },
    store: { isLogin: () => true, getUser: () => ({ id: 'u1' }) },
    config: {},
    'dark-query-ad': {},
    'dark-fund-history': {},
    'dark-fund-error': {},
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    wx,
    Page: value => { page = value; },
    require: name => modules[name.split('/').pop()] || {},
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.loadTradeDate = async () => {};
  Object.assign(page.data, {
    stockCode: '600105',
    stockSearchText: '永鼎股份',
    stockSuggestion: { stockCode: '600105', stockName: '永鼎股份' },
    compactTradeDate: '20261121',
    remaining: 0,
    ordinaryTrialRemaining: 0,
  });

  await page.prepareCloseQuery();

  assert.equal(orderedSku, 'dark_fund_10');
  assert.equal(payments, 1);
  assert.equal(page.data.remaining, 10);
  assert.equal(page.data.purchasing, false);
});
