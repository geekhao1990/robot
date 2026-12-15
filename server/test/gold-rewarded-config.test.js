const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../../miniprogram');
const config = require(path.join(root, 'utils/config'));
const apiSource = fs.readFileSync(path.join(root, 'utils/api.js'), 'utf8');
const goldSource = fs.readFileSync(path.join(root, 'pages/gold-finger/gold-finger.js'), 'utf8');
const previewSource = fs.readFileSync(path.join(root, 'pages/dark-funds-result/dark-funds-result.js'), 'utf8');

test('金手指广告位全部由后台控制，清空后不会回落到旧硬编码广告', () => {
  assert.equal(config.goldRewardedVideoAdUnitId, '');
  assert.equal(config.goldFingerInterstitialAdUnitId, '');
  assert.equal(config.goldFingerAdUnitId, '');
  assert.doesNotMatch(apiSource, /adunit-697a55396c0730c4/);
  assert.doesNotMatch(apiSource, /adunit-1a677c93cd7ed5e1/);
  assert.doesNotMatch(apiSource, /adunit-eb8346b38d582c11/);
  assert.match(apiSource, /APP_SETTINGS_CACHE_KEY = 'niulai_app_settings_v2'/);
  assert.doesNotMatch(goldSource, /\|\|\s*config\.goldRewardedVideoAdUnitId/);
  assert.match(goldSource, /rewardedRequired = !adExempt && \/\^adunit-\/i\.test\(rewardedId\)/);
  assert.match(previewSource, /rewardedRequired = !exempt && \/\^adunit-\/i\.test\(String\(adUnitId \|\| ''\)\)/);
});
