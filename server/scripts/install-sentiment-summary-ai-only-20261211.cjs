#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SOURCE = path.resolve(__dirname, '..');
const APP = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const STAMP = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const BACKUP = process.env.SENTIMENT_AI_BACKUP_DIR
  ? path.resolve(process.env.SENTIMENT_AI_BACKUP_DIR)
  : path.join('/tmp', `sentiment-ai-only-${STAMP}`);

const SHARED_FILES = [
  'src/routes/ladder.js',
  'public/admin/index.html',
  'public/admin/ladder.js',
];
const FRONTEND_VERSION = '20261212-avatarfix1';

const EMOTION_AVATAR_FILES = Object.freeze([
  'dacengzi.jpg', 'dahuihui.jpg', 'dahuzi.jpg', 'fulltime-xiaohai.jpg',
  'gjie-benzon.jpg', 'jiepan-ge.jpg', 'jiucaixiajie.jpg', 'laoxu.jpg',
  'miduosong.jpg', 'niudi.jpg', 'sundaxin.jpg', 'tudouge.jpg',
  'tuge.jpg', 'wangxiaoyu-u.jpg', 'xiaoreba.jpg',
  'xiaozhang-chifanyonggang.jpg', 'yangdi.jpg', 'yeren-ge.jpg',
]);
const CRY_AVATAR_FILES = Object.freeze(
  EMOTION_AVATAR_FILES.map(name => name.replace(/\.jpg$/i, '-cry.png')),
);

const NEW_FILES = [
  'src/sentiment-summary.js',
  'public/admin/sentiment-summary.js',
  'public/admin/sentiment-summary-layout.js',
  'public/admin/sentiment-summary-templates.js',
  ...EMOTION_AVATAR_FILES.map(name => `public/admin/assets/emotion-avatars/${name}`),
  ...CRY_AVATAR_FILES.map(name => `public/admin/assets/emotion-avatars-cry-v2/${name}`),
];
const CRITICAL_AVATAR_SHA256 = Object.freeze({
  'public/admin/assets/emotion-avatars/dacengzi.jpg': '62c6eb258886ebec1aa8d53cd797f24ecb4b2e39deaacf6156e547599d8b357e',
  'public/admin/assets/emotion-avatars/gjie-benzon.jpg': '143bf843c72c8abae87ae943c5ac4811050162cfc32306d00b400db794b2a4e7',
  'public/admin/assets/emotion-avatars/jiepan-ge.jpg': '8c12c677a6ac2cce172817035e3188b4fee00bc3f18d0282c6c0469f78547bc3',
  'public/admin/assets/emotion-avatars/niudi.jpg': '98770016043cc500a4e5932662d90a6018c9187763a54e0c48f9c16cc737db8a',
  'public/admin/assets/emotion-avatars/tudouge.jpg': 'e39e03750b1be16f4bcfe6a9aa1f6cfea5be252fae4a51e9ff737552f9239319',
  'public/admin/assets/emotion-avatars/yangdi.jpg': '64e0ebf1dcc5498da284c080ccd4067bc35fb5d02ac8c841498e2414afde0ac7',
});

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
  const file = path.join(os.tmpdir(), `sentiment-check-${process.pid}-${Math.random().toString(16).slice(2)}.js`);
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
  for (const relative of NEW_FILES) {
    if (!relative.endsWith('.js')) continue;
    const content = read(path.join(SOURCE, relative));
    if (patterns.some(pattern => pattern.test(content))) {
      fail(`发现疑似 Token，停止打包安装：${relative}`);
    }
  }
  console.log('TOKEN_SCAN=PASS');
}

function verifyCriticalAvatars() {
  for (const [relative, expected] of Object.entries(CRITICAL_AVATAR_SHA256)) {
    const actual = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(SOURCE, relative)))
      .digest('hex');
    if (actual !== expected) {
      fail(`头像版本不匹配，停止安装：${relative}`);
    }
  }
  console.log('CRITICAL_AVATAR_SCAN=PASS');
}

function verifyCryingAvatars() {
  const directory = path.join(SOURCE, 'public/admin/assets/emotion-avatars-cry-v2');
  for (const filename of CRY_AVATAR_FILES) {
    const file = path.join(directory, filename);
    requireFile(file);
    const signature = fs.readFileSync(file).subarray(0, 8);
    if (!signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      fail(`哭脸头像格式无效，停止安装：${filename}`);
    }
  }
  const actual = fs.readdirSync(directory).filter(name => name.endsWith('-cry.png')).sort();
  const expected = CRY_AVATAR_FILES.slice().sort();
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    fail(`哭脸头像清单不匹配：期望 ${expected.length} 张，实际 ${actual.length} 张`);
  }
  console.log(`CRY_AVATAR_SCAN=PASS (${CRY_AVATAR_FILES.length})`);
}

function patchBackend(source) {
  const eol = lineEnding(source);
  let next = source;

  if (!next.includes("const sentiment = require('../sentiment-summary');")) {
    const anchor = "const dragon = require('../dragon-board');";
    if (!next.includes(anchor)) fail('无法定位后端 dragon 引入位置');
    next = next.replace(anchor, `${anchor}${eol}const sentiment = require('../sentiment-summary');`);
  }

  if (!next.includes('let sentimentBusy = false;')) {
    const anchor = 'let busy = false;';
    if (!next.includes(anchor)) fail('无法定位后端 busy 状态位置');
    next = next.replace(anchor, `${anchor}${eol}  let sentimentBusy = false;`);
  }

  if (!next.includes('/api/admin/ladder/sentiment/config')) {
    const end = next.lastIndexOf(`${eol}};`);
    if (end < 0) fail('无法定位后端路由结尾');
    const block = [
      "  router.get('/api/admin/ladder/sentiment/config',ctx=>{",
      '    check(ctx);',
      '    return ladder.status();',
      '  });',
      "  router.post('/api/admin/ladder/sentiment/recognize',async ctx=>{",
      '    check(ctx);',
      "    if(sentimentBusy) throw new HttpError(409,'已有情绪汇总识别任务，请稍后再试');",
      '    sentimentBusy=true;',
      '    try { return await sentiment.recognize(ctx.body.image); } finally { sentimentBusy=false; }',
      '  });',
      "  router.post('/api/admin/ladder/sentiment/confirm',ctx=>{",
      '    check(ctx);',
      "    if(ctx.body.confirmed!==true) throw new HttpError(400,'请先确认数据表');",
      '    return {data:sentiment.validate(ctx.body.data)};',
      '  });',
    ].join(eol);
    next = `${next.slice(0, end)}${eol}${block}${next.slice(end)}`;
  }

  checkJs(next, 'src/routes/ladder.js');
  return next;
}

function patchIndex(source) {
  const eol = lineEnding(source);
  let next = source;
  const scriptPattern = /^([ \t]*<script src="\/admin\/ladder\.js(?:\?[^"]*)?"><\/script>[ \t]*)$/m;
  const scriptMatch = next.match(scriptPattern);
  if (!scriptMatch) fail('无法定位后台 ladder.js 脚本入口');

  const scriptTags = [
    ['/admin/sentiment-summary-layout.js', `<script src="/admin/sentiment-summary-layout.js?v=${FRONTEND_VERSION}"></script>`],
    ['/admin/sentiment-summary-templates.js', `<script src="/admin/sentiment-summary-templates.js?v=${FRONTEND_VERSION}"></script>`],
    ['/admin/sentiment-summary.js', `<script src="/admin/sentiment-summary.js?v=${FRONTEND_VERSION}"></script>`],
  ];
  for (const [marker] of scriptTags) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    next = next.replace(
      new RegExp(`^[ \\t]*<script src="${escaped}(?:\\?[^"]*)?"><\\/script>[ \\t]*(?:\\r?\\n)?`, 'gm'),
      '',
    );
  }
  next = next.replace(
    scriptPattern,
    `${scriptMatch[0]}${eol}${scriptTags.map(([, tag]) => tag).join(eol)}`,
  );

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
    if (items.includes("'ladder',")) {
      items = items.replace("'ladder',", "'ladder','sentimentSummary',");
    } else {
      items = `'sentimentSummary',${items}`;
    }
    next = next.replace(viewPattern, `${viewMatch[1]}${items}${viewMatch[3]}`);
  }

  if (!next.includes("if (v === 'sentimentSummary') renderSentimentSummary();")) {
    const ladderPattern = /^([ \t]*if \(v === 'ladder'\) renderLadder\(\);?[ \t]*)$/m;
    const ladderMatch = next.match(ladderPattern);
    if (!ladderMatch) fail('无法定位后台 ladder 页面渲染入口');
    next = next.replace(ladderPattern, `${ladderMatch[0]}${eol}  if (v === 'sentimentSummary') renderSentimentSummary();`);
  }

  const expectedScripts = scriptTags.map(([, tag]) => tag);
  const scriptPositions = expectedScripts.map(tag => next.indexOf(tag));
  if (scriptPositions.some(position => position < 0)) fail('后台脚本入口修补不完整');
  if (scriptPositions.some((position, index) => index > 0 && position <= scriptPositions[index - 1])) {
    fail('后台脚本加载顺序不正确');
  }
  for (const marker of ['/admin/sentiment-summary.js', '/admin/sentiment-summary-templates.js',
    'TITLES.sentimentSummary',
    "'sentimentSummary'", 'renderSentimentSummary()']) {
    if (!next.includes(marker)) fail(`后台入口修补不完整：${marker}`);
  }
  return next;
}

function patchAdminLadder(source) {
  if (source.includes("switchView('sentimentSummary')")) return source;
  const eol = lineEnding(source);
  const anchor = /(^[ \t]*<button[^>]*onclick="switchView\('ladder'\)"[^>]*>[^<\r\n]*<\/button>\r?\n[ \t]*<\/section>)(?=\r?\n[ \t]*<section)/m;
  if (!anchor.test(source)) fail('无法定位 AI 自媒体首页的连板天梯卡片');
  const card = [
    '    <section style="flex:1;min-width:280px;padding:24px;border:1px solid #eee;border-radius:12px;background:#fff">',
    '      <h3>情绪汇总图生成</h3>',
    '      <p class="hint" style="margin:12px 0">DeepSeek 识图 + 可编辑表格</p>',
    '      <p style="margin:12px 0 20px;color:#666">上传博主情绪汇总截图，提取后手动补行、删除整行，再生成1080宽高清图片，行多时自动加高。</p>',
    "      <button class=\"btn-primary\" onclick=\"switchView('sentimentSummary')\">进入情绪汇总图生成</button>",
    '    </section>',
  ].join(eol);
  const next = source.replace(anchor, `$1${eol}${card}`);
  checkJs(next, 'public/admin/ladder.js');
  return next;
}

function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.sentiment-${process.pid}.tmp`;
  fs.writeFileSync(temp, content, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, file);
}

function copyTarget(relative, content) {
  const target = path.join(APP, relative);
  const source = content == null ? path.join(SOURCE, relative) : null;
  const mode = fs.existsSync(target) ? fs.statSync(target).mode : 0o644;
  atomicWrite(target, content == null ? fs.readFileSync(source) : content, mode);
}

function backupTarget(relative) {
  const target = path.join(APP, relative);
  const saved = path.join(BACKUP, relative);
  if (fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(target, saved);
    fs.chmodSync(saved, fs.statSync(target).mode);
    backupEntries.push({ relative, existed: true });
  } else {
    backupEntries.push({ relative, existed: false });
  }
}

function restoreOriginal() {
  for (const entry of backupEntries) {
    const target = path.join(APP, entry.relative);
    const saved = path.join(BACKUP, entry.relative);
    if (entry.existed) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(saved, target);
      fs.chmodSync(target, fs.statSync(saved).mode);
    } else {
      fs.rmSync(target, { force: true });
    }
  }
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
  return Number(process.env.PORT) || 3000;
}

async function waitForHealth(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') fail('当前 Node.js 不支持 fetch，无法执行健康检查');
  const bases = (Array.isArray(options.bases) && options.bases.length ? options.bases : [
    process.env.HEALTH_BASE_URL,
    `http://127.0.0.1:${readPort()}`,
    'https://app.nankaitechschool.com',
  ]).filter((item, index, values) => item && values.indexOf(item) === index);
  let lastDiagnostics = [];

  for (let attempt = 0; attempt < 30; attempt += 1) {
    lastDiagnostics = [];
    for (const base of bases) {
      const suffix = `?health=${Date.now()}-${attempt}`;
      try {
        const [service, layout, templates, script, guardedRoute] = await Promise.all([
          fetchImpl(`${base}/api/settings${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/admin/sentiment-summary-layout.js${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/admin/sentiment-summary-templates.js${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/admin/sentiment-summary.js${suffix}`, { cache: 'no-store' }),
          fetchImpl(`${base}/api/admin/ladder/sentiment/config${suffix}`, { cache: 'no-store' }),
        ]);
        const layoutText = await layout.text();
        const templatesText = await templates.text();
        const scriptText = await script.text();
        const diagnostic = {
          base,
          service: service.status,
          layout: layout.status,
          templates: templates.status,
          script: script.status,
          marker: scriptText.includes('现有实力'),
          deleteAction: scriptText.includes('删除整行') && scriptText.includes('deleteSentimentRow'),
          changeSort: scriptText.includes('sortSentimentRowsByChange') && scriptText.includes('从大到小排序'),
          changeDefault: scriptText.includes('非数字默认0%并显示白底'),
          marketColors: layoutText.includes('sentimentMarketValueColor'),
          zeroRowsWhite: layoutText.includes('sentimentChangeBackgroundColor')
            && layoutText.includes('!parsed.numeric || parsed.value === 0'),
          edgeToAvatar: layoutText.includes('padding: 0') && layoutText.includes("title: '头像', width: 82"),
          displayName: layoutText.includes('sentimentDisplayName'),
          avatarQuality: layoutText.includes("imageSmoothingQuality = 'high'"),
          avatarContain: layoutText.includes("'jiepan-ge.jpg': 1") && layoutText.includes("'yangdi.jpg': 1"),
          avatarVersion: layoutText.includes("SENTIMENT_AVATAR_VERSION = '20261212-v14'"),
          templateOptions: scriptText.includes('暗黑赛博风')
            && scriptText.includes('大字报八卦风')
            && scriptText.includes('游戏波动榜风'),
          templateRenderer: templatesText.includes('sentimentDrawCyberTemplate')
            && templatesText.includes('sentimentDrawTabloidTemplate')
            && templatesText.includes('sentimentDrawGameTemplate'),
          edgeDot: layoutText.includes('sentimentDailyEdgeSquares')
            && templatesText.includes('sentimentTemplateFinish')
            && templatesText.includes('for (const square of sentimentDailyEdgeSquares'),
          edgeSquarePosition: layoutText.includes('SENTIMENT_EDGE_SQUARE_SIZE = 4')
            && layoutText.includes("SENTIMENT_EDGE_TOP_SQUARE_COLOR = '#ffe600'")
            && layoutText.includes('sentimentEdgeSquareColor')
            && scriptText.includes('黑方块位置')
            && scriptText.includes('sentimentDailyEdgeSquares'),
          rgbJitter: layoutText.includes('Math.max(-4, Math.min(4')
            && templatesText.includes('sentimentTemplatePalette')
            && templatesText.includes('sentimentJitterHex'),
          cryingAvatars: layoutText.includes('emotion-avatars-cry-v2')
            && templatesText.includes('sentimentCryingAvatarUrl'),
          tabloidReplica: templatesText.includes('sentimentTemplateDrawTabloidMarket')
            && templatesText.includes('sentimentTemplateDrawTabloidAvatar')
            && templatesText.includes('const cardGradients =')
            && templatesText.includes("font: '900 190px Impact"),
          gameRowsFill: templatesText.includes('sentimentGameGridMetrics')
            && templatesText.includes('boardToCalloutGap')
            && templatesText.includes('line * grid.rowStep')
            && templatesText.includes('grid.calloutY'),
          classicFit1440: layoutText.includes('height: 1412')
            && layoutText.includes('SENTIMENT_CLASSIC_OUTPUT_HEIGHT = 1440')
            && templatesText.includes('const height = 1440;')
            && (templatesText.match(/canvas\.height = 1440;/g) || []).length >= 1,
          gameTextSpacing: templatesText.includes(
            "SENTIMENT_GAME_TEMPLATE_VERSION = '20261212-gameavatarfix1'",
          )
            && templatesText.includes('const avatarSize = cardHeight;')
            && templatesText.includes('size: 26, minSize: 18')
            && templatesText.includes('size: 20, minSize: 14')
            && templatesText.includes("ctx.shadowColor = 'transparent';")
            && templatesText.includes('ctx.shadowBlur = 0;'),
          guardedRoute: guardedRoute.status,
        };
        lastDiagnostics.push(diagnostic);
        if (
          service.ok &&
          layout.ok &&
          templates.ok &&
          script.ok &&
          diagnostic.marker &&
          diagnostic.deleteAction &&
          diagnostic.changeSort &&
          diagnostic.changeDefault &&
          diagnostic.marketColors &&
          diagnostic.zeroRowsWhite &&
          diagnostic.edgeToAvatar &&
          diagnostic.displayName &&
          diagnostic.avatarQuality &&
          diagnostic.avatarContain &&
          diagnostic.avatarVersion &&
          diagnostic.templateOptions &&
          diagnostic.templateRenderer &&
          diagnostic.edgeDot &&
          diagnostic.edgeSquarePosition &&
          diagnostic.rgbJitter &&
          diagnostic.cryingAvatars &&
          diagnostic.tabloidReplica &&
          diagnostic.gameRowsFill &&
          diagnostic.classicFit1440 &&
          diagnostic.gameTextSpacing &&
          guardedRoute.status === 401
        ) {
          return;
        }
      } catch (error) {
        lastDiagnostics.push({ base, error: error.message });
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  const recent = [];
  for (const item of lastDiagnostics) {
    const duplicate = recent.some(existing => JSON.stringify(existing) === JSON.stringify(item));
    if (!duplicate) recent.push(item);
  }
  fail(`robot-api 未通过 AI 自媒体安装健康检查：${JSON.stringify(recent)}`);
}

async function main() {
  requireFile(path.join(APP, 'src/index.js'));
  if (!fs.existsSync(path.join(APP, 'public/admin'))) fail(`线上服务目录不正确：${APP}`);
  for (const relative of NEW_FILES) requireFile(path.join(SOURCE, relative));
  for (const relative of SHARED_FILES) requireFile(path.join(APP, relative));

  scanForTokens();
  verifyCriticalAvatars();
  verifyCryingAvatars();

  const backend = patchBackend(read(path.join(APP, 'src/routes/ladder.js')));
  const index = patchIndex(read(path.join(APP, 'public/admin/index.html')));
  const adminLadder = patchAdminLadder(read(path.join(APP, 'public/admin/ladder.js')));
  const patched = new Map([
    ['src/routes/ladder.js', backend],
    ['public/admin/index.html', index],
    ['public/admin/ladder.js', adminLadder],
  ]);

  fs.mkdirSync(BACKUP, { recursive: true });
  for (const relative of [...SHARED_FILES, ...NEW_FILES]) backupTarget(relative);

  changed = true;
  for (const [relative, content] of patched) copyTarget(relative, content);
  for (const relative of NEW_FILES) copyTarget(relative, null);

  if (process.env.SKIP_RESTART === '1') {
    console.log('文件已局部安装；SKIP_RESTART=1，未重启服务。');
    console.log(`备份：${BACKUP}`);
    return;
  }

  restartService();
  await waitForHealth();
  console.log('仅 AI 自媒体情绪汇总功能已安装。');
  console.log('未覆盖 live-replay.js、routes/admin.js 或其他业务模块。');
  console.log('robot-api 已重启并通过健康检查。');
  console.log(`备份：${BACKUP}`);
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
