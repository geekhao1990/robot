const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_AVATAR_FILES,
  DEFAULT_AVATARS,
  touchLoginAvatar,
} = require('../src/default-avatars');

const day = 24 * 3600 * 1000;
const start = Date.parse('2026-11-01T08:00:00+08:00');

test('all nine consecutive-login avatars exist in both app and server assets', () => {
  assert.equal(DEFAULT_AVATAR_FILES.length, 9);
  for (const file of DEFAULT_AVATAR_FILES) {
    for (const root of ['miniprogram/images', 'server/public/assets/avatars']) {
      const target = path.join(__dirname, '../..', root, file);
      assert.ok(fs.existsSync(target), target);
      const bytes = fs.readFileSync(target);
      assert.equal(bytes[0], 0xff);
      assert.equal(bytes[1], 0xd8);
    }
  }
});

test('daily login advances through nine avatars, holds at the ninth avatar, and resets after a gap', () => {
  const user = { avatar: '/old-avatar.jpg', official: false };

  assert.equal(touchLoginAvatar(user, start), true);
  assert.equal(user.loginStreak, 1);
  assert.equal(user.avatar, DEFAULT_AVATARS[0]);
  assert.equal(touchLoginAvatar(user, start + 12 * 3600 * 1000), false);

  for (let index = 1; index < 9; index++) {
    touchLoginAvatar(user, start + index * day);
    assert.equal(user.loginStreak, index + 1);
    assert.equal(user.avatar, DEFAULT_AVATARS[index]);
  }

  touchLoginAvatar(user, start + 9 * day);
  assert.equal(user.loginStreak, 9);
  assert.equal(user.avatar, DEFAULT_AVATARS[8]);

  touchLoginAvatar(user, start + 10 * day);
  assert.equal(user.loginStreak, 9);
  assert.equal(user.avatar, DEFAULT_AVATARS[8]);

  touchLoginAvatar(user, start + 12 * day);
  assert.equal(user.loginStreak, 1);
  assert.equal(user.avatar, DEFAULT_AVATARS[0]);
});

test('same-day login repairs a legacy or missing avatar without advancing the streak', () => {
  const user = { avatar: '/assets/avatars/author-68.jpg', official: false, loginStreak: 1 };
  touchLoginAvatar(user, start);
  assert.equal(user.loginStreak, 1);
  assert.equal(user.avatar, DEFAULT_AVATARS[0]);

  user.avatar = '/assets/avatars/author-68.jpg';
  assert.equal(touchLoginAvatar(user, start + 12 * 3600 * 1000), true);
  assert.equal(user.loginStreak, 1);
  assert.equal(user.avatar, DEFAULT_AVATARS[0]);
});

test('legacy AI placeholder avatars migrate to the WeChat default avatar', () => {
  const db = require('../src/db');
  assert.equal(
    db._testing.hostedAvatarUrl('/assets/avatars/author-68.jpg'),
    'https://app.nankaitechschool.com/assets/avatars/login-day-01.jpg',
  );
  assert.equal(
    db._testing.hostedAvatarUrl('https://i.pravatar.cc/150?img=68'),
    'https://app.nankaitechschool.com/assets/avatars/login-day-01.jpg',
  );
});

test('official accounts keep the avatar customized in the backend', () => {
  const user = { avatar: 'https://app.nankaitechschool.com/uploads/official.jpg', official: true };
  touchLoginAvatar(user, start);
  assert.equal(user.avatar, 'https://app.nankaitechschool.com/uploads/official.jpg');
  assert.equal(user.loginStreak, 1);
});
