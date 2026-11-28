const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const files = [
  ['src/dark-fund-close.js', ['saveCloseSession', 'rateLimitedError', 'closeLoginBlockedUntil']],
  ['src/payment-orders.js', ["amount: 10, quota: 1", '历史商品只用于查询和结算旧订单']],
  ['src/routes/dark-fund-payment.js', ['PRODUCTS.dark_fund_week, PRODUCTS.dark_fund_month']],
  ['src/dark-fund-ranking.js', ['shouldStop', 'RANKING_STOPPED']],
  ['src/dark-fund-ranking-sync.js', ['darkFundRankingEnabled', 'lastStoppedAt']],
  ['src/db.js', ['db.settings.darkFundRankingEnabled = false']],
  ['src/util.js', ['darkFundRankingEnabled: raw.darkFundRankingEnabled === true']],
  ['src/routes/payment.js', ["暗盘榜已关闭"]],
  ['src/routes/public.js', ['const darkNotes = sorted.filter(isDarkFundNote)']],
  ['src/routes/admin.js', ['dark-fund-ranking/enabled', 'darkFundRankingEnabled']],
  ['public/admin/index.html', ['settingDarkFundRankingEnabled', 'setDarkFundRankingEnabled']],
  ['public/web/dark-funds.js', ['单次0.1元']],
];

const prepared = files.map(([relative, markers]) => {
  const source = path.join(__dirname, '..', relative);
  const target = path.join(app, relative);
  if (!fs.existsSync(source)) throw new Error(`安装包缺少文件：${source}`);
  if (!fs.existsSync(target)) throw new Error(`线上服务缺少文件：${target}`);
  if (relative.endsWith('.js')) {
    const check = spawnSync(process.execPath, ['--check', source], { encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`语法检查失败：${relative}\n${check.stderr || check.stdout}`);
  }
  const next = fs.readFileSync(source);
  for (const marker of markers) {
    if (!next.includes(marker)) throw new Error(`${relative} 补丁不完整，缺少标记：${marker}`);
  }
  return { relative, target, next };
});

const suffix = crypto.randomBytes(4).toString('hex');
const backupDir = path.join(app, `backup-dark-fund-controls-${suffix}`);
fs.mkdirSync(backupDir, { recursive: true });
for (const file of prepared) {
  const backup = path.join(backupDir, file.relative);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file.target, backup);
  const temporary = `${file.target}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, file.next, { mode: 0o644 });
    try { fs.chownSync(temporary, 1001, 1001); } catch (_) {}
    fs.renameSync(temporary, file.target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

const sessionDir = path.join(app, 'data', 'dark-fund-close');
fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
try {
  fs.chownSync(sessionDir, 1001, 1001);
  fs.chmodSync(sessionDir, 0o700);
} catch (_) {}

console.log('暗盘榜开关、普通查询持久会话和429冷却已安装。');
console.log(`备份目录：${backupDir}`);
console.log('请执行：systemctl restart robot-api');

(async () => {
  try {
    const envFile = path.join(app, '.env');
    if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envFile);
    const db = require(path.join(app, 'src', 'db.js'));
    await db.load();
    db.get().settings ||= {};
    db.get().settings.darkFundRankingEnabled = false;
    await db.save();
    await db.close();
    console.log('生产数据库中的暗盘榜开关已设为关闭。');
  } catch (error) {
    console.warn(`未能直接更新数据库开关，重启后请在功能设置中确认关闭：${error.message}`);
  }
})();
