const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const entries = require('../../miniprogram/utils/function-entries');

const root = path.join(__dirname, '../../miniprogram');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

function deferredSetData(target) {
  return (patch, callback) => {
    Object.assign(target.data, patch);
    if (callback) callback();
  };
}

test('gift-card modal focuses the input after rendering so the keyboard can open', () => {
  let page;
  vm.runInNewContext(read('pages/profile/profile.js'), {
    Page: definition => { page = definition; },
    getApp: () => ({ globalData: {} }),
    require: name => {
      if (name.endsWith('/function-entries')) return entries;
      if (name.endsWith('/util')) return { refreshTabBar() {} };
      if (name.endsWith('/payment-ui')) return { confirmPurchase() {} };
      if (name.endsWith('/note-image-preload')) return {};
      return {};
    },
    wx: { nextTick: callback => callback() },
  });
  page.setData = deferredSetData(page);
  page.openGiftModal();
  assert.equal(page.data.giftModalVisible, true);
  assert.equal(page.data.giftInputFocused, true);
});

test('quick gift entry focuses the input after the modal is mounted', () => {
  let definition;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => { definition = value; },
    require: name => name.endsWith('/function-entries') ? entries : {},
    wx: { nextTick: callback => callback() },
  });
  const bar = { ...definition.methods, data: { ...definition.data } };
  bar.setData = deferredSetData(bar);
  bar.openGiftModal();
  assert.equal(bar.data.giftModalVisible, true);
  assert.equal(bar.data.giftInputFocused, true);
});
