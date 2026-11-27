const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');

function setup() {
  const data = {
    users: [{ id: 'wx_example123', name: '测试用户', avatar: '/avatar.jpg', goldExpire: 0, serviceExpire: 0 }],
    userState: {}, notes: [{ id: 'n1', likes: 10, collects: 4 }], categories: [], invites: [], pointAccounts: {}, pointTransactions: [],
  };
  const db = { get: () => data, save: () => {} };
  const auth = {
    userIdFor: (authorization) => authorization === 'mini-token' ? 'wx_example123' : null,
    issue: (userId) => `token:${userId}`,
  };
  const mod = { exports: {} };
  const dependencies = {
    '../db': db,
    '../auth': auth,
    '../util': require('../src/util'),
    '../wechat': { code2Session: async () => ({ openid: 'unused' }) },
    '../web-wechat-login': { configured: () => false },
    '../note-access': { canViewNote: () => true },
    '../user-password': require('../src/user-password'),
    '../profile-signature': require('../src/profile-signature'),
    '../default-avatars': require('../src/default-avatars'),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/app.js'), 'utf8'), {
    module: mod,
    require: (id) => id==='../new-user-gold' ? require('../src/new-user-gold') : dependencies[id] || require(id),
    process,
    Buffer,
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, authorization = '') => Promise.resolve().then(() => {
    const match = router.match(method, url);
    return match.handler({ body, headers: { authorization }, query: {}, params: match.params });
  });
  return { data, call, router };
}

test('新注册开启普通暗盘但不赠次数；再次登录不覆盖后台关闭权限', async () => {
  const { data, call } = setup();
  const response = await call('POST', '/api/login', { code: 'new-user' });
  const user = data.users.find(item => item.id === response.user.id);
  assert.equal(user.name, '微信用户');
  assert.match(user.avatar, /\/assets\/avatars\/login-day-01\.jpg$/);
  assert.equal(user.loginStreak, 1);
  assert.equal(user.darkFundEnabled, true);
  assert.equal(user.darkFundRemaining, 0);
  assert.equal(user.decisionPioneerEnabled, false);
  assert.equal(Object.hasOwn(user, 'desc'), false);
  user.darkFundEnabled = false;
  await call('POST', '/api/login', { code: 'new-user' });
  assert.equal(user.darkFundEnabled, false);
});

test('用户不能通过资料接口修改昵称和头像', async () => {
  const { data, call } = setup();
  const beforeName = data.users[0].name;
  const beforeAvatar = data.users[0].avatar;
  await call('PUT', '/api/me/profile', {
    name: '修改后的昵称',
    avatar: 'https://example.com/custom.jpg',
  }, 'mini-token');
  assert.equal(data.users[0].name, beforeName);
  assert.equal(data.users[0].avatar, beforeAvatar);
});

test('mini-program user can set a password and log into Web with the same user ID', async () => {
  const { data, call } = setup();
  const updated = await call('PUT', '/api/me/profile', {
    name: '测试用户', avatar: '/avatar.jpg', password: 'safe-pass-123', confirmPassword: 'safe-pass-123',
  }, 'mini-token');
  assert.equal(updated.user.id, 'wx_example123');
  assert.equal(updated.user.webPasswordSet, true);
  assert.equal('webPasswordHash' in updated.user, false);
  assert.notEqual(data.users[0].webPasswordHash, 'safe-pass-123');

  const loggedIn = await call('POST', '/api/web/login', { userId: 'wx_example123', password: 'safe-pass-123' });
  assert.equal(loggedIn.token, 'token:wx_example123');
  assert.equal(loggedIn.user.id, 'wx_example123');
  await assert.rejects(call('POST', '/api/web/login', { userId: 'wx_example123', password: 'wrong-pass' }), { status: 401 });
});

test('password confirmation and minimum length are enforced', async () => {
  const { call } = setup();
  await assert.rejects(call('PUT', '/api/me/profile', {
    name: '测试用户', avatar: '/avatar.jpg', password: '123456', confirmPassword: '654321',
  }, 'mini-token'), { status: 400 });
  await assert.rejects(call('PUT', '/api/me/profile', {
    name: '测试用户', avatar: '/avatar.jpg', password: '123', confirmPassword: '123',
  }, 'mini-token'), { status: 400 });
});

test('旧签名字段删除，旧客户端提交签名也不再保存', async () => {
  const { data, call } = setup();
  data.users[0].desc = '这个人很懒，什么都没留下';
  const first = await call('GET', '/api/me', {}, 'mini-token');
  const assigned = first.user.desc;
  assert.equal(assigned, undefined);
  assert.equal(Object.hasOwn(data.users[0], 'desc'), false);
  assert.equal((await call('GET', '/api/me', {}, 'mini-token')).user.desc, assigned);
  for (const desc of ['静待花开', '', '这个人很懒，什么都没留下']) {
    await call('PUT', '/api/me/profile', { name: '测试用户', avatar: '/avatar.jpg', desc }, 'mini-token');
    assert.equal((await call('GET', '/api/me', {}, 'mini-token')).user.desc, undefined);
    assert.equal(Object.hasOwn(data.users[0], 'desc'), false);
  }
  await call('PUT', '/api/me/profile', { name: '新昵称', avatar: '/avatar.jpg' }, 'mini-token');
  assert.equal(data.users[0].desc, undefined);
});

test('签名字段已停用，不解析不保存，仍要求登录', async () => {
  const { data, call } = setup();
  for (const desc of [{ text: '无效' }, '字'.repeat(81)]) {
    await call('PUT', '/api/me/profile', { name: '测试用户', avatar: '/new.jpg', desc }, 'mini-token');
    assert.equal(data.users[0].name, '测试用户');
    assert.equal(Object.hasOwn(data.users[0], 'desc'), false);
  }
  await assert.rejects(call('PUT', '/api/me/profile', { name: '访客', avatar: '/a.jpg', desc: '签名' }), { status: 401 });
});

test('Web phone login forces an administrator-created account to change its temporary password', async () => {
  const { data, call } = setup();
  const { setPassword, verifyPassword } = require('../src/user-password');
  const user = data.users[0];
  user.phone = '13800138000';
  user.mustChangeWebPassword = true;
  setPassword(user, 'temporary-pass-123');

  const firstLogin = await call('POST', '/api/web/login', { phone: '13800138000', password: 'temporary-pass-123' });
  assert.equal(firstLogin.mustChangePassword, true);
  assert.equal(typeof firstLogin.changeToken, 'string');
  assert.equal('token' in firstLogin, false);

  const changed = await call('POST', '/api/web/password/first-change', {
    changeToken: firstLogin.changeToken,
    password: 'permanent-pass-456',
    confirmPassword: 'permanent-pass-456',
  });
  assert.equal(changed.token, 'token:wx_example123');
  assert.equal(user.mustChangeWebPassword, false);
  assert.equal(verifyPassword(user, 'permanent-pass-456'), true);

  const secondLogin = await call('POST', '/api/web/login', { phone: '13800138000', password: 'permanent-pass-456' });
  assert.equal(secondLogin.token, 'token:wx_example123');
  assert.equal(secondLogin.mustChangePassword, undefined);
});

test('reaction batch writes final states idempotently instead of toggling twice', async () => {
  const { data, call } = setup();
  const body = { items: [{ noteId: 'n1', liked: true, collected: true, updatedAt: 1000 }] };
  const first = await call('POST', '/api/reactions/batch', body, 'mini-token');
  const retry = await call('POST', '/api/reactions/batch', body, 'mini-token');
  assert.equal(first.applied, 1);
  assert.equal(retry.applied, 1);
  assert.equal(data.notes[0].likes, 11);
  assert.equal(data.notes[0].collects, 5);
  assert.equal(Boolean(data.userState.wx_example123.likes.n1), true);
  assert.equal(Boolean(data.userState.wx_example123.collects.n1), true);

  await call('POST', '/api/reactions/batch', {
    items: [{ noteId: 'n1', liked: false, collected: true, updatedAt: 2000 }],
  }, 'mini-token');
  assert.equal(data.notes[0].likes, 10);
  assert.equal(data.notes[0].collects, 5);
});

test('authors can still be followed and unfollowed when fan and friend lists are disabled', async () => {
  const { data, call, router } = setup();
  data.users.push({ id: 'author', name: '笔记作者', fans: 7 });
  const follow = () => call('POST', '/api/follow/author', {}, 'mini-token');
  const following = () => call('GET', '/api/me/following', {}, 'mini-token');
  assert.equal((await follow()).followed, true);
  assert.deepEqual(Array.from(await following(), user => user.id), ['author']);
  assert.equal((await following())[0].fans, undefined);
  assert.equal((await follow()).followed, false);
  assert.equal((await following()).length, 0);
  assert.equal(data.users.find(user => user.id === 'author').fans, 7);
  assert.equal(router.match('GET', '/api/me/fans'), null);
  assert.equal(router.match('GET', '/api/me/friends'), null);
});

test('new withdrawals are disabled without changing points or existing requests', async () => {
  const { data, call } = setup();
  data.userState.wx_example123 = { likes: {}, collects: {}, follows: {}, points: { balance: 500 } };
  data.withdrawals = [{ id: 'prior', userId: 'wx_example123', status: 'PENDING', points: 200 }];
  await assert.rejects(call('POST', '/api/withdrawals', { amountYuan: 1 }, 'mini-token'), { status: 410 });
  assert.equal((await call('GET', '/api/points', {}, 'mini-token')).balance, 500);
  assert.equal((await call('GET', '/api/withdrawals', {}, 'mini-token')).list[0].id, 'prior');
  assert.equal(data.withdrawals.length, 1);
});
