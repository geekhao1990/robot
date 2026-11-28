const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../../miniprogram/components/note-card');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('note cards use a local placeholder instead of requesting a deleted logo', () => {
  const script = read('note-card.js');
  const markup = read('note-card.wxml');
  const styles = read('note-card.wxss');

  assert.doesNotMatch(script, /niulai-logo/);
  assert.match(markup, /wx:if="\{\{authorAvatar\}\}"/);
  assert.match(markup, /avatar-placeholder/);
  assert.match(styles, /\.avatar-placeholder/);
});
