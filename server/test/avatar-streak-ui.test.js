const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '../..', relative), 'utf8');

test('login and logged-out profile show the first consecutive-login avatar', () => {
  const login = read('miniprogram/pages/login/login.wxml');
  const profile = read('miniprogram/pages/profile/profile.wxml');
  assert.match(login, /src="\/images\/login-day-01\.jpg"/);
  assert.match(profile, /src="\/images\/login-day-01\.jpg"/);
  assert.doesNotMatch(login, /avatar-head|avatar-body|pravatar/);
  assert.doesNotMatch(profile, /i\.pravatar\.cc/);
});

test('regular users have no avatar or nickname editors in the mini-program', () => {
  const markup = read('miniprogram/pages/profile/profile.wxml');
  const source = read('miniprogram/pages/profile/profile.js');
  assert.doesNotMatch(markup, /chooseAvatar|更换头像|type="nickname"/);
  assert.doesNotMatch(source, /onChooseAvatar|onNameInput|uploadImage\(avatar\)/);
});

test('profile avatar preview and compact edit entry replace text action buttons', () => {
  const markup = read('miniprogram/pages/profile/profile.wxml');
  const source = read('miniprogram/pages/profile/profile.js');
  const css = read('miniprogram/pages/profile/profile.wxss');
  assert.match(markup, /class="avatar"[^>]+bindtap="openAvatarPreview"/);
  assert.match(markup, /class="edit-pen"[^>]+bindtap="openProfileEditor"/);
  assert.match(markup, /avatar-preview-close[^>]*>×<\/view>/);
  assert.match(markup, /class="editor-logout"[^>]+bindtap="onLogout"/);
  assert.doesNotMatch(markup, /class="profile-action"/);
  assert.match(source, /openAvatarPreview\(\)/);
  assert.match(source, /closeAvatarPreview\(\)/);
  assert.match(css, /\.avatar \{[^}]*width: 156rpx;[^}]*height: 156rpx;/);
  assert.doesNotMatch(css, /\.edit-pen \{[^}]*background:/);
  assert.doesNotMatch(css, /\.edit-pen \{[^}]*border:/);
});

test('customer-service dialog uses the requested sales and after-sales copy', () => {
  const template = read('miniprogram/templates/customer-service.wxml');
  assert.match(template, /售前咨询，售后拉群<\/view><view>请您与我联系/);
  assert.doesNotMatch(template, /企业微信客服/);
});

test('admin user editor can upload and save an official account avatar', () => {
  const admin = read('server/public/admin/index.html');
  assert.match(admin, /id="u_avatar_preview"/);
  assert.match(admin, /onPickUserAvatar\(event\)/);
  assert.match(admin, /avatar: _userAvatarDraft/);
});

test('each authenticated app check advances the login streak silently', () => {
  const routes = read('server/src/routes/app.js');
  const util = read('server/src/util.js');
  const app = read('miniprogram/app.js');
  assert.match(routes, /router\.get\('\/api\/me'[\s\S]*touchLoginAvatar\(u\)/);
  assert.match(routes, /router\.post\('\/api\/login'[\s\S]*touchLoginAvatar\(user\)/);
  assert.match(util, /lastLoginDay, lastLoginDate, loginStreak/);
  assert.match(app, /onShow\(options\)[\s\S]*store\.syncMe\(\)/);
});
