const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { repair } = require('../scripts/fix-admin-entry.cjs');
test('admin script paths work with and without the trailing slash', () => {
  const html = fs.readFileSync(require.resolve('../public/admin/index.html'), 'utf8');
  for (const base of ['https://example.test/admin', 'https://example.test/admin/']) {
    for (const m of html.matchAll(/<script\b[^>]*src="([^"]+)"/g)) {
      assert(new URL(m[1], base).pathname.startsWith('/admin/'));
    }
  }
  assert.match(html, /id="adminLoginButton" disabled/);
  assert.match(html, /adminLoginButton.onclick = doLogin;[\s\S]*adminLoginButton.disabled = false/);
});
test('hotfix repairs old markup once without replacing unrelated changes', () => {
  const old = '<!-- keep live settings --><button onclick="doLogin()">登 录</button><script>function doLogin() {}\n// 自动登录\n</script><script src="tutorials.js?v=20261113"></script>';
  const next = repair(old);
  assert.match(next, /keep live settings/);
  assert.match(next, /src="\/admin\/tutorials.js\?v=20261114"/);
  assert.match(next, /id="adminLoginButton" disabled/);
  assert.equal(repair(next), next);
  assert.throws(() => repair(old.replace('// 自动登录', '// different')), /版本不匹配/);
  assert.throws(() => repair(old.replace('function doLogin() {}', 'function doLogin( {')), SyntaxError);
});

test('慢封面和旧菜单响应不会盖住最后打开的页面', async () => {
  const vm = require('node:vm');
  const html = fs.readFileSync(require.resolve('../public/admin/index.html'), 'utf8');
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].find(match => match[1].includes('function switchView('))[1];
  const pending = [];
  const image = { src: '/slow-cover', removeAttribute(name) { delete this[name]; } };
  const content = { querySelectorAll: () => image.src ? [image] : [] };
  const nodes = {content, viewTitle:{}, adminLoginButton:{}};
  const ctx = vm.createContext({
    AbortController, clearTimeout, setTimeout,
    localStorage: { getItem: () => '' },
    document: { getElementById: id => nodes[id], querySelectorAll: () => [] },
    fetch: (url, opts) => new Promise((resolve, reject) => {
      pending.push({url, opts, reject, finish(data) { resolve({ok:true, json: async () => data}); }});
    }),
  });
  vm.runInContext(script, ctx);
  const run = code => vm.runInContext(code, ctx);
  run("switchView('users')");
  const save = run("api('/api/admin/notes/n1', {method:'PUT', body:'{}'})");
  run("switchView('logs')");
  run("switchView('users')");
  const [oldUsers, write, oldLogs, currentUsers] = pending;
  assert.equal(image.src, undefined);
  assert.equal(oldUsers.opts.signal.aborted, true);
  assert.equal(oldLogs.opts.signal.aborted, true);
  assert.equal(currentUsers.opts.signal.aborted, false);
  assert.equal(write.opts.signal, undefined);
  currentUsers.finish([]);
  await new Promise(setImmediate);
  assert.match(content.innerHTML, /id="userSearch"/);
  oldUsers.finish([{id:'stale-user'}]);
  oldLogs.reject(new Error('old request failed'));
  write.finish({saved:true});
  assert.equal((await save).saved, true);
  await new Promise(setImmediate);
  assert.equal(run('_users.length'), 0);
  assert.match(content.innerHTML, /id="userSearch"/);
  assert.doesNotMatch(content.textContent, /old request failed/);
});
