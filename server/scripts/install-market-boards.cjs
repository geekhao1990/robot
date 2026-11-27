#!/usr/bin/env node
// Targeted deployment: never replace the complete production index.js or .env.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const bundle = path.resolve(__dirname, '..');
const app = '/www/wwwroot/app.nankaitechschool.com';
const files = ['src/market-sync.js', 'src/tonghua-hot.js', 'src/routes/market.js', 'src/routes/tonghua-hot.js', 'public/web/hot-rank.html', 'public/web/hot-rank.js'];
const indexPath = path.join(app, 'src/index.js');
if (!fs.existsSync(path.join(app, 'src/gold-finger-sync.js'))) throw new Error('未找到原有金手指同步模块，停止安装');
const originals = new Map();
const updates = new Map();
for (const file of files) {
  const source = fs.readFileSync(path.join(bundle, file), 'utf8');
  if (file.endsWith('.js')) new vm.Script(source, { filename: file });
  updates.set(file, source);
}
let index = fs.readFileSync(indexPath, 'utf8');
function addAfter(anchor, addition) {
  if (index.includes(addition)) return;
  if (!index.includes(anchor)) throw new Error('未找到部署锚点：' + anchor);
  index = index.replace(anchor, anchor + '\n' + addition);
}
addAfter("require('./routes/stocks')(router, HttpError);", "require('./routes/tonghua-hot')(router, HttpError);");
addAfter("require('./routes/tonghua-hot')(router, HttpError);", "require('./routes/market')(router, HttpError);");
addAfter('goldFingerSync.start();', "      require('./market-sync').start();");
if (index.includes("require('./market-sync').stop();") && !index.includes("await require('./market-sync').stop();")) {
  index = index.replace("require('./market-sync').stop();", "await require('./market-sync').stop();");
} else {
  addAfter('goldFingerSync.stop();', "  await require('./market-sync').stop();");
}
new vm.Script(index, { filename: 'index.js' });
updates.set('src/index.js', index);
const backup = fs.mkdtempSync(path.join(app, 'backup-market-boards.'));
for (const [file] of updates) {
  const target = path.join(app, file);
  if (fs.existsSync(target)) {
    originals.set(file, fs.readFileSync(target));
    const saved = path.join(backup, file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(target, saved);
  }
}
try {
  for (const [file, source] of updates) {
    const target = path.join(app, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source, { mode: 0o644 });
    fs.chmodSync(target, 0o644);
  }
} catch (error) {
  for (const [file, bytes] of originals) fs.writeFileSync(path.join(app, file), bytes);
  console.error('安装失败，原有文件已恢复。备份：' + backup);
  throw error;
}
console.log('市场板块代码安装完成。备份：' + backup);
console.log('未修改 .env、数据库、上传目录；未重启服务。');
console.log('确认当前回放上传已结束后执行：systemctl restart robot-api');
console.log('小程序还需在微信开发者工具中上传发布。');
