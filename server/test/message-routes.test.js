const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRouter, HttpError } = require('../src/router');

function setup() {
  const data = { systemNotifications: {} };
  const db = { get: () => data, save: () => {} };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/message.js'), 'utf8'), {
    module: mod,
    require: (id) => id === '../db'
      ? db
      : id === '../auth'
        ? { userIdFor: () => 'u1' }
        : id === '../util' ? require('../src/util')
        : id === '../notifications'
          ? require('../src/notifications')
          : require(id),
  });
  const router = createRouter();
  mod.exports(router, HttpError);
  const call = (method, url, body = {}, query = {}) => Promise.resolve().then(() => {
    const match = router.match(method, url);
    return match.handler({ body, headers: { authorization: 'token' }, query, params: match.params });
  });
  return { data, call, router };
}

test('system notifications can be listed and marked read', async () => {
  const { data, call } = setup();
  const { pushNotification } = require('../src/notifications');
  const note = pushNotification(data, 'u1', { type: 'followed_note', targetType: 'note', targetId: 'n1' });
  pushNotification(data, 'u1', { type: 'dark_ready' });
  assert.equal((await call('GET', '/api/system-notifications/summary')).unread, 2);
  const result = await call('GET', '/api/system-notifications');
  assert.equal(result.total, 2);
  assert.equal(result.list.find(item => item.id === note.id).targetId, 'n1');
  assert.equal((await call('POST', '/api/system-notifications/read', { id: note.id })).unread, 1);
  assert.equal((await call('POST', '/api/system-notifications/read', { all: true })).unread, 0);
});

test('legacy conversation, notification and combined summary routes are retired', () => {
  const { router } = setup();
  const paths = [
    ['GET', '/api/messages/summary'], ['GET', '/api/notifications'], ['POST', '/api/notifications/read'],
    ['GET', '/api/conversations'], ['GET', '/api/conversations/old'],
    ['POST', '/api/conversations/old/read'], ['POST', '/api/conversations/old/messages'],
  ];
  for (const [method, url] of paths) assert.equal(router.match(method, url), null);
});

test('过审期间所有通知和角标都隐藏，切换不修改已读记录', async () => {
  const { data, call } = setup();
  const { pushNotification } = require('../src/notifications');
  const url = '/api/system-notifications';
  const types = ['followed_note', 'gold_changed', 'dark_ready', 'dark_recharge', 'system'];
  for (let i = 0; i < 12; i++) pushNotification(data, 'u1', { type: types[i % types.length], createdAt: i + 1 });
  const [unread, read] = data.systemNotifications.u1;
  await call('POST', url + '/read', { id: read.id });
  const readAt = read.readAt;
  data.settings = { reviewModeEnabled: true };
  const added = pushNotification(data, 'u1', { type: 'system', title: '期间收到的通知', createdAt: 14 });
  const summary = await call('GET', url + '/summary');
  assert.equal(summary.hidden, true);
  assert.equal(summary.unread, 0);
  for (const page of [1, 2, 10]) {
    const result = await call('GET', url, {}, { page });
    assert.equal(result.hidden, true);
    assert.equal(result.list.length, 0);
    assert.equal(result.unread, 0);
    assert.equal(result.total, 0);
    assert.equal(result.page, 1);
  }
  for (const body of [{ id: unread.id }, { all: true }]) {
    const result = await call('POST', url + '/read', body);
    assert.equal(result.hidden, true);
    assert.equal(result.unread, 0);
  }
  data.settings.reviewModeEnabled = false;
  const firstPage = await call('GET', url);
  assert.equal(firstPage.hidden, false);
  assert.equal(firstPage.total, 13);
  assert.equal(firstPage.list[0].id, added.id);
  assert.equal((await call('GET', url, {}, { page: 2 })).list.length, 3);
  assert.equal((await call('GET', url + '/summary')).unread, 12);
  assert.equal(unread.readAt, 0);
  assert.equal(read.readAt, readAt);
});
