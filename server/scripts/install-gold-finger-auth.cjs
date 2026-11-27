const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const source = path.join(__dirname, '..', 'src', 'gold-finger-sync.js');
const target = path.join(app, 'src', 'gold-finger-sync.js');

if (!fs.existsSync(source)) throw new Error(`安装包缺少文件：${source}`);
if (!fs.existsSync(target)) throw new Error(`线上服务缺少文件：${target}`);

const check = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' });
if (check.status !== 0) throw new Error(`语法检查失败：${check.stderr || check.stdout}`);

const next = fs.readFileSync(source);
const requiredMarkers = ['sourceLoginError', 'authSessions', 'getAuthSession'];
for (const marker of requiredMarkers) {
  if (!next.includes(marker)) throw new Error(`补丁内容不完整，缺少标记：${marker}`);
}

const current = fs.readFileSync(target);
if (current.equals(next)) {
  console.log('金手指认证模块已是最新版本，无需替换。');
  process.exit(0);
}

const suffix = crypto.randomBytes(4).toString('hex');
const backupDir = path.join(app, `backup-gold-finger-auth-${suffix}`);
const backupFile = path.join(backupDir, 'gold-finger-sync.js');
fs.mkdirSync(backupDir, { recursive: true });
fs.copyFileSync(target, backupFile);

const temporary = `${target}.tmp-${process.pid}`;
try {
  fs.writeFileSync(temporary, next, { mode: 0o644 });
  try {
    fs.chownSync(temporary, 1001, 1001);
  } catch (error) {
    console.warn(`未能设置 www 文件所有者：${error.message}`);
  }
  fs.renameSync(temporary, target);
} finally {
  if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
}

console.log('金手指登录修复已安装。');
console.log(`原文件备份：${backupFile}`);
console.log('请执行：systemctl restart robot-api');
