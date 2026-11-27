#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(process.argv[2] || process.cwd());
const files = [
  'src/gold-share.js',
  'src/gold-finger-sync.js',
  'src/routes/public.js',
  'src/db.js',
];
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const backupDir = path.join(os.tmpdir(), `gold-share-install-${stamp}`);

function fail(message) {
  throw new Error(message);
}

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
}

function write(relative, content) {
  const target = path.join(root, relative);
  const temporary = `${target}.gold-share-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, target);
}

function replaceOnce(source, pattern, replacement, label) {
  const matches = String(source).match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`));
  if (!matches || matches.length !== 1) fail(`${label}：找到 ${matches ? matches.length : 0} 处，预期 1 处`);
  return source.replace(pattern, replacement);
}

function backup() {
  fs.mkdirSync(backupDir, { recursive: true });
  for (const relative of files) {
    const source = path.join(root, relative);
    if (!fs.existsSync(source)) continue;
    const target = path.join(backupDir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

function restore() {
  for (const relative of files) {
    const saved = path.join(backupDir, relative);
    if (!fs.existsSync(saved)) continue;
    fs.copyFileSync(saved, path.join(root, relative));
  }
}

function validate() {
  for (const relative of files) {
    const checked = spawnSync(process.execPath, ['--check', path.join(root, relative)], { encoding: 'utf8' });
    if (checked.status !== 0) {
      process.stderr.write(checked.stderr || checked.stdout || '');
      fail(`${relative} 语法检查失败`);
    }
  }
}

function diagnoseShareDependencies() {
  const ffmpeg = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { encoding: 'utf8' });
  if (ffmpeg.status !== 0) console.warn('警告：未检测到 FFmpeg，分享图首次生成会失败');
  const fonts = [
    process.env.GOLD_SHARE_FONT,
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  ].filter(Boolean);
  if (!fonts.some(file => fs.existsSync(file))) {
    console.warn('警告：未找到常用中文字体，请把 GOLD_SHARE_FONT 配置为服务器中文字体路径');
  }
}

function patchSync(source) {
  if (source.includes('async function deliverFinalShare(')) {
    if (!source.includes('await deliverFinalShare({ slot, now: Date.now(), shareService });')) {
      fail('src/gold-finger-sync.js 已有分享函数，但缺少 15:00 调用');
    }
    return source;
  }
  const helper = `async function deliverFinalShare({ slot, now = Date.now(), store = db, shareService } = {}) {
  if (slot !== '15:00') return null;
  const service = shareService || require('./gold-share');
  const data = store.get();
  if (data.settings && data.settings.reviewModeEnabled === true) return null;
  const state = data.goldFingerSyncState || (data.goldFingerSyncState = { completedSlots: [] });
  try {
    const delivery = await service.send({
      manual: false,
      autoKey: \`\${state.date || new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)}:15:00\`,
    });
    state.share = {
      state: delivery.state || 'pending',
      error: delivery.error || '',
      updatedAt: Number(delivery.updatedAt) || now,
      posterUrl: delivery.posterUrl || '',
      channels: delivery.channels || {},
      automatic: true,
    };
    await store.save();
    console.log(\`[金手指分享] 15:00 数据同步后发送：\${delivery.state || 'pending'}\`);
    return delivery;
  } catch (error) {
    state.share = {
      state: 'failed',
      error: String(error && error.message || '金手指分享图发送失败'),
      updatedAt: now,
      posterUrl: '',
      channels: {},
      automatic: true,
    };
    try {
      await store.save();
    } catch (saveError) {
      console.error(\`[金手指分享] 失败状态保存异常：\${saveError.message}\`);
    }
    console.error(\`[金手指分享] 15:00 自动发送失败：\${error.message}\`);
    return null;
  }
}

`;
  const marker = 'async function executeSync(';
  if (!source.includes(marker)) fail('src/gold-finger-sync.js 找不到 executeSync');
  source = source.replace(marker, `${helper}${marker}`);
  source = replaceOnce(
    source,
    /async function executeSync\(\{([\s\S]*?)\} = \{\}\) \{/,
    (full, params) => {
      if (params.includes('shareService')) return full;
      const clean = params.trim().replace(/,\s*$/, '');
      return `async function executeSync({ ${clean}, shareService } = {}) {`;
    },
    '扩展 executeSync 参数',
  );
  source = replaceOnce(
    source,
    /(state\.error\s*=\s*'';\s*\n\s*await db\.save\(\);\s*\n)(\s*console\.log\(`\[金手指同步\])/,
    '$1    await deliverFinalShare({ slot, now: Date.now(), shareService });\n$2',
    '插入 15:00 分享调用',
  );
  if (source.includes('  executeSync,\n')) {
    source = source.replace('  executeSync,\n', '  executeSync,\n  deliverFinalShare,\n');
  } else {
    fail('src/gold-finger-sync.js 导出区找不到 executeSync');
  }
  return source;
}

function patchPublic(source) {
  if (!source.includes("const goldShare = require('../gold-share');")) {
    source = replaceOnce(
      source,
      /const goldFingerSync = require\('\.\.\/gold-finger-sync'\);/,
      "const goldFingerSync = require('../gold-finger-sync');\nconst goldShare = require('../gold-share');",
      'src/routes/public.js 引入分享服务',
    );
  }
  if (source.includes("router.get('/api/gold-finger/share'")) return source;
  const routes = `  const sharePayload = async (ctx, manual) => {
    requireGoldAccess(ctx);
    const poster = manual
      ? await goldShare.send({ manual: true })
      : await goldShare.poster();
    const data = db.get();
    const date = poster.record.date;
    return {
      date,
      imageUrl: poster.posterUrl || poster.url,
      generatedAt: poster.generatedAt,
      automaticSendTime: '15:00',
      robots: goldShare.robotConfiguration(data),
      delivery: manual ? {
        state: poster.state || 'pending',
        error: poster.error || '',
        updatedAt: Number(poster.updatedAt) || 0,
        channels: poster.channels || {},
      } : goldShare.deliveryStatus(data, date),
    };
  };

  router.get('/api/gold-finger/share', async (ctx) => sharePayload(ctx, false));
  router.post('/api/gold-finger/share/resend', async (ctx) => sharePayload(ctx, true));

`;
  return replaceOnce(
    source,
    /  \/\/ 激励广告完成后由小程序单独请求。/,
    `${routes}  // 激励广告完成后由小程序单独请求。`,
    'src/routes/public.js 插入分享接口',
  );
}

function patchDb(source) {
  if (source.includes('db.goldShareBotDeliveries')) return source;
  const block = `  if (!db.goldShareBotDeliveries || typeof db.goldShareBotDeliveries !== 'object' || Array.isArray(db.goldShareBotDeliveries)) {
    db.goldShareBotDeliveries = {};
    changed = true;
  }
`;
  return replaceOnce(
    source,
    /  if \(typeof db\.goldFingerImportInitialized !== 'boolean'\) \{/,
    `${block}  if (typeof db.goldFingerImportInitialized !== 'boolean') {`,
    'src/db.js 初始化发送记录',
  );
}

const goldShareSource = Buffer.from('Y29uc3QgZnMgPSByZXF1aXJlKCdub2RlOmZzJyk7CmNvbnN0IG9zID0gcmVxdWlyZSgnbm9kZTpvcycpOwpjb25zdCBwYXRoID0gcmVxdWlyZSgnbm9kZTpwYXRoJyk7CmNvbnN0IHsgZXhlY0ZpbGVTeW5jIH0gPSByZXF1aXJlKCdub2RlOmNoaWxkX3Byb2Nlc3MnKTsKY29uc3QgZGIgPSByZXF1aXJlKCcuL2RiJyk7CmNvbnN0IHsgcnVuIH0gPSByZXF1aXJlKCcuL3JlcGxheS1wcm9jZXNzJyk7Cgpjb25zdCBXSURUSCA9IDEwODA7CmNvbnN0IEhFSUdIVCA9IDE2MDA7CmNvbnN0IEhJU1RPUllfTElNSVQgPSAxMDsKY29uc3QgUE9TVEVSX1ZFUlNJT04gPSAyOwpjb25zdCBVUExPQURfRElSID0gcHJvY2Vzcy5lbnYuR09MRF9TSEFSRV9VUExPQURfRElSCiAgPyBwYXRoLnJlc29sdmUocHJvY2Vzcy5lbnYuR09MRF9TSEFSRV9VUExPQURfRElSKQogIDogcGF0aC5yZXNvbHZlKF9fZGlybmFtZSwgJy4uL3B1YmxpYy91cGxvYWRzJyk7CmNvbnN0IFBVQkxJQ19CQVNFX1VSTCA9IFN0cmluZyhwcm9jZXNzLmVudi5QVUJMSUNfQkFTRV9VUkwgfHwgJ2h0dHBzOi8vYXBwLm5hbmthaXRlY2hzY2hvb2wuY29tJykucmVwbGFjZSgvXC8rJC8sICcnKTsKbGV0IGNhY2hlZEZvbnRQYXRoOwoKZnVuY3Rpb24gc29ydGVkUmVjb3JkcyhkYXRhKSB7CiAgY29uc3QgcmVjb3JkcyA9IG5ldyBNYXAoKTsKICBmb3IgKGNvbnN0IGl0ZW0gb2YgZGF0YS5nb2xkRmluZ2VyUmVjb3JkcyB8fCBbXSkgewogICAgY29uc3QgZGF0ZSA9IFN0cmluZyhpdGVtLmRhdGUgfHwgJycpOwogICAgaWYgKCEvXlxkezR9LVxkezJ9LVxkezJ9JC8udGVzdChkYXRlKSkgY29udGludWU7CiAgICBjb25zdCBjdXJyZW50ID0gcmVjb3Jkcy5nZXQoZGF0ZSk7CiAgICBpZiAoIWN1cnJlbnQgfHwgTnVtYmVyKGl0ZW0udXBkYXRlZEF0KSA+PSBOdW1iZXIoY3VycmVudC51cGRhdGVkQXQpKSByZWNvcmRzLnNldChkYXRlLCBpdGVtKTsKICB9CiAgcmV0dXJuIFsuLi5yZWNvcmRzLnZhbHVlcygpXQogICAgLm1hcCgoaXRlbSkgPT4gewogICAgICBjb25zdCB5YW5nID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMTAwLCBOdW1iZXIoaXRlbS55YW5nKSB8fCAwKSk7CiAgICAgIHJldHVybiB7IC4uLml0ZW0sIHlhbmcsIHlpbjogMTAwIC0geWFuZyB9OwogICAgfSkKICAgIC5zb3J0KChhLCBiKSA9PiBTdHJpbmcoYi5kYXRlKS5sb2NhbGVDb21wYXJlKFN0cmluZyhhLmRhdGUpKSB8fCBOdW1iZXIoYi51cGRhdGVkQXQpIC0gTnVtYmVyKGEudXBkYXRlZEF0KSk7Cn0KCmZ1bmN0aW9uIGxhdGVzdFJlY29yZChkYXRhKSB7CiAgY29uc3QgdG9kYXkgPSBuZXcgRGF0ZShEYXRlLm5vdygpICsgOCAqIDM2MDAwMDApLnRvSVNPU3RyaW5nKCkuc2xpY2UoMCwgMTApOwogIHJldHVybiBzb3J0ZWRSZWNvcmRzKGRhdGEpLmZpbmQoaXRlbSA9PiBpdGVtLmRhdGUgPD0gdG9kYXkpIHx8IG51bGw7Cn0KCmZ1bmN0aW9uIHRyZW5kVGV4dCh2YWx1ZSkgewogIHJldHVybiBTdHJpbmcodmFsdWUpID09PSAnZG93bicgPyAn5LiL6LeMJyA6ICfkuIrmtqgnOwp9CgpmdW5jdGlvbiBmaW5nZXJUZXh0KHZhbHVlKSB7CiAgcmV0dXJuIFN0cmluZyh2YWx1ZSkgPT09ICdzaWx2ZXInID8gJ+mTtuaJi+aMhycgOiAn6YeR5omL5oyHJzsKfQoKZnVuY3Rpb24gZm9udFBhdGgoKSB7CiAgaWYgKGNhY2hlZEZvbnRQYXRoICE9PSB1bmRlZmluZWQpIHJldHVybiBjYWNoZWRGb250UGF0aDsKICBjb25zdCBjYW5kaWRhdGVzID0gWwogICAgcHJvY2Vzcy5lbnYuR09MRF9TSEFSRV9GT05ULAogICAgJy91c3Ivc2hhcmUvZm9udHMvb3BlbnR5cGUvbm90by9Ob3RvU2Fuc0NKSy1SZWd1bGFyLnR0YycsCiAgICAnL3Vzci9zaGFyZS9mb250cy9vcGVudHlwZS9ub3RvL05vdG9TYW5zQ0pLc2MtUmVndWxhci5vdGYnLAogICAgJy91c3Ivc2hhcmUvZm9udHMvdHJ1ZXR5cGUvbm90by9Ob3RvU2Fuc0NKSy1SZWd1bGFyLnR0YycsCiAgICAnL3Vzci9zaGFyZS9mb250cy90cnVldHlwZS9ub3RvL05vdG9TYW5zQ0pLc2MtUmVndWxhci5vdGYnLAogICAgJy91c3Ivc2hhcmUvZm9udHMvdHJ1ZXR5cGUvd3F5L3dxeS1taWNyb2hlaS50dGMnLAogICAgJy91c3Ivc2hhcmUvZm9udHMvdHJ1ZXR5cGUvd3F5L3dxeS16ZW5oZWkudHRjJywKICAgIHBhdGguam9pbihwcm9jZXNzLmVudi5XSU5ESVIgfHwgJ0M6XFxXaW5kb3dzJywgJ0ZvbnRzJywgJ21zeWgudHRjJyksCiAgICBwYXRoLmpvaW4ocHJvY2Vzcy5lbnYuV0lORElSIHx8ICdDOlxcV2luZG93cycsICdGb250cycsICdzaW1oZWkudHRmJyksCiAgXS5maWx0ZXIoQm9vbGVhbik7CiAgY2FjaGVkRm9udFBhdGggPSBjYW5kaWRhdGVzLmZpbmQoZmlsZSA9PiBmcy5leGlzdHNTeW5jKGZpbGUpKSB8fCAnJzsKICBpZiAoY2FjaGVkRm9udFBhdGgpIHJldHVybiBjYWNoZWRGb250UGF0aDsKICB0cnkgewogICAgY29uc3QgbWF0Y2hlZCA9IGV4ZWNGaWxlU3luYygnZmMtbWF0Y2gnLCBbJy1mJywgJyV7ZmlsZX0nLCAnc2Fucy1zZXJpZjpsYW5nPXpoLWNuJ10sIHsKICAgICAgZW5jb2Rpbmc6ICd1dGY4JywKICAgICAgdGltZW91dDogMzAwMCwKICAgIH0pLnRyaW0oKTsKICAgIGlmIChtYXRjaGVkICYmIGZzLmV4aXN0c1N5bmMobWF0Y2hlZCkpIGNhY2hlZEZvbnRQYXRoID0gbWF0Y2hlZDsKICB9IGNhdGNoIChfKSB7fQogIHJldHVybiBjYWNoZWRGb250UGF0aDsKfQoKZnVuY3Rpb24gZmlsdGVyVGV4dChwYXRobmFtZSwgeCwgeSwgc2l6ZSwgY29sb3IsIGV4dHJhID0gJycpIHsKICBjb25zdCBmb250ID0gZm9udFBhdGgoKTsKICBjb25zdCBlc2NhcGVGaWx0ZXJQYXRoID0gdmFsdWUgPT4gU3RyaW5nKHZhbHVlKS5yZXBsYWNlKC9cXC9nLCAnLycpLnJlcGxhY2UoLzovZywgJ1xcOicpLnJlcGxhY2UoLycvZywgIlxcJyIpOwogIHJldHVybiBgZHJhd3RleHQ9Zm9udGZpbGU9JyR7ZXNjYXBlRmlsdGVyUGF0aChmb250KX0nOnRleHRmaWxlPScke2VzY2FwZUZpbHRlclBhdGgocGF0aG5hbWUpfSc6eD0ke3h9Onk9JHt5fTpmb250c2l6ZT0ke3NpemV9OmZvbnRjb2xvcj0ke2NvbG9yfToke2V4dHJhfWA7Cn0KCmFzeW5jIGZ1bmN0aW9uIGdlbmVyYXRlUG9zdGVyKHsgZGF0YSwgcmVjb3JkLCByZWNvcmRzLCBydW5uZXIgPSBydW4sIG5vdyA9IERhdGUubm93KCkgfSkgewogIGlmICghcmVjb3JkKSB0aHJvdyBuZXcgRXJyb3IoJ+aaguaXoOWPr+WIhuS6q+eahOmHkeaJi+aMh+aVsOaNricpOwogIGNvbnN0IGZvbnQgPSBmb250UGF0aCgpOwogIGlmICghZm9udCB8fCAhZnMuZXhpc3RzU3luYyhmb250KSkgdGhyb3cgbmV3IEVycm9yKCfmnI3liqHlmajnvLrlsJHkuK3mlofliIbkuqvlm77lrZfkvZMnKTsKICBmcy5ta2RpclN5bmMoVVBMT0FEX0RJUiwgeyByZWN1cnNpdmU6IHRydWUgfSk7CiAgY29uc3Qgd29yayA9IGZzLm1rZHRlbXBTeW5jKHBhdGguam9pbihvcy50bXBkaXIoKSwgJ2dvbGQtc2hhcmUtJykpOwogIGNvbnN0IG91dHB1dCA9IHBhdGguam9pbihVUExPQURfRElSLCBgZ29sZC1zaGFyZS0ke3JlY29yZC5kYXRlfS5wbmdgKTsKICBjb25zdCB0ZXh0ID0gKG5hbWUsIHZhbHVlKSA9PiB7CiAgICBjb25zdCBmaWxlID0gcGF0aC5qb2luKHdvcmssIG5hbWUpOwogICAgZnMud3JpdGVGaWxlU3luYyhmaWxlLCBTdHJpbmcodmFsdWUgPz8gJycpKTsKICAgIHJldHVybiBmaWxlOwogIH07CiAgY29uc3QgZmlsdGVycyA9IFsKICAgICdkcmF3Ym94PXg9MDp5PTA6dz0xMDgwOmg9MTYwMDpjb2xvcj0weEY2RjdGOTp0PWZpbGwnLAogICAgJ2RyYXdib3g9eD0wOnk9MDp3PTEwODA6aD0xNjQ6Y29sb3I9MHgxRDI3MzY6dD1maWxsJywKICAgICdkcmF3Ym94PXg9NDg6eT00ODp3PTg6aD03MDpjb2xvcj0weEU2MzI0NTp0PWZpbGwnLAogICAgZmlsdGVyVGV4dCh0ZXh0KCd0aXRsZS50eHQnLCAn6YeR5omL5oyH6Zi06Ziz6LCxJyksIDc4LCA0MiwgNDgsICd3aGl0ZScpLAogICAgZmlsdGVyVGV4dCh0ZXh0KCdkYXRlLnR4dCcsIHJlY29yZC5kYXRlIHx8ICctLScpLCA4MjAsIDU1LCAzMCwgJzB4RDlFMUVDJyksCiAgICAnZHJhd2JveD14PTQ4Onk9MTk4Onc9OTg0Omg9Mjpjb2xvcj0weEU2MzI0NTp0PWZpbGwnLAogIF07CgogIGZpbHRlcnMucHVzaCgKICAgICdkcmF3Ym94PXg9NDg6eT0yMzI6dz00Njg6aD0xNzY6Y29sb3I9d2hpdGU6dD1maWxsJywKICAgICdkcmF3Ym94PXg9NTY0Onk9MjMyOnc9NDY4Omg9MTc2OmNvbG9yPXdoaXRlOnQ9ZmlsbCcsCiAgICBmaWx0ZXJUZXh0KHRleHQoJ3lhbmctbGFiZWwudHh0JywgJ+mYs+iwsScpLCA4MiwgMjU4LCAyOCwgJzB4N0I4NDkxJyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ3lhbmcudHh0JywgYCR7cmVjb3JkLnlhbmd9JWApLCA4MiwgMzA1LCA2NiwgJzB4RDk0MzUwJyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ3lpbi1sYWJlbC50eHQnLCAn6Zi06LCxJyksIDU5OCwgMjU4LCAyOCwgJzB4N0I4NDkxJyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ3lpbi50eHQnLCBgJHtyZWNvcmQueWlufSVgKSwgNTk4LCAzMDUsIDY2LCAnMHgyNjhDNjgnKSwKICAgICdkcmF3Ym94PXg9NDg6eT00Mzg6dz00Njg6aD0xNzY6Y29sb3I9d2hpdGU6dD1maWxsJywKICAgICdkcmF3Ym94PXg9NTY0Onk9NDM4Onc9NDY4Omg9MTc2OmNvbG9yPXdoaXRlOnQ9ZmlsbCcsCiAgICBmaWx0ZXJUZXh0KHRleHQoJ2Zpbmdlci1sYWJlbC50eHQnLCAn54K56YeRJyksIDgyLCA0NjQsIDI4LCAnMHg3Qjg0OTEnKSwKICAgIGZpbHRlclRleHQodGV4dCgnZmluZ2VyLnR4dCcsIGZpbmdlclRleHQocmVjb3JkLmZpbmdlcikpLCA4MiwgNTEyLCA1MiwgcmVjb3JkLmZpbmdlciA9PT0gJ3NpbHZlcicgPyAnMHg1ODZBODInIDogJzB4QjA3ODE2JyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ3RyZW5kLWxhYmVsLnR4dCcsICfotovlir8nKSwgNTk4LCA0NjQsIDI4LCAnMHg3Qjg0OTEnKSwKICAgIGZpbHRlclRleHQodGV4dCgndHJlbmQudHh0JywgdHJlbmRUZXh0KHJlY29yZC50cmVuZCkpLCA1OTgsIDUxMiwgNTIsIHJlY29yZC50cmVuZCA9PT0gJ2Rvd24nID8gJzB4MjY4QzY4JyA6ICcweEQ5NDM1MCcpLAogICAgJ2RyYXdib3g9eD00ODp5PTY0NDp3PTk4NDpoPTEwNDpjb2xvcj0weEZGRkZGRjp0PWZpbGwnLAogICAgZmlsdGVyVGV4dCh0ZXh0KCdwb3NpdGlvbi1sYWJlbC50eHQnLCAn5bu66K6u5LuT5L2NJyksIDgyLCA2NjQsIDI4LCAnMHg3Qjg0OTEnKSwKICAgIGZpbHRlclRleHQodGV4dCgncG9zaXRpb24udHh0JywgYCR7TnVtYmVyKHJlY29yZC5wb3NpdGlvbikgfHwgMH0lYCksIDcyMCwgNjU1LCA1NCwgJzB4MkEzNDQyJyksCiAgKTsKCiAgZmlsdGVycy5wdXNoKAogICAgJ2RyYXdib3g9eD00ODp5PTc5MDp3PTk4NDpoPTU4OmNvbG9yPTB4MUQyNzM2OnQ9ZmlsbCcsCiAgICBmaWx0ZXJUZXh0KHRleHQoJ2gtZGF0ZS50eHQnLCAn5pel5pyfJyksIDc0LCA4MDYsIDIyLCAnd2hpdGUnKSwKICAgIGZpbHRlclRleHQodGV4dCgnaC15YW5nLnR4dCcsICfpmLMv6Zi0JyksIDI5MiwgODA2LCAyMiwgJ3doaXRlJyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ2gtZmluZ2VyLnR4dCcsICfngrnph5EnKSwgNDkyLCA4MDYsIDIyLCAnd2hpdGUnKSwKICAgIGZpbHRlclRleHQodGV4dCgnaC10cmVuZC50eHQnLCAn6LaL5Yq/JyksIDY4MCwgODA2LCAyMiwgJ3doaXRlJyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ2gtcG9zaXRpb24udHh0JywgJ+S7k+S9jScpLCA4NzAsIDgwNiwgMjIsICd3aGl0ZScpLAogICk7CiAgY29uc3Qgcm93cyA9IHNvcnRlZFJlY29yZHMoeyBnb2xkRmluZ2VyUmVjb3JkczogcmVjb3JkcyB9KS5zbGljZSgwLCBISVNUT1JZX0xJTUlUKTsKICByb3dzLmZvckVhY2goKGl0ZW0sIGluZGV4KSA9PiB7CiAgICBjb25zdCB5ID0gODY4ICsgaW5kZXggKiA1ODsKICAgIGZpbHRlcnMucHVzaCgKICAgICAgYGRyYXdib3g9eD00ODp5PSR7eSAtIDE4fTp3PTk4NDpoPTU4OmNvbG9yPSR7aW5kZXggJSAyID8gJzB4RkZGRkZGJyA6ICcweEVDRjBGNCd9OnQ9ZmlsbGAsCiAgICAgIGZpbHRlclRleHQodGV4dChgZGF0ZS0ke2luZGV4fS50eHRgLCBpdGVtLmRhdGUpLCA3NCwgeSwgMjIsICcweDI2MzEzRCcpLAogICAgICBmaWx0ZXJUZXh0KHRleHQoYHJhdGlvLSR7aW5kZXh9LnR4dGAsIGAke2l0ZW0ueWFuZ30lIC8gJHtpdGVtLnlpbn0lYCksIDI5MiwgeSwgMjIsICcweDI2MzEzRCcpLAogICAgICBmaWx0ZXJUZXh0KHRleHQoYGZpbmdlci0ke2luZGV4fS50eHRgLCBmaW5nZXJUZXh0KGl0ZW0uZmluZ2VyKSksIDQ5MiwgeSwgMjIsIGl0ZW0uZmluZ2VyID09PSAnc2lsdmVyJyA/ICcweDU4NkE4MicgOiAnMHhCMDc4MTYnKSwKICAgICAgZmlsdGVyVGV4dCh0ZXh0KGB0cmVuZC0ke2luZGV4fS50eHRgLCB0cmVuZFRleHQoaXRlbS50cmVuZCkpLCA2ODAsIHksIDIyLCBpdGVtLnRyZW5kID09PSAnZG93bicgPyAnMHgyNjhDNjgnIDogJzB4RDk0MzUwJyksCiAgICAgIGZpbHRlclRleHQodGV4dChgcG9zaXRpb24tJHtpbmRleH0udHh0YCwgYCR7TnVtYmVyKGl0ZW0ucG9zaXRpb24pIHx8IDB9JWApLCA4NzAsIHksIDIyLCAnMHgyNjMxM0QnKSwKICAgICk7CiAgfSk7CiAgZmlsdGVycy5wdXNoKAogICAgZmlsdGVyVGV4dCh0ZXh0KCdzaWduLnR4dCcsICfmjIfmoIfku5PlupMgwrcg6YeR5omL5oyH6Zi06Ziz6LCxJyksIDU0LCAxNTAwLCAyNCwgJzB4Mzk0NjU3JyksCiAgICBmaWx0ZXJUZXh0KHRleHQoJ25vdGljZS50eHQnLCAn5pWw5o2u5p2l6Ieq5LqS6IGU572R77yM5LuF5L6b5Y+C6ICD77yM5LiN5p6E5oiQ5oqV6LWE5bu66K6uJyksIDU0LCAxNTQyLCAyMCwgJzB4OEI5NUExJyksCiAgKTsKCiAgdHJ5IHsKICAgIGF3YWl0IHJ1bm5lcihwcm9jZXNzLmVudi5GRk1QRUdfUEFUSCB8fCAnZmZtcGVnJywgWwogICAgICAnLWhpZGVfYmFubmVyJywgJy1sb2dsZXZlbCcsICdlcnJvcicsICcteScsCiAgICAgICctZicsICdsYXZmaScsICctaScsIGBjb2xvcj1jPTB4RjZGN0Y5OnM9JHtXSURUSH14JHtIRUlHSFR9OnI9MTpkPTFgLAogICAgICAnLXZmJywgZmlsdGVycy5qb2luKCcsJyksICctZnJhbWVzOnYnLCAnMScsICctdXBkYXRlJywgJzEnLCBvdXRwdXQsCiAgICBdLCB7IHRpbWVvdXQ6IDMwMDAwIH0pOwogIH0gZmluYWxseSB7CiAgICBmcy5ybVN5bmMod29yaywgeyByZWN1cnNpdmU6IHRydWUsIGZvcmNlOiB0cnVlIH0pOwogIH0KICBpZiAoIWZzLmV4aXN0c1N5bmMob3V0cHV0KSB8fCBmcy5zdGF0U3luYyhvdXRwdXQpLnNpemUgPD0gMCkgdGhyb3cgbmV3IEVycm9yKCfph5HmiYvmjIfliIbkuqvlm77nlJ/miJDlpLHotKUnKTsKICByZXR1cm4gewogICAgcmVjb3JkLAogICAgcm93cywKICAgIGZpbGU6IG91dHB1dCwKICAgIHVybDogYCR7UFVCTElDX0JBU0VfVVJMfS91cGxvYWRzLyR7cGF0aC5iYXNlbmFtZShvdXRwdXQpfWAsCiAgICBnZW5lcmF0ZWRBdDogbm93LAogIH07Cn0KCmZ1bmN0aW9uIHdlYmhvb2tTdGF0dXMocmVzcG9uc2UsIHJlc3VsdCwgY2hhbm5lbCkgewogIGlmIChjaGFubmVsID09PSAnZGluZ1RhbGsnKSB7CiAgICBpZiAocmVzcG9uc2Uub2sgJiYgcmVzdWx0LmVycmNvZGUgPT09IDApIHJldHVybiB7IHN0YXRlOiAnc2VudCcsIGVycm9yOiAnJyB9OwogICAgcmV0dXJuIHsgc3RhdGU6ICdmYWlsZWQnLCBlcnJvcjogU3RyaW5nKHJlc3VsdC5lcnJtc2cgfHwgYEhUVFAgJHtyZXNwb25zZS5zdGF0dXN9YCkgfTsKICB9CiAgaWYgKHJlc3BvbnNlLm9rICYmIHJlc3VsdC5jb2RlID09PSAwKSByZXR1cm4geyBzdGF0ZTogJ3NlbnQnLCBlcnJvcjogJycgfTsKICByZXR1cm4geyBzdGF0ZTogJ2ZhaWxlZCcsIGVycm9yOiBTdHJpbmcocmVzdWx0Lm1zZyB8fCBgSFRUUCAke3Jlc3BvbnNlLnN0YXR1c31gKSB9Owp9Cgphc3luYyBmdW5jdGlvbiBzZW5kUG9zdGVyVG9DaGFubmVsKHsgY2hhbm5lbCwgc2V0dGluZ3MsIHBvc3RlciwgcmVxdWVzdCA9IGZldGNoIH0pIHsKICBjb25zdCB0b2tlbiA9IGNoYW5uZWwgPT09ICdkaW5nVGFsaycgPyBzZXR0aW5ncy5yZXBsYXlSb2JvdFRva2VuIDogc2V0dGluZ3MucmVwbGF5RmVpc2h1VG9rZW47CiAgaWYgKCF0b2tlbikgcmV0dXJuIHsgc3RhdGU6ICdkaXNhYmxlZCcsIGVycm9yOiAnJyB9OwogIGNvbnN0IHN1bW1hcnkgPSBgJHtwb3N0ZXIucmVjb3JkLmRhdGV9772cJHtmaW5nZXJUZXh0KHBvc3Rlci5yZWNvcmQuZmluZ2VyKX3vvZzpmLPosLEgJHtwb3N0ZXIucmVjb3JkLnlhbmd9Je+9nOmYtOiwsSAke3Bvc3Rlci5yZWNvcmQueWlufSXvvZzotovlir8gJHt0cmVuZFRleHQocG9zdGVyLnJlY29yZC50cmVuZCl9772c5bu66K6u5LuT5L2NICR7TnVtYmVyKHBvc3Rlci5yZWNvcmQucG9zaXRpb24pIHx8IDB9JWA7CiAgaWYgKGNoYW5uZWwgPT09ICdkaW5nVGFsaycpIHsKICAgIGNvbnN0IHVybCA9IGBodHRwczovL29hcGkuZGluZ3RhbGsuY29tL3JvYm90L3NlbmQ/YWNjZXNzX3Rva2VuPSR7ZW5jb2RlVVJJQ29tcG9uZW50KHRva2VuKX1gOwogICAgY29uc3QgcmVzcG9uc2UgPSBhd2FpdCByZXF1ZXN0KHVybCwgewogICAgICBtZXRob2Q6ICdQT1NUJywgcmVkaXJlY3Q6ICdlcnJvcicsIHNpZ25hbDogQWJvcnRTaWduYWwudGltZW91dCgxMDAwMCksCiAgICAgIGhlYWRlcnM6IHsgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyB9LAogICAgICBib2R5OiBKU09OLnN0cmluZ2lmeSh7IG1zZ3R5cGU6ICdtYXJrZG93bicsIG1hcmtkb3duOiB7IHRpdGxlOiAn6YeR5omL5oyH5YiG5Lqr5Zu+JywgdGV4dDogYCMjIyDph5HmiYvmjIfpmLTpmLPosLFcXG4ke3N1bW1hcnl9XFxuXFxuIVvph5HmiYvmjIfliIbkuqvlm75dKCR7cG9zdGVyLnVybH0pYCB9IH0pLAogICAgfSk7CiAgICByZXR1cm4gd2ViaG9va1N0YXR1cyhyZXNwb25zZSwgYXdhaXQgcmVzcG9uc2UuanNvbigpLmNhdGNoKCgpID0+ICh7fSkpLCBjaGFubmVsKTsKICB9CiAgY29uc3QgdXJsID0gYGh0dHBzOi8vb3Blbi5mZWlzaHUuY24vb3Blbi1hcGlzL2JvdC92Mi9ob29rLyR7ZW5jb2RlVVJJQ29tcG9uZW50KHRva2VuKX1gOwogIGNvbnN0IHJlc3BvbnNlID0gYXdhaXQgcmVxdWVzdCh1cmwsIHsKICAgIG1ldGhvZDogJ1BPU1QnLCByZWRpcmVjdDogJ2Vycm9yJywgc2lnbmFsOiBBYm9ydFNpZ25hbC50aW1lb3V0KDEwMDAwKSwKICAgIGhlYWRlcnM6IHsgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyB9LAogICAgYm9keTogSlNPTi5zdHJpbmdpZnkoeyBtc2dfdHlwZTogJ3Bvc3QnLCBjb250ZW50OiB7IHBvc3Q6IHsgemhfY246IHsgdGl0bGU6ICfph5HmiYvmjIfliIbkuqvlm74nLCBjb250ZW50OiBbCiAgICAgIFt7IHRhZzogJ3RleHQnLCB0ZXh0OiBzdW1tYXJ5IH1dLAogICAgICBbeyB0YWc6ICdhJywgdGV4dDogJ+afpeeci+mHkeaJi+aMh+WIhuS6q+WbvicsIGhyZWY6IHBvc3Rlci51cmwgfV0sCiAgICBdIH0gfSB9IH0pLAogIH0pOwogIHJldHVybiB3ZWJob29rU3RhdHVzKHJlc3BvbnNlLCBhd2FpdCByZXNwb25zZS5qc29uKCkuY2F0Y2goKCkgPT4gKHt9KSksIGNoYW5uZWwpOwp9CgpmdW5jdGlvbiBwb3N0ZXJTaWduYXR1cmUocmVjb3JkLCByZWNvcmRzKSB7CiAgY29uc3Qgc3RhYmxlUmVjb3JkcyA9IHNvcnRlZFJlY29yZHMoeyBnb2xkRmluZ2VyUmVjb3JkczogcmVjb3JkcyB9KS5zbGljZSgwLCBISVNUT1JZX0xJTUlUKS5tYXAoaXRlbSA9PiBbCiAgICBpdGVtLmRhdGUsCiAgICBpdGVtLnlhbmcsCiAgICBpdGVtLnlpbiwKICAgIGl0ZW0uZmluZ2VyLAogICAgaXRlbS50cmVuZCwKICAgIE51bWJlcihpdGVtLnBvc2l0aW9uKSB8fCAwLAogIF0pOwogIHJldHVybiBKU09OLnN0cmluZ2lmeShbCiAgICBQT1NURVJfVkVSU0lPTiwKICAgIHJlY29yZC5kYXRlLAogICAgcmVjb3JkLnlhbmcsCiAgICByZWNvcmQueWluLAogICAgcmVjb3JkLmZpbmdlciwKICAgIHJlY29yZC50cmVuZCwKICAgIE51bWJlcihyZWNvcmQucG9zaXRpb24pIHx8IDAsCiAgICBzdGFibGVSZWNvcmRzLAogIF0pOwp9CgpmdW5jdGlvbiBkZWxpdmVyeVN0YXR1cyhkYXRhLCBkYXRlKSB7CiAgY29uc3QgZGVsaXZlcnkgPSBkYXRhLmdvbGRTaGFyZUJvdERlbGl2ZXJpZXMgJiYgZGF0YS5nb2xkU2hhcmVCb3REZWxpdmVyaWVzW2RhdGVdOwogIHJldHVybiBkZWxpdmVyeSA/IHsKICAgIHN0YXRlOiBkZWxpdmVyeS5zdGF0ZSB8fCAncGVuZGluZycsCiAgICBlcnJvcjogZGVsaXZlcnkuZXJyb3IgfHwgJycsCiAgICB1cGRhdGVkQXQ6IE51bWJlcihkZWxpdmVyeS51cGRhdGVkQXQpIHx8IDAsCiAgICBjaGFubmVsczogZGVsaXZlcnkuY2hhbm5lbHMgfHwge30sCiAgfSA6IHsKICAgIHN0YXRlOiAncGVuZGluZycsCiAgICBlcnJvcjogJycsCiAgICB1cGRhdGVkQXQ6IDAsCiAgICBjaGFubmVsczoge30sCiAgfTsKfQoKZnVuY3Rpb24gcm9ib3RDb25maWd1cmF0aW9uKGRhdGEpIHsKICBjb25zdCBzZXR0aW5ncyA9IGRhdGEuc2V0dGluZ3MgfHwge307CiAgcmV0dXJuIHsKICAgIGRpbmdUYWxrOiBCb29sZWFuKHNldHRpbmdzLnJlcGxheVJvYm90VG9rZW4pLAogICAgZmVpc2h1OiBCb29sZWFuKHNldHRpbmdzLnJlcGxheUZlaXNodVRva2VuKSwKICB9Owp9CgpmdW5jdGlvbiBjcmVhdGVTZXJ2aWNlKHsgc3RvcmUgPSBkYiwgcmVxdWVzdCA9IGZldGNoLCBnZW5lcmF0b3IgPSBnZW5lcmF0ZVBvc3Rlciwgbm93ID0gRGF0ZS5ub3cgfSA9IHt9KSB7CiAgZnVuY3Rpb24gc3RhdGUoZGF0YSkgewogICAgZGF0YS5nb2xkU2hhcmVCb3REZWxpdmVyaWVzIHx8PSB7fTsKICAgIHJldHVybiBkYXRhLmdvbGRTaGFyZUJvdERlbGl2ZXJpZXM7CiAgfQogIGFzeW5jIGZ1bmN0aW9uIHBvc3Rlcih7IGZvcmNlID0gZmFsc2UgfSA9IHt9KSB7CiAgICBjb25zdCBkYXRhID0gc3RvcmUuZ2V0KCk7CiAgICBjb25zdCByZWNvcmQgPSBsYXRlc3RSZWNvcmQoZGF0YSk7CiAgICBpZiAoIXJlY29yZCkgdGhyb3cgbmV3IEVycm9yKCfmmoLml6Dlj6/liIbkuqvnmoTph5HmiYvmjIfmlbDmja4nKTsKICAgIGNvbnN0IHByZXZpb3VzID0gc3RhdGUoZGF0YSlbcmVjb3JkLmRhdGVdOwogICAgY29uc3Qgc2lnbmF0dXJlID0gcG9zdGVyU2lnbmF0dXJlKHJlY29yZCwgZGF0YS5nb2xkRmluZ2VyUmVjb3JkcyB8fCBbXSk7CiAgICBjb25zdCBjYWNoZWRGaWxlID0gcGF0aC5qb2luKFVQTE9BRF9ESVIsIGBnb2xkLXNoYXJlLSR7cmVjb3JkLmRhdGV9LnBuZ2ApOwogICAgaWYgKCFmb3JjZSAmJiBwcmV2aW91cz8ucG9zdGVyVXJsICYmIHByZXZpb3VzLnNpZ25hdHVyZSA9PT0gc2lnbmF0dXJlICYmIGZzLmV4aXN0c1N5bmMoY2FjaGVkRmlsZSkpIHsKICAgICAgcmV0dXJuIHsgcmVjb3JkLCBmaWxlOiBjYWNoZWRGaWxlLCB1cmw6IHByZXZpb3VzLnBvc3RlclVybCwgZ2VuZXJhdGVkQXQ6IHByZXZpb3VzLmdlbmVyYXRlZEF0IH07CiAgICB9CiAgICBjb25zdCByZXN1bHQgPSBhd2FpdCBnZW5lcmF0b3IoeyBkYXRhLCByZWNvcmQsIHJlY29yZHM6IGRhdGEuZ29sZEZpbmdlclJlY29yZHMgfHwgW10sIG5vdzogbm93KCkgfSk7CiAgICBzdGF0ZShkYXRhKVtyZWNvcmQuZGF0ZV0gPSB7CiAgICAgIC4uLihwcmV2aW91cyB8fCB7fSksIHBvc3RlclVybDogcmVzdWx0LnVybCwgZ2VuZXJhdGVkQXQ6IHJlc3VsdC5nZW5lcmF0ZWRBdCwgc2lnbmF0dXJlLAogICAgICBjaGFubmVsczogcHJldmlvdXM/LmNoYW5uZWxzIHx8IHt9LCBzdGF0ZTogcHJldmlvdXM/LnN0YXRlIHx8ICdwZW5kaW5nJywKICAgIH07CiAgICBhd2FpdCBzdG9yZS5zYXZlKCk7CiAgICByZXR1cm4gcmVzdWx0OwogIH0KICBhc3luYyBmdW5jdGlvbiBzZW5kKHsgbWFudWFsID0gZmFsc2UsIGZvcmNlID0gZmFsc2UsIGF1dG9LZXkgPSAnJyB9ID0ge30pIHsKICAgIGNvbnN0IGRhdGEgPSBzdG9yZS5nZXQoKTsKICAgIGNvbnN0IGN1cnJlbnQgPSBhd2FpdCBwb3N0ZXIoeyBmb3JjZTogZm9yY2UgfHwgbWFudWFsIH0pOwogICAgY29uc3QgZGVsaXZlcnkgPSBzdGF0ZShkYXRhKVtjdXJyZW50LnJlY29yZC5kYXRlXTsKICAgIGNvbnN0IGF1dG9tYXRpY0FscmVhZHlTZW50ID0gYXV0b0tleQogICAgICA/IGRlbGl2ZXJ5LnN0YXRlID09PSAnc2VudCcgJiYgZGVsaXZlcnkuYXV0b0tleSA9PT0gYXV0b0tleQogICAgICA6IGRlbGl2ZXJ5LnN0YXRlID09PSAnc2VudCc7CiAgICBpZiAoIW1hbnVhbCAmJiBhdXRvbWF0aWNBbHJlYWR5U2VudCkgcmV0dXJuIHsgLi4uZGVsaXZlcnksIHNraXBwZWQ6IHRydWUgfTsKICAgIGNvbnN0IHRhc2tzID0gYXdhaXQgUHJvbWlzZS5hbGxTZXR0bGVkKFsnZGluZ1RhbGsnLCAnZmVpc2h1J10ubWFwKGFzeW5jIGNoYW5uZWwgPT4gWwogICAgICBjaGFubmVsLAogICAgICBhd2FpdCBzZW5kUG9zdGVyVG9DaGFubmVsKHsgY2hhbm5lbCwgc2V0dGluZ3M6IGRhdGEuc2V0dGluZ3MgfHwge30sIHBvc3RlcjogY3VycmVudCwgcmVxdWVzdCB9KSwKICAgIF0pKTsKICAgIGNvbnN0IGNoYW5uZWxzID0ge307CiAgICBmb3IgKGNvbnN0IHRhc2sgb2YgdGFza3MpIHsKICAgICAgaWYgKHRhc2suc3RhdHVzID09PSAnZnVsZmlsbGVkJykgY2hhbm5lbHNbdGFzay52YWx1ZVswXV0gPSB0YXNrLnZhbHVlWzFdOwogICAgICBlbHNlIGNoYW5uZWxzW3Rhc2tzLmluZGV4T2YodGFzaykgPT09IDAgPyAnZGluZ1RhbGsnIDogJ2ZlaXNodSddID0geyBzdGF0ZTogJ2ZhaWxlZCcsIGVycm9yOiB0YXNrLnJlYXNvbj8ubWVzc2FnZSB8fCAn5Y+R6YCB5aSx6LSlJyB9OwogICAgfQogICAgY29uc3QgY29uZmlndXJlZCA9IE9iamVjdC52YWx1ZXMoY2hhbm5lbHMpLmZpbHRlcihpdGVtID0+IGl0ZW0uc3RhdGUgIT09ICdkaXNhYmxlZCcpOwogICAgY29uc3QgZmFpbHVyZXMgPSBPYmplY3QuZW50cmllcyhjaGFubmVscykKICAgICAgLmZpbHRlcigoWywgaXRlbV0pID0+IGl0ZW0uc3RhdGUgPT09ICdmYWlsZWQnKQogICAgICAubWFwKChbY2hhbm5lbCwgaXRlbV0pID0+IGAke2NoYW5uZWwgPT09ICdkaW5nVGFsaycgPyAn6ZKJ6ZKJJyA6ICfpo57kuaYnfe+8miR7aXRlbS5lcnJvciB8fCAn5Y+R6YCB5aSx6LSlJ31gKTsKICAgIGRlbGl2ZXJ5LmNoYW5uZWxzID0gY2hhbm5lbHM7CiAgICBkZWxpdmVyeS5lcnJvciA9IGZhaWx1cmVzLmpvaW4oJ++8mycpOwogICAgZGVsaXZlcnkuc3RhdGUgPSBjb25maWd1cmVkLmxlbmd0aCAmJiBjb25maWd1cmVkLmV2ZXJ5KGl0ZW0gPT4gaXRlbS5zdGF0ZSA9PT0gJ3NlbnQnKSA/ICdzZW50JwogICAgICA6IGNvbmZpZ3VyZWQuc29tZShpdGVtID0+IGl0ZW0uc3RhdGUgPT09ICdmYWlsZWQnKSA/ICdmYWlsZWQnIDogJ3BlbmRpbmcnOwogICAgaWYgKCFjb25maWd1cmVkLmxlbmd0aCkgZGVsaXZlcnkuc3RhdGUgPSAnZGlzYWJsZWQnOwogICAgZGVsaXZlcnkudXBkYXRlZEF0ID0gbm93KCk7CiAgICBkZWxpdmVyeS5tYW51YWwgPSBtYW51YWw7CiAgICBpZiAoIW1hbnVhbCAmJiBkZWxpdmVyeS5zdGF0ZSA9PT0gJ3NlbnQnICYmIGF1dG9LZXkpIGRlbGl2ZXJ5LmF1dG9LZXkgPSBhdXRvS2V5OwogICAgYXdhaXQgc3RvcmUuc2F2ZSgpOwogICAgcmV0dXJuIHsgLi4uZGVsaXZlcnksIHBvc3RlclVybDogY3VycmVudC51cmwsIGdlbmVyYXRlZEF0OiBjdXJyZW50LmdlbmVyYXRlZEF0IH07CiAgfQogIHJldHVybiB7IHBvc3Rlciwgc2VuZCB9Owp9Cgptb2R1bGUuZXhwb3J0cyA9IHsKICBXSURUSCwgSEVJR0hULCBsYXRlc3RSZWNvcmQsIHRyZW5kVGV4dCwgZmluZ2VyVGV4dCwKICBnZW5lcmF0ZVBvc3Rlciwgc2VuZFBvc3RlclRvQ2hhbm5lbCwgY3JlYXRlU2VydmljZSwgZGVsaXZlcnlTdGF0dXMsIHJvYm90Q29uZmlndXJhdGlvbiwKICAuLi5jcmVhdGVTZXJ2aWNlKCksCn07Cg==', 'base64').toString('utf8');

try {
  if (!fs.existsSync(path.join(root, 'src/gold-finger-sync.js'))) fail('请在 server 根目录执行，或把 server 根目录作为参数');
  backup();
  write('src/gold-share.js', goldShareSource);
  write('src/gold-finger-sync.js', patchSync(read('src/gold-finger-sync.js')));
  write('src/routes/public.js', patchPublic(read('src/routes/public.js')));
  write('src/db.js', patchDb(read('src/db.js')));
  validate();
  diagnoseShareDependencies();
  console.log(`金手指分享已安装。备份：${backupDir}`);
  console.log('请等待当前视频上传任务结束后执行：systemctl restart robot-api');
} catch (error) {
  try { restore(); } catch (_) {}
  console.error(`安装失败，已恢复文件：${error.message}`);
  process.exit(1);
}
