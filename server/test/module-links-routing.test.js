const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '../../miniprogram/components/module-links/index.js');

function harness() {
  let definition;
  const app = { globalData: {} };
  const calls = { customer: 0, switched: '', navigated: '', toast: '' };
  const currentPage = {
    openCustomerService() { calls.customer += 1; },
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    Component(value) { definition = value; },
    require(name) {
      if (name.endsWith('/api')) return { getCachedAppSettings: () => ({}), getAppSettings: async () => ({}) };
      if (name.endsWith('/function-entries')) {
        return {
          quickEntries: () => [
            { id: 'gift', title: '礼品卡' },
            { id: 'service', title: '联系客服' },
          ],
        };
      }
      return { openGoldEntry() {} };
    },
    getApp: () => app,
    getCurrentPages: () => [currentPage],
    wx: {
      switchTab(options) { calls.switched = options.url; },
      navigateTo(options) { calls.navigated = options.url; },
      redirectTo(options) { calls.navigated = options.url; },
      showToast(options) { calls.toast = options.title; },
    },
  });
  const instance = {
    ...definition.methods,
    data: { ...definition.data, current: '' },
    setData(patch) { Object.assign(this.data, patch); },
  };
  instance.update();
  return { app, calls, instance };
}

test('note shortcut contact opens the current-page customer-service modal', () => {
  const { calls, instance } = harness();
  instance.open({ currentTarget: { dataset: { id: 'service' } } });
  assert.equal(calls.customer, 1);
  assert.equal(calls.switched, '');
});

test('note shortcut gift opens the profile page with the gift action', () => {
  const { app, calls, instance } = harness();
  instance.open({ currentTarget: { dataset: { id: 'gift' } } });
  assert.equal(app.globalData.pendingProfileAction, 'gift');
  assert.equal(calls.switched, '/pages/profile/profile');
});
