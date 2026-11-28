const test = require('node:test');
const assert = require('node:assert/strict');
const { canViewNote, darkFundOwnerId, findViewableNote, isDarkFundNote } = require('../src/note-access');

test('暗盘笔记只允许下单用户查看', () => {
  const note = { id: 'dark_DF001', visible: true, tags: ['暗盘资金'] };
  const data = { darkFundOrders: [{ id: 'DF001', userId: 'u1', noteId: note.id }] };
  assert.equal(isDarkFundNote(note), true);
  assert.equal(darkFundOwnerId(data, note), 'u1');
  assert.equal(canViewNote(data, note, { id: 'u1' }), true);
  assert.equal(canViewNote(data, note, { id: 'u2' }), false);
  assert.equal(canViewNote(data, note, null), false);
});

test('普通可见笔记不受暗盘隐私规则影响', () => {
  const data = { darkFundOrders: [] };
  assert.equal(canViewNote(data, { id: 'n1', visible: true }, null), true);
  assert.equal(canViewNote(data, { id: 'n2', visible: false }, { id: 'u1' }), false);
});
test('公开暗盘分类帖子会被置顶识别，但不应用订单隐私限制', () => {
  const note = { id: 'daily_free', type: 'material', category: '暗盘', visible: true };
  assert.equal(isDarkFundNote(note), true);
  assert.equal(darkFundOwnerId({ darkFundOrders: [] }, note), '');
  assert.equal(canViewNote({ darkFundOrders: [] }, note, null), true);
});

test('已从笔记列表删除的暗盘结果仍可由下单用户从订单快照查看', () => {
  const snapshotNote = { id: 'dark_DF002', visible: true, tags: ['暗盘资金'], title: '历史结果' };
  const data = {
    notes: [],
    darkFundOrders: [{ id: 'DF002', userId: 'u1', noteId: snapshotNote.id, snapshot: { note: snapshotNote } }],
  };
  assert.equal(findViewableNote(data, snapshotNote.id, { id: 'u1' }), snapshotNote);
  assert.equal(findViewableNote(data, snapshotNote.id, { id: 'u2' }), null);
});
