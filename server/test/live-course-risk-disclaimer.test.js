const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pubNote } = require('../src/util');
const { applyItems } = require('../src/live-table-sync');

const project = path.join(__dirname, '../..');

test('all live courses expose the mandatory risk disclaimer, including legacy records', () => {
  const liveNote = {
    id: 'live-risk',
    type: 'live',
    category: '直播课',
    title: '测试直播课 2026-11-28 10:00',
    content: '课程内容',
    liveStartTime: '2026-11-28 10:00',
    images: [],
    tags: [],
    riskDisclaimerEnabled: false,
  };
  const regularNote = {
    id: 'regular-risk',
    type: 'article',
    title: '普通笔记',
    content: '正文',
    images: [],
    tags: [],
    riskDisclaimerEnabled: false,
  };
  const data = { notes: [liveNote, regularNote], settings: {} };

  assert.equal(pubNote(liveNote, data).riskDisclaimerEnabled, true);
  assert.equal(pubNote(regularNote, data).riskDisclaimerEnabled, false);
});

test('newly synchronized live courses default to the risk disclaimer', () => {
  const data = {
    users: [{ id: 'u-live', name: 'THS复盘课', avatar: '' }],
    notes: [],
    liveTableRooms: {},
    settings: { reviewModeEnabled: false },
  };
  const items = [{
    room: '9001',
    title: '新直播课',
    startTime: '2026-11-28 10:00',
    status: 0,
    hasReplay: false,
    future: false,
    anchors: [],
  }];

  const result = applyItems(data, items, Date.parse('2026-11-28T09:00:00+08:00'));

  assert.equal(result.created, 1);
  assert.equal(data.notes[0].riskDisclaimerEnabled, true);
});

test('live list omits the standalone warning and course detail appends it to note text', () => {
  const index = fs.readFileSync(path.join(project, 'miniprogram/pages/index/index.wxml'), 'utf8');
  const indexCss = fs.readFileSync(path.join(project, 'miniprogram/pages/index/index.wxss'), 'utf8');
  const detail = fs.readFileSync(path.join(project, 'miniprogram/pages/detail/detail.wxml'), 'utf8');
  const detailCss = fs.readFileSync(path.join(project, 'miniprogram/pages/detail/detail.wxss'), 'utf8');
  const detailJs = fs.readFileSync(path.join(project, 'miniprogram/pages/detail/detail.js'), 'utf8');

  assert.doesNotMatch(index, /风险提示与免责声明：|live-risk-disclaimer/);
  assert.doesNotMatch(indexCss, /live-risk-disclaimer|live-risk-label/);
  assert.doesNotMatch(detail, /note\.liveRiskDisclaimer|live-risk-disclaimer/);
  assert.doesNotMatch(detailCss, /live-risk-disclaimer|live-risk-label/);
  assert.match(detailJs, /LIVE_RISK_DISCLAIMER/);
  assert.match(detailJs, /投资有风险，决策需谨慎/);
  assert.match(detailJs, /displayContent:\s*`\$\{content\}/);
});
