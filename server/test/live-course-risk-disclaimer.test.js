const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pubNote } = require('../src/util');
const { applyItems } = require('../src/live-table-sync');

const project = path.join(__dirname, '../..');

test('legacy live courses include default disclaimer in content without client duplication', () => {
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

  assert.equal(pubNote(liveNote, data).riskDisclaimerEnabled, false);
  assert.match(pubNote(liveNote, data).content, /数据来自交易所/);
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
  assert.match(detailJs, /note\.displayContent/);
});


test('custom course disclaimer supports edits, clearing and avoids duplicate content',()=>{
 const n={type:'live',content:'课程正文',riskDisclaimerText:'自定义课程说明'};
 assert.equal(pubNote(n).content,'课程正文\n\n自定义课程说明');
 assert.equal(pubNote({...n,riskDisclaimerText:''}).content,'课程正文');
 assert.equal(pubNote({...n,content:'课程正文\n\n自定义课程说明'}).content,'课程正文\n\n自定义课程说明');
});
test('specified JS course is marked replay without inventing a replay link',()=>{
 const live=require('../src/live-course');
 const n={id:'live_ef1caa16-16ac-46ab-b37a-6e6d07b6a45c',type:'live',liveStartTime:'2026-11-04 18:45'};
 assert.equal(live.courseState(n).liveTags[0].label,'可回放');
 assert.equal(live.courseState(n).livePlaybackAvailable,false);
 assert.equal(live.courseState({...n,quarkUrl:'https://pan.quark.cn/s/test'}).livePlaybackAvailable,true);
 assert.equal(live.courseState({...n,id:'other'}).liveTags[0].label,'录制中');
});
