const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const FILES = ['src/membership.js', 'src/db.js', 'src/util.js', 'src/payment-orders.js',
  'src/routes/admin.js', 'src/routes/dark-fund-payment.js', 'public/admin/index.html'];

function install(app, bundle = path.resolve(__dirname, '..')) {
  app = fs.realpathSync(app);
  if (!fs.existsSync(path.join(app, 'src/index.js'))) throw Error('未找到服务目录，未修改文件');
  const entries = FILES.map(file => {
    const target = path.join(app, file), source = path.join(bundle, file);
    const parent = fs.realpathSync(path.dirname(target));
    if (!parent.startsWith(app + path.sep) || fs.lstatSync(target).isSymbolicLink()) throw Error('目标路径不安全：' + file);
    const code = fs.readFileSync(source, 'utf8'), old = fs.readFileSync(target);
    if (file.endsWith('.js')) {
      new vm.Script(code, { filename: file });
      for (const m of code.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
        const rel = path.relative(bundle, path.resolve(bundle, path.dirname(file), m[1]));
        if (![rel, rel + '.js', path.join(rel, 'index.js')].some(p =>
          FILES.includes(p.replaceAll('\\', '/')) || fs.existsSync(path.join(app, p)))) throw Error('缺少依赖：' + rel);
      }
    } else {
      for (const m of code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) if (m[1].trim()) new vm.Script(m[1], { filename: file });
    }
    return { file, target, code, old, mode: fs.statSync(target).mode };
  });
  const currentDb = entries.find(e => e.file === 'src/db.js').old.toString('utf8');
  if (!currentDb.includes('hydrateNormalizedState') || !currentDb.includes('goldQuotaGiftMigrated')) throw Error('数据库代码版本不兼容，未修改文件');
  const changed = entries.filter(e => e.old.toString('utf8') !== e.code);
  if (!changed.length) { console.log('会员联动代码已是最新版本，无需重复安装'); return; }
  const backup = fs.mkdtempSync(path.join(app, 'backup-membership-link.'));
  for (const e of changed) {
    const dest = path.join(backup, e.file);
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, e.old);
  }
  try {
    for (const e of changed) { fs.writeFileSync(e.target, e.code); fs.chmodSync(e.target, e.mode); }
  } catch (error) {
    for (const e of changed) { fs.writeFileSync(e.target, e.old); fs.chmodSync(e.target, e.mode); }
    throw error;
  }
  console.log('会员联动安装完成，代码备份：' + backup);
  console.log('未修改 .env、授权或上传记录，未重启服务。金手指免费开放，不再附赠或补齐金手指期限。');
  console.log('请在上传任务空闲时重启 robot-api，刷新后台用户管理。小程序购买文案需另行编译发布。');
}
module.exports = { install, FILES };
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
