const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function install(app, bundle = path.resolve(__dirname, '..')) {
  app = fs.realpathSync(app);
  const files = ['src/course-policy.js', 'src/index.js', 'public/admin/index.html'];
  const originals = new Map();
  for (const file of files) {
    const target = path.join(app, file);
    if (fs.lstatSync(target).isSymbolicLink() || !fs.realpathSync(target).startsWith(app + path.sep)) throw Error('目标路径不安全，停止：' + file);
    originals.set(file, fs.readFileSync(target, 'utf8'));
  }
  for (const dep of ['db.js', 'trading-date.js', 'live-course.js']) {
    if (!fs.existsSync(path.join(app, 'src', dep))) throw Error('缺少依赖，停止：' + dep);
  }
  const route = fs.readFileSync(path.join(app, 'src/routes/admin.js'), 'utf8');
  if (!route.includes('dailyFreeTeacher') || !route.includes('ensureRotation')) throw Error('线上课程权限版本过旧，停止安装');
  let entry = originals.get('src/index.js');
  for (const method of ['start', 'stop']) {
    const hook = `require('./course-policy').${method}();`;
    if (entry.includes(hook)) continue;
    const anchor = `liveTableSync.${method}();`;
    if (!entry.includes(anchor)) throw Error('未找到服务生命周期，停止：' + method);
    entry = entry.replace(anchor, anchor + '\n  ' + hook);
  }
  const oldLabel = "每日轮换 · 今日${esc(n.dailyFreeTeacher || '待确定')}";
  const newLabel = "工作日随机 · ${n.dailyFreeTeacher ? '本期'+esc(n.dailyFreeTeacher) : '请完善老师名单'}";
  let admin = originals.get('public/admin/index.html');
  if (admin.includes(oldLabel)) admin = admin.replace(oldLabel, newLabel);
  else if (!admin.includes(newLabel)) throw Error('未找到免费老师显示位置，停止安装');
  const changes = [
    {file: 'src/course-policy.js', code: fs.readFileSync(path.join(bundle, 'src/course-policy.js'), 'utf8')},
    {file: 'src/index.js', code: entry},
    {file: 'public/admin/index.html', code: admin},
  ];
  for (const item of changes) {
    if (item.file.endsWith('.js')) new vm.Script(item.code, {filename: item.file});
    else for (const script of item.code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) if (script[1].trim()) new vm.Script(script[1]);
  }
  const changed = changes.filter(item => item.code !== originals.get(item.file));
  if (!changed.length) { console.log('免费课程轮换已是最新版本。'); return; }
  const backup = fs.mkdtempSync(path.join(app, 'backup-course-free.'));
  for (const item of changed) {
    const saved = path.join(backup, item.file);
    fs.mkdirSync(path.dirname(saved), {recursive: true});
    fs.copyFileSync(path.join(app, item.file), saved);
  }
  try {
    for (const item of changed) { fs.writeFileSync(path.join(app, item.file), item.code); fs.chmodSync(path.join(app, item.file), 0o644); }
  } catch (error) {
    for (const item of changed) fs.writeFileSync(path.join(app, item.file), originals.get(item.file));
    throw error;
  }
  console.log('免费课程规则安装完成。备份：' + backup);
  console.log('未改数据库、.env、课程链接或上传记录。服务重启后自动选定并保存免费老师；休息日保留上一交易日免费课程。');
}
module.exports = {install};
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
