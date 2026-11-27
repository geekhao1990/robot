const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const source = path.join(__dirname, '..', 'src', 'dark-fund-close.js');
const target = path.join(app, 'src', 'dark-fund-close.js');
const sessionDir = path.join(app, 'data', 'dark-fund-close');

if (!fs.existsSync(source)) throw new Error(`安装包缺少文件：${source}`);
if (!fs.existsSync(target)) throw new Error(`线上服务缺少文件：${target}`);

const check = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' });
if (check.status !== 0) throw new Error(`语法检查失败：${check.stderr || check.stdout}`);

const next = fs.readFileSync(source);
for (const marker of ['closeSessionFile', 'saveCloseSession', 'rateLimitedError', 'closeLoginBlockedUntil']) {
  if (!next.includes(marker)) throw new Error(`补丁内容不完整，缺少标记：${marker}`);
}

const suffix = crypto.randomBytes(4).toString('hex');
const backupDir = path.join(app, `backup-dark-fund-session-${suffix}`);
fs.mkdirSync(backupDir, { recursive: true });
fs.copyFileSync(target, path.join(backupDir, 'dark-fund-close.js'));

if (!fs.readFileSync(target).equals(next)) {
  const temporary = `${target}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, next, { mode: 0o644 });
    try { fs.chownSync(temporary, 1001, 1001); } catch (_) {}
    fs.renameSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
try {
  fs.chownSync(sessionDir, 1001, 1001);
  fs.chmodSync(sessionDir, 0o700);
} catch (error) {
  console.warn(`未能设置普通查询会话目录权限：${error.message}`);
}

console.log('普通查询持久会话及429冷却已安装。');
console.log(`备份目录：${backupDir}`);
console.log('请执行：systemctl restart robot-api');
