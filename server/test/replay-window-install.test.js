const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { install } = require('../scripts/install-replay-window.cjs');
test('时间窗补丁保留其他线上代码，可重复执行；版本不匹配时不写入', t => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-window-test-'));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  const files = {
    'src/replay-schedule.js': 'const custom = true; function allowed(minutes) { return minutes >= 900 || minutes <= 660; }',
    'src/live-table-sync.js': "const custom = true; const data = { endTime: '次日11:00' };",
    'public/admin/index.html': '<p>自定义内容 自动入队：15:00—次日11:00</p>',
  };
  for (const [file, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.writeFileSync(path.join(app, file), value);
  }
  const admin = path.join(app, 'public/admin/index.html');
  fs.writeFileSync(admin, '未知版本');
  assert.throws(() => install(app), /版本不匹配/);
  assert.equal(fs.readFileSync(path.join(app, 'src/replay-schedule.js'), 'utf8'), files['src/replay-schedule.js']);
  fs.writeFileSync(admin, files['public/admin/index.html']);
  install(app);
  const result = fs.readFileSync(admin, 'utf8');
  assert.equal(result, '<p>自定义内容 自动入队：15:00—次日13:00</p>');
  assert.match(fs.readFileSync(path.join(app, 'src/replay-schedule.js'), 'utf8'), /const custom = true;.*<= 780/);
  install(app);
  assert.equal(fs.readFileSync(admin, 'utf8'), result);
});
