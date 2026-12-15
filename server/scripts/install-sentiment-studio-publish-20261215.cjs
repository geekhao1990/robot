#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SOURCE = path.resolve(__dirname, '..');
const APP = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const STAMP = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const BACKUP = process.env.SENTIMENT_STUDIO_BACKUP_DIR
  ? path.resolve(process.env.SENTIMENT_STUDIO_BACKUP_DIR)
  : path.join('/tmp', `sentiment-studio-publish-${STAMP}`);

const FRONTEND_VERSION = '20261214-publish';
const REPLACE_FILES = [
  'public/admin/sentiment-summary.js',
  'public/admin/sentiment-summary-layout.js',
  'public/admin/sentiment-summary-templates.js',
  'public/admin/assets/sentiment-classic.jpg',
  'public/admin/assets/sentiment-cyber.jpg',
  'public/admin/assets/sentiment-tabloid.jpg',
  'public/admin/assets/sentiment-game.jpg',
  'src/sentiment-studio.js',
  'src/sentiment-render.js',
];
const SHARED_FILES = [
  'public/admin/index.html',
  'src/index.js',
];
const CANVAS_VERSION = '1.2.1';

let changed = false;
let restarted = false;
let backupEntries = [];

function fail(message) {
  throw new Error(message);
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function lineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function requireFile(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`缺少文件：${file}`);
}

function checkJs(code, label) {
  const file = path.join(os.tmpdir(), `sentiment-studio-check-${process.pid}-${Math.random().toString(16).slice(2)}.js`);
  fs.writeFileSync(file, code, { mode: 0o600 });
  try {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) fail(`${label} 语法检查失败：${result.stderr || result.stdout}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

function scanForTokens() {
  const patterns = [
    /\bsk-[A-Za-z0-9_-]{20,}\b/,
    /(?:api[_-]?key|secret[_-]?key)\s*[:=]\s*['"][^'"]{16,}['"]/i,
  ];
  for (const relative of REPLACE_FILES) {
    if (!relative.endsWith('.js')) continue;
    const content = read(path.join(SOURCE, relative));
    if (patterns.some(pattern => pattern.test(content))) {
      fail(`发现疑似 Token，停止安装：${relative}`);
    }
  }
  console.log('TOKEN_SCAN=PASS');
}

function patchIndexJs(source) {
  const eol = lineEnding(source);
  let next = source;
  const register = "require('./sentiment-studio').register(router);";
  if (!next.includes(register)) {
    const anchor = "require('./routes/ladder')(router, HttpError);";
    if (!next.includes(anchor)) fail('无法定位后端 ladder 路由注册位置');
    next = next.replace(anchor, `${anchor}${eol}${register}`);
  }
  if (!next.includes("pathname.startsWith('/api/sentiment/')")) {
    const limitPattern = /^([ \t]*if \(pathname\.startsWith\('\/api\/admin\/ladder\/'\))\) \{$/m;
    const match = next.match(limitPattern);
    if (!match) fail('无法定位请求体大小限制条件');
    next = next.replace(limitPattern, "$1 || pathname.startsWith('/api/sentiment/')) {");
  }
  checkJs(next, 'src/index.js');
  return next;
}

function patchIndexHtml(source) {
  const eol = lineEnding(source);
  let next = source;
  const scriptNames = [
    'sentiment-summary-layout.js',
    'sentiment-summary-templates.js',
    'sentiment-summary.js',
  ];
  for (const name of scriptNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    next = next.replace(
      new RegExp(`^[ \\t]*<script src="/admin/${escaped}(?:\\?[^"]*)?"><\\/script>[ \\t]*(?:\\r?\\n)?`, 'gm'),
      '',
    );
  }
  const ladderPattern = /^([ \t]*)<script src="\/admin\/ladder\.js(?:\?[^"]*)?"><\/script>[ \t]*$/m;
  const ladderMatch = next.match(ladderPattern);
  if (!ladderMatch) fail('无法定位后台 ladder.js 脚本入口');
  const indent = ladderMatch[1];
  const tags = [
    `<script src="/admin/ladder.js?v=${FRONTEND_VERSION}"></script>`,
    ...scriptNames.map(name => `<script src="/admin/${name}?v=${FRONTEND_VERSION}"></script>`),
  ];
  next = next.replace(ladderPattern, tags.map(tag => `${indent}${tag}`).join(eol));

  if (!next.includes('TITLES.sentimentSummary')) {
    const titlePattern = /^([ \t]*TITLES\.ladder\s*=\s*[^;]+;[ \t]*)$/m;
    const titleMatch = next.match(titlePattern);
    if (!titleMatch) fail('无法定位后台 AI 自媒体标题入口');
    next = next.replace(titlePattern, `${titleMatch[0]}${eol}TITLES.sentimentSummary = 'AI自媒体 / 情绪汇总图生成';`);
  }
  const viewPattern = /^([ \t]*const activeView\s*=\s*\[)(.*?)(\]\.includes\(v\).*)$/m;
  const viewMatch = next.match(viewPattern);
  if (!viewMatch) fail('无法定位后台 activeView');
  if (!viewMatch[2].includes("'sentimentSummary'")) {
    let items = viewMatch[2];
    items = items.includes("'ladder',")
      ? items.replace("'ladder',", "'ladder','sentimentSummary',")
      : `'sentimentSummary',${items}`;
    next = next.replace(viewPattern, `${viewMatch[1]}${items}${viewMatch[3]}`);
  }
  if (!next.includes("if (v === 'sentimentSummary') renderSentimentSummary();")) {
    const ladderRender = /^([ \t]*if \(v === 'ladder'\) renderLadder\(\);?[ \t]*)$/m;
    const renderMatch = next.match(ladderRender);
    if (!renderMatch) fail('无法定位后台情绪汇总页面渲染入口');
    next = next.replace(ladderRender, `${renderMatch[0]}${eol}  if (v === 'sentimentSummary') renderSentimentSummary();`);
  }
  if (!next.includes(`/admin/sentiment-summary.js?v=${FRONTEND_VERSION}`)) {
    fail('后台情绪汇总脚本版本修补不完整');
  }
  return next;
}

function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.sentiment-studio-${process.pid}.tmp`;
  fs.writeFileSync(temp, content, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, file);
}

function copyTarget(relative, content) {
  const target = path.join(APP, relative);
  const source = content == null ? path.join(SOURCE, relative) : null;
  const mode = fs.existsSync(target) && fs.statSync(target).isFile()
    ? fs.statSync(target).mode
    : 0o644;
  atomicWrite(target, content == null ? fs.readFileSync(source) : content, mode);
}

function backupTarget(relative) {
  const target = path.join(APP, relative);
  const saved = path.join(BACKUP, relative);
  if (fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.cpSync(target, saved, { recursive: true });
    backupEntries.push({ relative, existed: true });
  } else {
    backupEntries.push({ relative, existed: false });
  }
}

function restoreOriginal() {
  for (const entry of backupEntries.slice().reverse()) {
    const target = path.join(APP, entry.relative);
    const saved = path.join(BACKUP, entry.relative);
    fs.rmSync(target, { recursive: true, force: true });
    if (entry.existed) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(saved, target, { recursive: true });
    }
  }
}

function canvasWorks() {
  return spawnSync(
    process.execPath,
    ['-e', "require('@napi-rs/canvas').createCanvas(1, 1)"],
    { cwd: APP, stdio: 'ignore' },
  ).status === 0;
}

function runNpm(args, cwd) {
  let result = spawnSync('npm', args, { cwd, stdio: 'inherit', env: process.env });
  if (result.status === 0) return;
  if (result.error && result.error.code === 'ENOENT' || result.status === 127) {
    const npmCli = path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js');
    if (fs.existsSync(npmCli)) {
      result = spawnSync(process.execPath, [npmCli, ...args], {
        cwd,
        stdio: 'inherit',
        env: process.env,
      });
      if (result.status === 0) return;
    }
  }
  fail('安装 @napi-rs/canvas 失败，请检查服务器 npm 和网络');
}

function prepareCanvasInstall() {
  if (canvasWorks()) return null;
  if (process.env.SKIP_CANVAS_INSTALL === '1') {
    console.log('SKIP_CANVAS_INSTALL=1，跳过 @napi-rs/canvas 安装检查。');
    return null;
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sentiment-canvas-'));
  try {
    fs.writeFileSync(path.join(temp, 'package.json'), '{"private":true}\n');
    runNpm([
      'install',
      '--omit=dev',
      '--no-save',
      '--no-package-lock',
      '--no-audit',
      '--no-fund',
      `@napi-rs/canvas@${CANVAS_VERSION}`,
    ], temp);
    const root = path.join(temp, 'node_modules', '@napi-rs');
    if (!fs.existsSync(root)) fail('npm 未生成 @napi-rs/canvas');
    const names = fs.readdirSync(root).filter(name => /^canvas(?:-|$)/.test(name));
    if (!names.includes('canvas')) fail('npm 未安装 @napi-rs/canvas 主包');
    return { temp, root, names };
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

function copyCanvasPackages(plan) {
  for (const name of plan.names) {
    const relative = path.join('node_modules', '@napi-rs', name);
    const target = path.join(APP, relative);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(plan.root, name), target, { recursive: true });
  }
  if (!canvasWorks()) fail('@napi-rs/canvas 安装后仍无法加载');
}

function restartService() {
  const systemd = spawnSync('systemctl', ['cat', 'robot-api.service'], { stdio: 'ignore' });
  const pm2 = spawnSync('pm2', ['describe', 'robot-api'], { stdio: 'ignore' });
  let result;
  if (systemd.status === 0) {
    restarted = true;
    result = spawnSync('systemctl', ['restart', 'robot-api'], { encoding: 'utf8' });
  } else if (pm2.status === 0) {
    restarted = true;
    result = spawnSync('pm2', ['restart', 'robot-api', '--update-env'], { encoding: 'utf8' });
  } else {
    fail('未找到 robot-api 服务');
  }
  if (result.status !== 0) fail(`robot-api 重启失败：${result.stderr || result.stdout}`);
}

function readPort() {
  if (Number(process.env.PORT)) return Number(process.env.PORT);
  try {
    const match = read(path.join(APP, '.env')).match(/^PORT\s*=\s*(\d+)/m);
    if (match) return Number(match[1]);
  } catch (_) {}
  return 3000;
}

async function waitForHealth(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') fail('当前 Node.js 不支持 fetch，无法执行健康检查');
  const bases = (Array.isArray(options.bases) && options.bases.length ? options.bases : [
    process.env.HEALTH_BASE_URL,
    `http://127.0.0.1:${readPort()}`,
    'https://app.nankaitechschool.com',
  ]).filter((item, index, values) => item && values.indexOf(item) === index);
  let diagnostics = [];
  for (let attempt = 0; attempt < 30; attempt += 1) {
    diagnostics = [];
    for (const base of bases) {
      const suffix = `?health=${Date.now()}-${attempt}`;
      try {
        const [settings, index, script, config, history, latest] = await Promise.all([
          fetchImpl(`${base}/api/settings${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/admin/index.html${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/admin/sentiment-summary.js?v=${FRONTEND_VERSION}&health=${attempt}`, { cache: 'no-store' }),
          fetchImpl(`${base}/api/admin/ladder/sentiment/config${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/api/admin/ladder/sentiment/history${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/api/sentiment/latest${suffix}`, { cache: 'no-store' }),
        ]);
        const indexText = await index.text();
        const scriptText = await script.text();
        const latestJson = latest.ok ? await latest.json() : null;
        const item = {
          base,
          settings: settings.status,
          index: index.status,
          script: script.status,
          scriptVersion: indexText.includes(`/admin/sentiment-summary.js?v=${FRONTEND_VERSION}`),
          publishButton: scriptText.includes('发布到小程序')
            && scriptText.includes('保存草稿')
            && scriptText.includes('撤回当前发布')
            && scriptText.includes('sentimentPublication'),
          config: config.status,
          history: history.status,
          latest: latest.status,
          latestShape: !!latestJson && typeof latestJson.published === 'boolean',
        };
        diagnostics.push(item);
        if (
          settings.ok &&
          index.ok &&
          script.ok &&
          item.scriptVersion &&
          item.publishButton &&
          config.status === 401 &&
          history.status === 401 &&
          latest.ok &&
          item.latestShape
        ) return;
      } catch (error) {
        diagnostics.push({ base, error: error.message });
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  fail(`robot-api 未通过情绪汇总发布健康检查：${JSON.stringify(diagnostics.slice(-6))}`);
}

async function main() {
  requireFile(path.join(APP, 'src/index.js'));
  if (!fs.existsSync(path.join(APP, 'public/admin'))) fail(`线上服务目录不正确：${APP}`);
  for (const relative of REPLACE_FILES) requireFile(path.join(SOURCE, relative));
  for (const relative of SHARED_FILES) requireFile(path.join(APP, relative));

  scanForTokens();
  const patched = new Map([
    ['public/admin/index.html', patchIndexHtml(read(path.join(APP, 'public/admin/index.html')))],
    ['src/index.js', patchIndexJs(read(path.join(APP, 'src/index.js')))],
  ]);
  const canvasPlan = prepareCanvasInstall();
  try {
    fs.mkdirSync(BACKUP, { recursive: true });
    for (const relative of [...SHARED_FILES, ...REPLACE_FILES]) backupTarget(relative);
    if (canvasPlan) {
      for (const name of canvasPlan.names) {
        backupTarget(path.join('node_modules', '@napi-rs', name));
      }
    }

    changed = true;
    for (const [relative, content] of patched) copyTarget(relative, content);
    for (const relative of REPLACE_FILES) copyTarget(relative, null);
    if (canvasPlan) copyCanvasPackages(canvasPlan);

    if (process.env.SKIP_RESTART === '1') {
      console.log('文件已局部安装；SKIP_RESTART=1，未重启服务。');
      console.log(`备份：${BACKUP}`);
      return;
    }

    restartService();
    await waitForHealth();
    console.log('AI 自媒体情绪汇总图已更新，发布按钮与接口均已安装。');
    console.log('未覆盖暗盘、直播课、支付或后台其他模块。');
    console.log('robot-api 已重启并通过健康检查。');
    console.log(`备份：${BACKUP}`);
  } finally {
    if (canvasPlan) fs.rmSync(canvasPlan.temp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  main().catch(error => {
    let restored = false;
    if (changed) {
      try {
        restoreOriginal();
        if (restarted) restartService();
        restored = true;
      } catch (restoreError) {
        console.error(`恢复失败：${restoreError.message}`);
      }
    }
    console.error(error.message);
    if (restored) console.error(`安装失败，已自动恢复到安装前状态。备份：${BACKUP}`);
    process.exit(1);
  });
}

module.exports = { waitForHealth };
