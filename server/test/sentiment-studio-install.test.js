const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const server = path.resolve(__dirname, '..');
const installer = path.join(server, 'scripts/install-sentiment-studio-publish-20261215.cjs');

function createProductionLikeApp() {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'sentiment-studio-install-test-'));
  fs.mkdirSync(path.join(app, 'public/admin'), { recursive: true });
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  const indexJs = fs.readFileSync(path.join(server, 'src/index.js'), 'utf8')
    .replace(/\s*require\('\.\/sentiment-studio'\)\.register\(router\);/, '')
    .replace(/\s*\|\|\s*pathname\.startsWith\('\/api\/sentiment\/'\)/, '');
  const indexHtml = fs.readFileSync(path.join(server, 'public/admin/index.html'), 'utf8')
    .replaceAll('?v=20261214-publish', '?v=20261212-avatarfix1');
  fs.writeFileSync(path.join(app, 'src/index.js'), indexJs);
  fs.writeFileSync(path.join(app, 'public/admin/index.html'), indexHtml);
  return app;
}

function runInstaller(app) {
  return spawnSync(process.execPath, [installer, app], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SKIP_RESTART: '1',
      SKIP_CANVAS_INSTALL: '1',
      SENTIMENT_STUDIO_BACKUP_DIR: path.join(app, '.backup'),
    },
  });
}

test('情绪汇总发布补丁只更新 AI 自媒体文件并可重复安装', () => {
  const app = createProductionLikeApp();
  try {
    const first = runInstaller(app);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    assert.match(first.stdout, /TOKEN_SCAN=PASS/);

    const indexJs = fs.readFileSync(path.join(app, 'src/index.js'), 'utf8');
    assert.match(indexJs, /require\('\.\/sentiment-studio'\)\.register\(router\);/);
    assert.match(indexJs, /pathname\.startsWith\('\/api\/sentiment\/'\)/);

    const indexHtml = fs.readFileSync(path.join(app, 'public/admin/index.html'), 'utf8');
    for (const name of ['ladder.js', 'sentiment-summary-layout.js', 'sentiment-summary-templates.js', 'sentiment-summary.js']) {
      assert.match(indexHtml, new RegExp(`/admin/${name.replace('.', '\\.')}\\?v=20261214-publish`));
    }
    assert.doesNotMatch(indexHtml, /sentiment-summary\.js\?v=20261212-avatarfix1/);

    const adminScript = fs.readFileSync(path.join(app, 'public/admin/sentiment-summary.js'), 'utf8');
    assert.match(adminScript, /发布到小程序/);
    assert.match(adminScript, /撤回当前发布/);
    assert.match(adminScript, /sentimentPublication/);
    assert.ok(fs.existsSync(path.join(app, 'src/sentiment-studio.js')));
    assert.ok(fs.existsSync(path.join(app, 'src/sentiment-render.js')));
    assert.ok(fs.existsSync(path.join(app, 'public/admin/assets/sentiment-game.jpg')));

    const second = runInstaller(app);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(
      fs.readFileSync(path.join(app, 'public/admin/index.html'), 'utf8').match(/sentiment-summary\.js\?v=20261214-publish/g).length,
      1,
    );
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});

test('无法定位后台入口时安装器停止且不写入业务文件', () => {
  const app = createProductionLikeApp();
  try {
    const indexFile = path.join(app, 'public/admin/index.html');
    fs.writeFileSync(indexFile, fs.readFileSync(indexFile, 'utf8').replace('/admin/ladder.js', '/admin/missing-ladder.js'));
    const result = runInstaller(app);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /无法定位后台 ladder\.js 脚本入口/);
    assert.equal(fs.existsSync(path.join(app, 'src/sentiment-studio.js')), false);
  } finally {
    fs.rmSync(app, { recursive: true, force: true });
  }
});
