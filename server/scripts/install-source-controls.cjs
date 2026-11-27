const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const files = [
  ['src/gold-finger-sync.js', ['15 * 60', 'logoutRejectedSession', 'friendlySourceError']],
  ['src/replay-media.js', ['getSourceCookie', 'isSourceLoginRequired', 'friendlySourceError']],
  ['src/dark-fund-ranking-sync.js', ['batchRateLimitedUntil', 'noteBatchFailure']],
  ['src/new-user-gold.js', ['darkFundTrialRemaining', 'goldExpire']],
  ['src/replay-schedule.js', ['replayFallback', 'LIVE_REPLAY_FALLBACK_HOURS']],
  ['src/live-table-sync.js', ['fetchLiveTableWindow', 'historyBoundary', 'friendlySourceError', 'note.liveDate === today(now)']],
  ['src/course-policy.js', ['courseFreeRotationHistory', 'visible!==false&&courseDate(n)===date']],
  ['src/gold-market.js', ['function snapshot()', 'return current();']],
  ['src/live-replay.js', ['isSourceSessionConflict', "state: 'queued'", 'unifiedState', 'processingDetail']],
  ['src/replay-filename.js', ['courseFileName', 'jobFileName'], true],
  ['src/index.js', ['goldFingerSync.stop()']],
  ['src/market-sync.js', ['tonghuaHotEnabled', 'calendarEnabled', 'moduleEnabled']],
  ['src/db.js', ['db.settings.tonghuaHotEnabled = false', 'db.settings.calendarEnabled = false']],
  ['src/util.js', ['tonghuaHotEnabled: raw.tonghuaHotEnabled === true', 'calendarEnabled: raw.calendarEnabled === true']],
  ['src/note-access.js', ['isPrivateDarkFundNote', "note.category === '暗盘'"]],
  ['src/routes/admin.js', ['同花热点更新开关必须为布尔值', 'tonghuaHotEnabled']],
  ['src/routes/public.js', ['if (reviewModeApplies(ctx, data)) return [];', 'if (reviewModeApplies(ctx, data)) {']],
  ['src/routes/app.js', ['reviewModeApplies(ctx, db.get())']],
  ['src/routes/payment.js', ['goldDarkFundAvailable']],
  ['src/routes/market.js', ["enabled('calendar')"]],
  ['src/routes/tonghua-hot.js', ["enabled('hot')"]],
  ['public/admin/index.html', ['settingTonghuaHotEnabled', 'settingCalendarEnabled']],
];

const prepared = files.map(([relative, markers, allowMissing = false]) => {
  const source = path.join(__dirname, '..', relative);
  const target = path.join(app, relative);
  if (!fs.existsSync(source)) throw new Error(`安装包缺少文件：${source}`);
  if (!allowMissing && !fs.existsSync(target)) throw new Error(`线上服务缺少文件：${target}`);
  if (relative.endsWith('.js')) {
    const check = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`语法检查失败：${relative}\n${check.stderr || check.stdout}`);
  }
  const next = fs.readFileSync(source);
  for (const marker of markers) {
    if (!next.includes(marker)) throw new Error(`${relative} 补丁不完整，缺少标记：${marker}`);
  }
  return { relative, source, target, next };
});

const suffix = crypto.randomBytes(4).toString('hex');
const backupDir = path.join(app, `backup-source-controls-${suffix}`);
fs.mkdirSync(backupDir, { recursive: true });

for (const file of prepared) {
  const backup = path.join(backupDir, file.relative);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  if (fs.existsSync(file.target)) fs.copyFileSync(file.target, backup);
  const temporary = `${file.target}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, file.next, { mode: 0o644 });
    try { fs.chownSync(temporary, 1001, 1001); } catch (_) {}
    fs.renameSync(temporary, file.target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

const envPath = path.join(app, '.env');
if (fs.existsSync(envPath)) {
  fs.copyFileSync(envPath, path.join(backupDir, '.env'));
  let env = fs.readFileSync(envPath, 'utf8');
  const line = 'GOLD_FINGER_SYNC_SCHEDULE=10:00,10:30,11:00,12:00,13:30,14:00,14:30,15:00';
  if (/^GOLD_FINGER_SYNC_SCHEDULE=.*$/m.test(env)) {
    env = env.replace(/^GOLD_FINGER_SYNC_SCHEDULE=.*$/m, line);
  } else {
    env = `${env.replace(/\s*$/, '')}\n${line}\n`;
  }
  fs.writeFileSync(envPath, env, { mode: 0o600 });
}

console.log('金手指定时、同花热点及潜伏日历开关已安装。');
console.log(`备份目录：${backupDir}`);
console.log('请执行：systemctl restart robot-api');
