const test = require('node:test');
const assert = require('node:assert/strict');

process.env.APP_ENCRYPTION_KEY = 'secret-store-test-encryption-key';
const {
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
  migrateSettingsSecrets,
} = require('../src/secret-store');

test('source passwords use authenticated encryption and the field context', () => {
  const encrypted = encryptSecret('plain-password', 'darkFundClosePassword');
  assert.equal(isEncryptedSecret(encrypted), true);
  assert.notEqual(encrypted, 'plain-password');
  assert.equal(decryptSecret(encrypted, 'darkFundClosePassword'), 'plain-password');
  assert.throws(() => decryptSecret(encrypted, 'goldFingerSourcePassword'));
});

test('legacy plaintext source passwords migrate in place', () => {
  const data = {
    settings: {
      darkFundClosePassword: 'dark-pass',
      goldFingerSourcePassword: 'gold-pass',
      liveCourseSourcePassword: 'live-pass',
    },
  };
  assert.equal(migrateSettingsSecrets(data), true);
  for (const [key, plain] of [
    ['darkFundClosePassword', 'dark-pass'],
    ['goldFingerSourcePassword', 'gold-pass'],
    ['liveCourseSourcePassword', 'live-pass'],
  ]) {
    assert.equal(isEncryptedSecret(data.settings[key]), true);
    assert.equal(decryptSecret(data.settings[key], key), plain);
  }
  assert.equal(migrateSettingsSecrets(data), false);
});
