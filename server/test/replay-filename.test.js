const test = require('node:test');
const assert = require('node:assert/strict');
const { courseFileName, jobFileName } = require('../src/replay-filename');
test('课程中文标题用作文件名，清理路径字符，保留日期且不重复追加', () => {
  assert.equal(courseFileName({title:'【投研会】课程-2026-11-12 19:00', liveStartTime:'2026-11-12 19:00'}), '【投研会】课程-2026-11-12 19：00.mp4');
  assert.equal(courseFileName({title:'../课程\\标题?\n一', liveStartTime:'2026-11-12 19:00'}), '课程 标题 一.mp4');
  const name = courseFileName({title:'中文课程'.repeat(100)});
  assert.ok(Buffer.byteLength(name) <= 184);
});
test('兼容旧任务文件名，不能通过持久化文件名越出课程目录', () => {
  assert.equal(jobFileName({room:'123'}), 'course-123.mp4');
  assert.equal(jobFileName({room:'123',mediaFileName:'中文课.mp4'}), '中文课.mp4');
  for (const name of ['../a.mp4','a\\b.mp4','.mp4','a.txt','x\n.mp4']) assert.throws(() => jobFileName({room:'123',mediaFileName:name}));
});
