const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const sessionDir = path.join(app, 'data', 'gold-finger-auth');
const files = [
  {
    relative: 'src/gold-finger-sync.js',
    markers: ['getSourceCookie', 'clearSourceSession', 'sourceLoginError', 'authSessions', 'loadAuthSessions', 'saveAuthSessions', 'logoutRejectedSession'],
  },
  {
    relative: 'src/replay-media.js',
    markers: ['getSourceCookie', 'authRetries', 'isSourceLoginRequired'],
  },
  {
    relative: 'src/index.js',
    markers: ['goldFingerSync.stop()'],
  },
  {
    relative: 'src/live-table-sync.js',
    markers: ['fetchLiveTableWindow', 'historyBoundary', 'LIVETABLE_HISTORY_LOOKBACK_DAYS'],
  },
];

const prepared = files.map((file) => {
  const source = path.join(__dirname, '..', file.relative);
  const target = path.join(app, file.relative);
  if (!fs.existsSync(source)) throw new Error(`安装包缺少文件：${source}`);
  if (!fs.existsSync(target)) throw new Error(`线上服务缺少文件：${target}`);

  const check = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' });
  if (check.status !== 0) throw new Error(`语法检查失败：${file.relative}\n${check.stderr || check.stdout}`);

  const next = fs.readFileSync(source);
  for (const marker of file.markers) {
    if (!next.includes(marker)) throw new Error(`${file.relative} 补丁不完整，缺少标记：${marker}`);
  }
  const current = fs.readFileSync(target);
  return { ...file, source, target, next, changed: !current.equals(next) };
});

if (!prepared.some((file) => file.changed)) {
  console.log('源站登录修复已是最新版本，无需替换。');
  process.exit(0);
}

const suffix = crypto.randomBytes(4).toString('hex');
const backupDir = path.join(app, `backup-course-source-auth-${suffix}`);
fs.mkdirSync(backupDir, { recursive: true });
fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
try {
  fs.chownSync(sessionDir, 1001, 1001);
  fs.chmodSync(sessionDir, 0o700);
} catch (error) {
  console.warn(`未能设置源站会话目录权限：${error.message}`);
}

for (const file of prepared.filter((item) => item.changed)) {
  const backup = path.join(backupDir, file.relative);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file.target, backup);

  const temporary = `${file.target}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, file.next, { mode: 0o644 });
    try {
      fs.chownSync(temporary, 1001, 1001);
    } catch (error) {
      console.warn(`未能设置 www 文件所有者：${file.relative}：${error.message}`);
    }
    fs.renameSync(temporary, file.target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

console.log('源站会话自恢复及直播课增量同步已安装。');
console.log(`原文件备份：${backupDir}`);
console.log('请执行：systemctl restart robot-api');
