// Install only tutorial management, preserving other deployed changes.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
function insertOnce(source, anchor, added, marker) {
  if (source.includes(marker)) return source;
  if (source.split(anchor).length !== 2) throw Error('版本不匹配，未修改任何文件：' + anchor);
  return source.replace(anchor, anchor + added);
}
function install(app, bundle = path.resolve(__dirname, '..')) {
  const route = "require('./routes/tutorials')(router, HttpError);";
  const index = fs.readFileSync(path.join(app, 'src/index.js'), 'utf8');
  const admin = fs.readFileSync(path.join(app, 'public/admin/index.html'), 'utf8');
  const nextIndex = insertOnce(index, "require('./routes/admin')(router, HttpError);", '\n' + route, route);
  const notesNav = '<div class="nav-item" data-view="notes" onclick="switchView(\'notes\')">📝 笔记管理</div>';
  const nav = '<div class="nav-item" data-view="tutorials" onclick="switchView(\'tutorials\')">▶ 使用教程</div>';
  let nextAdmin = insertOnce(admin, notesNav, '\n      ' + nav, 'data-view="tutorials"');
  nextAdmin = insertOnce(nextAdmin, "if (v === 'notes') renderNotes();", "\n  if (v === 'tutorials') { document.getElementById('viewTitle').textContent = '使用教程'; renderTutorials(); }", "if (v === 'tutorials')");
  // /admin 和 /admin/ 都受支持，不能使用相对资源地址。
  nextAdmin = nextAdmin.replace(/src="(?:\.\/)?tutorials\.js(?:\?[^"\r\n]*)?"/g, 'src="/admin/tutorials.js?v=20261114"');
  if (!/src="\/admin\/tutorials\.js(?:\?[^"\r\n]*)?"/.test(nextAdmin)) {
    if (nextAdmin.split('</body>').length !== 2) throw Error('后台页面结构不匹配，未修改任何文件');
    nextAdmin = nextAdmin.replace('</body>', '<script src="/admin/tutorials.js?v=20261114"></script>\n</body>');
  }
  const contents = [
    ['src/index.js', nextIndex], ['public/admin/index.html', nextAdmin],
    ...['src/routes/tutorials.js', 'public/admin/tutorials.js'].map(file => [file, fs.readFileSync(path.join(bundle, file), 'utf8')]),
  ];
  for (const [file, code] of contents) {
    if (file.endsWith('.js')) new vm.Script(code, { filename: file });
    else for (const match of code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(match[1]);
  }
  const changes = contents.map(([file, code]) => {
    const target = path.join(app, file);
    const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    return { file, code, target, old };
  }).filter(v => v.old !== v.code);
  if (!changes.length) { console.log('使用教程管理已安装，无需重复更新。'); return; }
  const backup = fs.mkdtempSync(path.join(app, 'backup-tutorials-admin.'));
  for (const item of changes) if (item.old !== null) {
    const saved = path.join(backup, item.file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(item.target, saved);
  }
  try {
    for (const item of changes) {
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      fs.writeFileSync(item.target, item.code, { mode: 0o644 });
    }
  } catch (error) {
    for (const item of changes) {
      if (item.old === null) { if (fs.existsSync(item.target)) fs.unlinkSync(item.target); }
      else fs.writeFileSync(item.target, item.old);
    }
    throw error;
  }
  console.log('已安装使用教程管理。备份：' + backup);
  console.log('未修改数据库、.env 或任务开关；等待当前视频任务完成后重启 robot-api。');
  console.log('刷新后台后在左侧“笔记管理”下面进入“使用教程”。小程序需上传新版。');
}
module.exports = { install };
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
