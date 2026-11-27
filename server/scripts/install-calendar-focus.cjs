// Targeted update: pause three boards without touching caches or replay jobs.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
function install(app, bundle = path.resolve(__dirname, '..')) {
  const files = ['src/market-sync.js', 'src/routes/market.js'];
  for (const file of [...files, 'src/tonghua-hot.js', 'src/gold-finger-sync.js']) {
    if (!fs.existsSync(path.join(app, file))) throw Error('缺少原有市场模块，停止安装：' + file);
  }
  const changes = files.map(file => {
    const code = fs.readFileSync(path.join(bundle, file), 'utf8');
    new vm.Script(code, { filename: file });
    const target = path.join(app, file);
    return { file, code, target, old: fs.readFileSync(target, 'utf8') };
  }).filter(item => item.old !== item.code);
  if (!changes.length) { console.log('日历精细化服务端更新已安装。'); return; }
  const backup = fs.mkdtempSync(path.join(app, 'backup-calendar-focus.'));
  for (const item of changes) {
    const saved = path.join(backup, item.file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(item.target, saved);
  }
  try {
    for (const item of changes) {
      fs.writeFileSync(item.target, item.code);
      fs.chmodSync(item.target, 0o644);
    }
  } catch (error) {
    for (const item of changes) fs.writeFileSync(item.target, item.old);
    throw error;
  }
  console.log('已暂停市场梯队、异动监管、高风险避雷接口及同步。备份：' + backup);
  console.log('未修改数据库、缓存、.env、回放任务或上传文件。');
  console.log('等待当前视频任务完成后重启 robot-api；小程序需另行上传发布。');
}
module.exports = { install };
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
