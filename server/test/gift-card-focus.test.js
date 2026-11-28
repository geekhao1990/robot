const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const entries = require('../../miniprogram/utils/function-entries');
const giftCardFocus = require('../../miniprogram/utils/gift-card-focus');

const root = path.join(__dirname, '../../miniprogram');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

function deferredSetData(target) {
  return (patch, callback) => {
    Object.assign(target.data, patch);
    if (callback) callback();
  };
}

test('gift-card modal focuses the input after rendering so the keyboard can open', async () => {
  let page;
  vm.runInNewContext(read('pages/profile/profile.js'), {
    Page: definition => { page = definition; },
    getApp: () => ({ globalData: {} }),
    require: name => {
      if (name.endsWith('/function-entries')) return entries;
      if (name.endsWith('/util')) return { refreshTabBar() {} };
      if (name.endsWith('/payment-ui')) return { confirmPurchase() {} };
      if (name.endsWith('/note-image-preload')) return {};
      if (name.endsWith('/gift-card-focus')) return giftCardFocus;
      return {};
    },
    wx: {
      nextTick: callback => callback(),
      showKeyboard() {},
    },
    setTimeout,
    clearTimeout,
  });
  page.setData = deferredSetData(page);
  page.openGiftModal();
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(page.data.giftModalVisible, true);
  assert.equal(page.data.giftInputFocused, true);
  page.onGiftInputFocus();
  assert.equal(page._giftInputFocusTimers.length, 0);
});

test('quick gift entry focuses the input after the modal is mounted', async () => {
  let definition;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => { definition = value; },
    require: name => {
      if (name.endsWith('/function-entries')) return entries;
      if (name.endsWith('/gift-card-focus')) return giftCardFocus;
      return {};
    },
    wx: {
      nextTick: callback => callback(),
      showKeyboard() {},
    },
    setTimeout,
    clearTimeout,
  });
  const bar = { ...definition.methods, data: { ...definition.data } };
  bar.setData = deferredSetData(bar);
  bar.openGiftModal();
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(bar.data.giftModalVisible, true);
  assert.equal(bar.data.giftInputFocused, true);
  bar.onGiftInputFocus();
  assert.equal(bar._giftInputFocusTimers.length, 0);
});

test('closing the gift modal clears pending focus timers', () => {
  let definition;
  vm.runInNewContext(read('custom-tab-bar/index.js'), {
    Component: value => { definition = value; },
    require: name => {
      if (name.endsWith('/function-entries')) return entries;
      if (name.endsWith('/gift-card-focus')) return giftCardFocus;
      return {};
    },
    wx: { nextTick: callback => callback() },
    setTimeout,
    clearTimeout,
  });
  const bar = { ...definition.methods, data: { ...definition.data } };
  bar.setData = deferredSetData(bar);
  bar.openGiftModal();
  bar.closeGiftModal();
  assert.equal(bar.data.giftModalVisible, false);
  assert.equal(bar.data.giftInputFocused, false);
  assert.equal(bar._giftInputFocusTimers.length, 0);
});
