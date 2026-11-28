// Targeted schedule update: preserve all other deployed code and data.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
function install(app) {
  const rules = [
    ['src/replay-schedule.js', 'minutes >= 900 || minutes <= 660', 'minutes >= 900 || minutes <= 780'],
    ['src/live-table-sync.js', "endTime: '次日11:00'", "endTime: '次日13:00'"],
    ['public/admin/index.html', '自动入队：15:00—次日11:00', '自动入队：15:00—次日13:00'],
  ];
  const changes = [];
  for (const [file, before, after] of rules) {
    const target = path.join(app, file);
    const original = fs.readFileSync(target, 'utf8');
    const count = original.split(before).length - 1;
    if (!count && original.includes(after)) continue;
    if (count !== 1) throw new Error('版本不匹配，未修改任何文件：' + file);
    const updated = original.replace(before, after);
    if (file.endsWith('.js')) new vm.Script(updated, { filename: file });
    changes.push({ file, target, original, updated });
  }
  if (!changes.length) return console.log('已是15:00—次日13:00，无需重复修改。');
  const backup = fs.mkdtempSync(path.join(app, 'backup-replay-window.'));
  for (const change of changes) {
    const saved = path.join(backup, change.file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(change.target, saved);
  }
  try {
    for (const change of changes) fs.writeFileSync(change.target, change.updated);
  } catch (error) {
    for (const change of changes) fs.writeFileSync(change.target, change.original);
    throw error;
  }
  console.log('课表同步和自动入队已改为15:00—次日13:00。备份：' + backup);
  console.log('未修改数据库、授权或任务开关。等待当前上传完成后重启robot-api生效。');
}
module.exports = { install };
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
