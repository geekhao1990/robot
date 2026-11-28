const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = '/www/wwwroot/app.nankaitechschool.com';
const target = path.join(app, 'src/notifications.js');
const source = fs.readFileSync(path.join(__dirname, '../src/notifications.js'), 'utf8');
new vm.Script(source);
if (!fs.existsSync(target)) throw new Error('未找到现有通知模块，未安装');
const backup = fs.mkdtempSync(path.join(app, 'backup-message-refresh.'));
fs.copyFileSync(target, path.join(backup, 'notifications.js'));
try {
  fs.writeFileSync(target, source);
  fs.chmodSync(target, 0o644);
} catch (error) {
  fs.copyFileSync(path.join(backup, 'notifications.js'), target);
  throw error;
}
console.log('通知文案已更新；历史消息不删除，未读状态不修改。备份：' + backup);
console.log('未重启。消息页样式和图标需另行上传发布小程序。');
