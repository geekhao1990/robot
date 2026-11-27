const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
test('定点部署保留线上入口其他改动和配置，可重复安装', () => {
  const root = '/www/wwwroot/app.nankaitechschool.com';
  const bundle = '/bundle';
  const memory = new Map();
  const entry = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8')
    .replace(/^.*require\('\.\/routes\/(?:market|tonghua-hot)'\).*\r?\n/gm, '')
    .replace(/^.*require\('\.\/market-sync'\).*\r?\n/gm, '') + '\n// production custom marker\n';
  memory.set(root + '/src/index.js', entry);
  memory.set(root + '/src/gold-finger-sync.js', '');
  memory.set(root + '/.env', 'unchanged');
  for (const file of ['src/market-sync.js', 'src/tonghua-hot.js', 'src/routes/market.js', 'src/routes/tonghua-hot.js', 'public/web/hot-rank.html', 'public/web/hot-rank.js']) memory.set(bundle + '/' + file, fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  let backups = 0;
  const fakeFs = {
    existsSync: key => memory.has(key),
    readFileSync: key => { if (!memory.has(key)) throw new Error('missing ' + key); return memory.get(key); },
    writeFileSync: (key, value) => memory.set(key, value),
    copyFileSync: (a, b) => memory.set(b, memory.get(a)),
    mkdirSync() {}, chmodSync() {}, mkdtempSync: prefix => prefix + (++backups),
  };
  const run = () => vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../scripts/install-market-boards.cjs'), 'utf8'), { __dirname: '/bundle/scripts', console: { log() {}, error() {} }, require: id => ({ fs: fakeFs, path: path.posix, vm })[id] });
  run(); run();
  const result = memory.get(root + '/src/index.js');
  assert.ok(result.includes('// production custom marker'));
  assert.equal((result.match(/require\('\.\/routes\/market'\)/g) || []).length, 1);
  assert.equal((result.match(/require\('\.\/market-sync'\)\.start/g) || []).length, 1);
  assert.match(result, /await require\('\.\/market-sync'\)\.stop/);
  assert.equal(memory.get(root + '/.env'), 'unchanged');
});
