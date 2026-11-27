const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.join(__dirname, '..', '..');
const read = (relativePath) => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');

test('mini-program gold entry, refresh and course resource rules match the rebuilt entitlement flow', () => {
  const detail = read('miniprogram/pages/detail/detail.js');
  const goldPage = read('miniprogram/pages/gold-finger/gold-finger.js');
  const darkPage = read('miniprogram/pages/dark-funds/dark-funds.js');
  const darkView = read('miniprogram/pages/dark-funds/dark-funds.wxml');
  const api = read('miniprogram/utils/api.js');

  assert.doesNotMatch(detail, /createGoldPurchaseOrder|¥9\.90/);
  assert.doesNotMatch(detail, /_skipGoldRewardedAdOnce/);
  assert.match(detail, /this\.data\.note\.free !== true/);
  assert.match(detail, /return this\.handleGetResource\(false\)/);
  assert.match(detail, /ensureAccess\('course'\)/);
  assert.match(detail, /this\.showRewardedAd\(claim\)/);

  assert.match(goldPage, /await this\.showGoldRewardedAd\(\)/);
  const refresh = goldPage.slice(goldPage.indexOf('  refreshGoldFinger() {'), goldPage.indexOf('  decorateRecord(record)'));
  assert.match(refresh, /this\.showGoldInterstitialForRefresh\(\)/);
  assert.doesNotMatch(refresh, /showGoldRewardedAd/);

  assert.match(darkView, /今日免费查询/);
  assert.match(darkPage, /prepareGoldQuery/);
  assert.match(darkPage, /goldDarkFundAvailable/);
  assert.match(api, /queryMode === 'gold'/);
});
