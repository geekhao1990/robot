// Surgical static-page repair: no backend restart or database changes.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function repair(html) {
  let next = html.replace(/src="(?:\.\/)?tutorials\.js(?:\?[^"\r\n]*)?"/g, 'src="/admin/tutorials.js?v=20261114"');
  if (!/src="\/admin\/tutorials\.js(?:\?[^"\r\n]*)?"/.test(next)) throw Error('未找到教程脚本引用，停止修改');
  if (!next.includes('id="adminLoginButton"')) {
    const old = '<button onclick="doLogin()">登 录</button>';
    if (next.split(old).length !== 2 || next.split('// 自动登录').length !== 2) throw Error('登录页面版本不匹配，停止修改');
    next = next.replace(old, '<button id="adminLoginButton" disabled>加载中…</button>');
    next = next.replace('// 自动登录', "const adminLoginButton = document.getElementById('adminLoginButton');\nadminLoginButton.onclick = doLogin;\nadminLoginButton.disabled = false;\nadminLoginButton.textContent = '登 录';\n// 自动登录");
  }
  for (const m of next.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) if (m[1].trim()) new vm.Script(m[1]);
  return next;
}
function install(app) {
  const target = path.join(app, 'public/admin/index.html');
  if (fs.lstatSync(target).isSymbolicLink()) throw Error('目标是软链接，停止修改');
  const js = fs.readFileSync(path.join(app, 'public/admin/tutorials.js'), 'utf8');
  new vm.Script(js);
  const old = fs.readFileSync(target, 'utf8'), next = repair(old);
  if (next === old) { console.log('后台入口已修复，无需重复修改。'); return; }
  const backup = fs.mkdtempSync(path.join(app, 'backup-admin-entry.'));
  fs.copyFileSync(target, path.join(backup, 'index.html'));
  try { fs.writeFileSync(target, next); } catch (error) { fs.writeFileSync(target, old); throw error; }
  console.log('后台入口已修复，备份：' + backup);
  console.log('只修改后台 HTML，无需重启服务。请 Ctrl+F5 刷新后台。');
}
module.exports = { repair, install };
if (require.main === module) install('/www/wwwroot/app.nankaitechschool.com');
