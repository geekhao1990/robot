const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '../../miniprogram/components/module-links/index.js');

function harness() {
  let definition;
  const calls = { switched: '', navigated: '', toast: '' };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    Component(value) { definition = value; },
    require(name) {
      if (name.endsWith('/api')) return { getCachedAppSettings: () => ({}), getAppSettings: async () => ({}) };
      if (name.endsWith('/store')) return { isLogin: () => false };
      if (name.endsWith('/function-entries')) {
        return {
          quickEntries: () => [
            { id: 'gift', title: '礼品卡' },
            { id: 'service', title: '联系客服' },
          ],
        };
      }
      if (name.endsWith('/gift-card-focus')) return { focusInput() {}, clearTimers() {} };
      return { openGoldEntry() {} };
    },
    getApp: () => ({ globalData: {} }),
    getCurrentPages: () => [],
    wx: {
      switchTab(options) { calls.switched = options.url; },
      navigateTo(options) { calls.navigated = options.url; },
      redirectTo(options) { calls.navigated = options.url; },
      showToast(options) { calls.toast = options.title; },
      nextTick(callback) { callback(); },
    },
    setTimeout,
    clearTimeout,
  });
  const instance = {
    ...definition.methods,
    data: { ...definition.data, current: '' },
    setData(patch) { Object.assign(this.data, patch); },
  };
  instance.update();
  return { calls, instance };
}

test('note shortcut contact opens the component customer-service modal', () => {
  const { calls, instance } = harness();
  instance.open({ currentTarget: { dataset: { id: 'service' } } });
  assert.equal(instance.data.customerServiceVisible, true);
  assert.equal(calls.switched, '');
});

test('note shortcut gift opens the component gift modal without leaving the page', () => {
  const { calls, instance } = harness();
  instance.open({ currentTarget: { dataset: { id: 'gift' } } });
  assert.equal(instance.data.giftModalVisible, true);
  assert.equal(calls.switched, '');
  assert.equal(calls.navigated, '');
});
