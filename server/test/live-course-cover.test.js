const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  teacherCoverPath,
  applyTeacherCover,
  applyTeacherCoversToExisting,
} = require('../src/live-course-cover');
const { applyLocalCoversToExisting } = require('../src/live-table-sync');

const project = path.join(__dirname, '../..');
const expected = {
  '朱胜国': 'zhulaoshi.jpg',
  '孙振学': 'sunlaoshi.jpg',
  '汪鹏': 'wanglaoshi.jpg',
  '徐一帆': 'xulaoshi.jpg',
  '杨光松': 'yanglaoshi.jpg',
  '沈云龙': 'shenyunlong.jpg',
  '张群': 'zhanglaoshi.jpg',
  '盛栋': 'shengdonglaoshi.jpg',
  '盛卉': 'shenghuilaoshi.jpg',
  '贵云平': 'guilaoshi.jpg',
  '胡亚伟': 'yaweilaoshi.jpg',
  '张庆国': 'qingguolaoshi.jpg',
  '胡中浩': 'zhonghaolaoshi.jpg',
};

test('server exposes local live-course cover paths under /images', () => {
  const source = fs.readFileSync(path.join(project, 'server/src/index.js'), 'utf8');
  assert.match(source, /pathname\.startsWith\('\/images\/'\)/);
  assert.match(source, /serveFile\(res, 'images'/);
});

test('legacy Shen teacher cover alias contains the current teacher image', () => {
  const coverRoot = path.join(project, 'server/public/images/course-cover');
  assert.deepEqual(
    fs.readFileSync(path.join(coverRoot, 'shenlaoshi.jpg')),
    fs.readFileSync(path.join(coverRoot, 'shenyunlong.jpg')),
  );
});

test('all approved course covers are local and map by teacher without source downloads', () => {
  for (const [name, filename] of Object.entries(expected)) {
    assert.equal(teacherCoverPath({ anchors: [name], title: '' }), `https://app.nankaitechschool.com/images/course-cover/${filename}`);
    for (const root of ['miniprogram', 'server/public']) {
      const file = path.join(project, root, 'images/course-cover', filename);
      assert.ok(fs.existsSync(file), file);
      const bytes = fs.readFileSync(file);
      assert.equal(bytes[0], 0xff);
      assert.equal(bytes[1], 0xd8);
    }
  }
  assert.equal(
    teacherCoverPath({ anchors: ['朱胜国'], title: '网花眼策略会' }),
    'https://app.nankaitechschool.com/images/course-cover/zhulaoshi-strategy.jpg',
  );
  const room = { anchors: ['胡中浩'], title: '决策盯盘' };
  assert.equal(applyTeacherCover(room), true);
  assert.equal(room.cover, 'https://app.nankaitechschool.com/images/course-cover/zhonghaolaoshi.jpg');
  assert.equal(room.coverRatio, 540 / 960);
});

test('existing synchronized live notes replace source posters with local covers', () => {
  const note = {
    id: 'live-1', type: 'live', category: '直播课', title: '决策盯盘',
    liveAnchors: ['胡中浩'], images: ['https://source.example/poster.png'], cover: 'https://source.example/poster.png',
  };
  const data = {
    notes: [note],
    liveTableRooms: {
      1: { room: '1', noteId: 'live-1', anchors: ['胡中浩'], cover: 'https://source.example/poster.png' },
    },
  };
  assert.equal(applyLocalCoversToExisting(data), true);
  assert.equal(note.cover, 'https://app.nankaitechschool.com/images/course-cover/zhonghaolaoshi.jpg');
  assert.deepEqual(note.images, ['https://app.nankaitechschool.com/images/course-cover/zhonghaolaoshi.jpg']);
  assert.equal(note.coverRatio, 540 / 960);
  assert.equal(applyLocalCoversToExisting(data), false);
});

test('historical teacher cover paths are upgraded to the current image set', () => {
  const data = {
    notes: [
      {
        id: 'old-shen', type: 'live', title: '暗盘策略班',
        cover: 'https://app.nankaitechschool.com/images/course-cover/shenlaoshi.jpg',
        images: ['https://app.nankaitechschool.com/images/course-cover/shenlaoshi.jpg'],
      },
      {
        id: 'historical-anchor', type: 'live', title: '短线炼金', liveAnchors: ['张群'],
        cover: 'https://source.example/old-poster.png', images: ['https://source.example/old-poster.png'],
      },
    ],
    liveTableRooms: {
      1: { room: '1', noteId: 'old-shen', anchors: ['沈云龙'], title: '暗盘策略班' },
    },
  };
  assert.equal(applyTeacherCoversToExisting(data), true);
  assert.equal(data.notes[0].cover, 'https://app.nankaitechschool.com/images/course-cover/shenyunlong.jpg');
  assert.deepEqual(data.notes[0].images, ['https://app.nankaitechschool.com/images/course-cover/shenyunlong.jpg']);
  assert.equal(data.notes[1].cover, 'https://app.nankaitechschool.com/images/course-cover/zhanglaoshi.jpg');
  assert.equal(data.liveTableRooms[1].cover, 'https://app.nankaitechschool.com/images/course-cover/shenyunlong.jpg');
  assert.equal(applyTeacherCoversToExisting(data), false);
});
