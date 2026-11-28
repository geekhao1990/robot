#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const root = path.resolve(process.argv[2] || process.cwd());
const shareSourcePath = path.resolve(process.argv[3] || path.join(root, 'src/gold-share.js'));
const files = {
  share: 'src/gold-share.js',
  admin: 'src/routes/admin.js',
  public: 'src/routes/public.js',
  html: 'public/admin/index.html',
};
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const backupDir = path.join(os.tmpdir(), `gold-share-admin-${stamp}`);
const latestBackupFile = path.join(os.tmpdir(), 'gold-share-admin-latest');

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
}

function write(relative, content) {
  const target = path.join(root, relative);
  const temporary = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, target);
}

function replaceOnce(source, pattern, replacement, label) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const matches = [...source.matchAll(new RegExp(pattern.source, flags))];
  if (matches.length !== 1) throw new Error(`${label}匹配${matches.length}处，预期1处`);
  return source.replace(pattern, replacement);
}

function patchAdmin(source) {
  if (!source.includes("const goldShare = require('../gold-share');")) {
    source = replaceOnce(
      source,
      /const goldFingerSync = require\('\.\.\/gold-finger-sync'\);/,
      "const goldFingerSync = require('../gold-finger-sync');\nconst goldShare = require('../gold-share');",
      '管理员接口引入分享服务',
    );
  }
  if (source.includes("router.get('/api/admin/gold-finger/share'")) return source;
  const block = `  const goldShareStatus = () => {
    const data = db.get();
    const record = goldShare.latestRecord(data);
    const delivery = goldShare.deliveryStatus(data, record?.date || '');
    const stored = record && data.goldShareBotDeliveries?.[record.date];
    return {
      date: record?.date || '',
      imageUrl: stored?.posterUrl || '',
      generatedAt: Number(stored?.generatedAt) || 0,
      robots: goldShare.robotConfiguration(data),
      delivery,
    };
  };
  const resendGoldShare = async () => {
    const data = db.get();
    const poster = await goldShare.send({ manual: true });
    return {
      date: poster.record.date,
      imageUrl: poster.posterUrl || poster.url,
      generatedAt: poster.generatedAt,
      robots: goldShare.robotConfiguration(data),
      delivery: {
        state: poster.state || 'pending',
        error: poster.error || '',
        updatedAt: Number(poster.updatedAt) || 0,
        channels: poster.channels || {},
      },
    };
  };

  router.get('/api/admin/gold-finger/share', async (ctx) => {
    requireAuth(ctx);
    return goldShareStatus();
  });

  router.post('/api/admin/gold-finger/share/resend', async (ctx) => {
    requireAuth(ctx);
    return resendGoldShare();
  });

`;
  return replaceOnce(
    source,
    /  router\.put\('\/api\/admin\/gold-finger\/:date'/,
    `${block}  router.put('/api/admin/gold-finger/:date'`,
    '管理员接口插入补发入口',
  );
}

function patchPublic(source) {
  if (source.includes("router.post('/api/gold-finger/share/resend'")) {
    const replacement = `  const sharePayload = async (ctx) => {
    requireGoldAccess(ctx);
    const poster = await goldShare.poster();
    const data = db.get();
    const date = poster.record.date;
    return {
      date,
      imageUrl: poster.posterUrl || poster.url,
      generatedAt: poster.generatedAt,
      automaticSendTime: '15:00',
      robots: goldShare.robotConfiguration(data),
      delivery: goldShare.deliveryStatus(data, date),
    };
  };

  router.get('/api/gold-finger/share', async (ctx) => sharePayload(ctx));

`;
     source = replaceOnce(
      source,
      /  const sharePayload = async \(ctx, manual\) => \{[\s\S]*?  router\.post\('\/api\/gold-finger\/share\/resend'.*?\);\n\n/,
      replacement,
      '会员接口移除机器人补发',
    );
  }
  return source;
}

function patchHtml(source) {
  if (!source.includes('let _goldFingerShareStatus = null;')) {
    source = replaceOnce(
      source,
      /let _goldFingerSyncing = false;/,
      "let _goldFingerSyncing = false;\nlet _goldFingerShareStatus = null;\nlet _goldFingerSharing = false;",
      '后台页面初始化分享状态',
    );
  }
  if (!source.includes("read('/api/admin/gold-finger/share')")) {
    source = replaceOnce(
      source,
      /    read\('\/api\/admin\/gold-finger\/sync-status'\),\n  \]\), \(\[recordPage, banners, notes, importStatus, syncStatus\]\) => \{/,
      "    read('/api/admin/gold-finger/sync-status'),\n    read('/api/admin/gold-finger/share'),\n  ]), ([recordPage, banners, notes, importStatus, syncStatus, shareStatus]) => {",
      '后台页面加载分享状态',
    );
  }
  if (!source.includes('_goldFingerShareStatus = shareStatus || null;')) {
    source = replaceOnce(
      source,
      /    _goldFingerSyncStatus = syncStatus \|\| null;/,
      "    _goldFingerSyncStatus = syncStatus || null;\n    _goldFingerShareStatus = shareStatus || null;",
      '后台页面保存分享状态',
    );
  }
  if (!source.includes('const resultText = syncState.lastSuccessAt')) {
    source = replaceOnce(
      source,
      /    const syncResult = syncState\.result \|\| \{\};/,
      `    const syncResult = syncState.result || {};
    const resultText = syncState.lastSuccessAt
      ? \`\${syncResult.latestDate || '—'} · 新增\${Number(syncResult.created) || 0} / 更新\${Number(syncResult.updated) || 0} / 保留\${Number(syncResult.skipped) || 0}\`
      : '尚无成功记录';`,
      '后台页面恢复最近结果变量',
    );
  }
  const card = `    const shareDelivery = _goldFingerShareStatus && _goldFingerShareStatus.delivery || {};
    const shareState = shareDelivery.state || 'pending';
    const shareStatusText = shareState === 'sent' ? '已发送'
      : shareState === 'failed' ? '发送失败'
        : shareState === 'disabled' ? '未配置机器人' : '等待补发';
    const channelItem = (key, label) => {
      const item = shareDelivery.channels && shareDelivery.channels[key] || {};
      const text = item.state === 'sent' ? '已发送' : item.state === 'failed' ? \`失败\${item.error ? \`：\${item.error}\` : ''}\` : item.state === 'disabled' ? '未配置' : '未发送';
      return \`<div class="gold-sync-item"><div class="label">\${label}</div><div class="value">\${esc(text)}</div></div>\`;
    };
`;
  if (!source.includes('const shareDelivery = _goldFingerShareStatus')) {
    source = replaceOnce(
      source,
      /(    const resultText = syncState\.lastSuccessAt\n      \? `[\s\S]*?\n      : '尚无成功记录';)/,
      match => `${match[1]}\n${card}`,
      '后台页面计算分享状态',
    );
  }
  const cardHtml = `      <div class="card gold-sync-card \${shareState === 'sent' ? 'success' : (shareState === 'failed' ? 'failed' : '')}" style="margin-bottom:20px">
        <div class="toolbar"><div><h3>金手指分享机器人</h3><div class="hint">15:00 最后一次同步后自动发送；发送成功或失败后都可从这里再次补发。</div></div><div class="gold-form-actions"><button class="btn-sm" onclick="previewGoldShareFromAdmin()" \${_goldFingerShareStatus && _goldFingerShareStatus.imageUrl ? '' : 'disabled'}>查看分享图</button><button id="goldShareResendButton" class="btn-primary" onclick="resendGoldShareFromAdmin()" \${_goldFingerSharing ? 'disabled' : ''}>\${_goldFingerSharing ? '发送中…' : '补发到机器人'}</button></div></div>
        <div class="gold-sync-grid">
          <div class="gold-sync-item"><div class="label">分享日期</div><div class="value">\${esc(_goldFingerShareStatus && _goldFingerShareStatus.date || '—')}</div></div>
          <div class="gold-sync-item"><div class="label">发送状态</div><div class="value"><span class="tag \${shareState === 'sent' ? 'paid' : (shareState === 'failed' ? 'rejected' : 'pending')}">\${esc(shareStatusText)}</span></div></div>
          <div class="gold-sync-item"><div class="label">最近发送</div><div class="value">\${shareDelivery.updatedAt ? fmtDate(shareDelivery.updatedAt) : '—'}</div></div>
          \${channelItem('dingTalk', '钉钉机器人')}
          \${channelItem('feishu', '飞书机器人')}
        </div>
        \${shareDelivery.error ? \`<div class="gold-sync-error">发送原因：\${esc(shareDelivery.error)}</div>\` : ''}
      </div>
`;
  if (!source.includes('金手指分享机器人')) {
    source = replaceOnce(
      source,
      /      <div class="card" style="margin-bottom:20px">\n        <div class="toolbar"><div><h3>注入 JSON 数据/,
      match => `${cardHtml}${match[0]}`,
      '后台页面插入分享卡片',
    );
  }
  const functions = `function previewGoldShareFromAdmin() {
  const image = _goldFingerShareStatus && _goldFingerShareStatus.imageUrl;
  if (!image) return showAdminToast('分享图尚未生成', 'error');
  window.open(image, '_blank', 'noopener');
}

function resendGoldShareFromAdmin() {
  if (_goldFingerSharing) return;
  _goldFingerSharing = true;
  const button = document.getElementById('goldShareResendButton');
  if (button) { button.disabled = true; button.textContent = '发送中…'; }
  api('/api/admin/gold-finger/share/resend', { method: 'POST', body: '{}' })
    .then((result) => {
      const state = result && result.delivery && result.delivery.state;
      showAdminToast(state === 'sent' ? '金手指分享图已发送到机器人' : (state === 'disabled' ? '尚未配置机器人' : '机器人发送失败'), state === 'sent' ? 'success' : 'error');
      return renderGoldFinger();
    })
    .catch((error) => showAdminToast(error.message || '补发失败', 'error'))
    .finally(() => { _goldFingerSharing = false; });
}

`;
  if (!source.includes('function resendGoldShareFromAdmin()')) {
    source = replaceOnce(
      source,
      /function saveGoldBanners\(banners\) \{/,
      `${functions}function saveGoldBanners(banners) {`,
      '后台页面插入补发函数',
    );
  }
  return source;
}

function validate() {
  for (const relative of [files.share, files.admin, files.public]) {
    const checked = spawnSync(process.execPath, ['--check', path.join(root, relative)], { encoding: 'utf8' });
    if (checked.status !== 0) throw new Error(`${relative} 语法检查失败\n${checked.stderr || checked.stdout}`);
  }
  const html = read(files.html);
  if (!html.includes('resendGoldShareFromAdmin') || !html.includes('金手指分享机器人')) {
    throw new Error('后台页面缺少补发入口');
  }
  for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    try { new vm.Script(script[1]); }
    catch (error) { throw new Error(`后台页面脚本语法错误：${error.message}`); }
  }
  const smoke = spawnSync(process.execPath, ['-e', `
    require('./src/gold-share');
    require('./src/routes/admin');
    require('./src/routes/public');
  `], { cwd: root, encoding: 'utf8' });
  if (smoke.status !== 0) {
    throw new Error(`生产模块加载失败\n${smoke.stderr || smoke.stdout}`);
  }
}

fs.mkdirSync(backupDir, { recursive: true });
fs.writeFileSync(latestBackupFile, backupDir);
const originals = {};
for (const [key, relative] of Object.entries(files)) {
  const sourcePath = path.join(root, relative);
  const existed = fs.existsSync(sourcePath);
  originals[key] = existed ? read(relative) : null;
  if (!existed) continue;
  const source = originals[key];
  const backup = path.join(backupDir, relative);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.writeFileSync(backup, source);
}
try {
  write(files.share, fs.readFileSync(shareSourcePath, 'utf8').replace(/\r\n/g, '\n'));
  write(files.admin, patchAdmin(originals.admin));
  write(files.public, patchPublic(originals.public));
  write(files.html, patchHtml(originals.html));
  validate();
  console.log(`后台补发入口已安装。备份：${backupDir}`);
  console.log('请执行：systemctl restart robot-api');
} catch (error) {
  for (const [key, relative] of Object.entries(files)) {
    if (originals[key] === null) fs.rmSync(path.join(root, relative), { force: true });
    else write(relative, originals[key]);
  }
  console.error(`安装失败，已恢复：${error.message}`);
  process.exit(1);
}
