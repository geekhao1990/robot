const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

test('所有暗盘查询确认只展示代码、完整股票名称和资金流向，保留原查询模式', () => {
  let page, modal;
  vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/dark-funds/dark-funds.js'), 'utf8'), {
    Page: value => page = value, require: () => ({}), wx: { showModal: value => modal = value },
  });
  Object.assign(page.data, {
    stockCode: '600105', stockSuggestion: { stockCode: '600105', stockName: '永鼎股份', stockDisplayName: '永鼎GF' },
    compactTradeDate: '20261113', remaining: 3, goldActive: true, goldDarkFundAvailable: true,
  });
  let submitted;
  page.queryWithRewardedAd = (...args) => submitted = args;
  for (const mode of ['close', 'intraday', 'gold']) {
    submitted = null;
    page.prepareQuery(mode);
    assert.equal(modal.title, '确认查询');
    assert.equal(modal.content, '是否查询600105 永鼎股份的暗盘资金流向。');
    modal.success({ confirm: false });
    assert.equal(submitted, null);
    modal.success({ confirm: true });
    assert.equal(submitted[0], '600105');
    assert.equal(submitted[1], mode);
    assert.equal(submitted[2], mode === 'intraday' ? 'collector' : 'web');
  }
});
