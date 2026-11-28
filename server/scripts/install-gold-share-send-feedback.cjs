#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(process.argv[2] || process.cwd());
const relative = 'public/admin/index.html';
const file = path.join(root, relative);
const backupDir = path.join(os.tmpdir(), `gold-share-feedback-${Date.now()}`);
const original = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
let source = original;

function insertAfter(anchor, addition, label) {
  const at = source.indexOf(anchor);
  if (at < 0) throw new Error(`找不到${label}`);
  if (source.includes(addition.trim())) return;
  source = `${source.slice(0, at + anchor.length)}${addition}${source.slice(at + anchor.length)}`;
}

insertAfter(
  '  .gold-sync-error { margin-top: 12px; padding: 10px 12px; color: #c6283d; font-size: 13px; background: #fff1f3; border-radius: 7px; }',
  "\n  .gold-share-send-result { margin-top:12px; padding:10px 12px; font-size:13px; border-radius:7px; }\n  .gold-share-send-result.success { color:#16734b; background:#eaf8f0; }\n  .gold-share-send-result.error { color:#c6283d; background:#fff1f3; }\n  .gold-share-send-result.pending { color:#8a6512; background:#fff8df; }",
  '分享结果样式',
);
insertAfter(
  'let _goldFingerSharing = false;',
  "\nlet _goldFingerShareMessage = '';\nlet _goldFingerShareMessageType = '';",
  '分享结果状态变量',
);

if (!source.includes('const shareMessage = _goldFingerShareMessage')) {
  const anchor = `    const channelItem = (key, label) => {
      const item = shareDelivery.channels && shareDelivery.channels[key] || {};
      const text = item.state === 'sent' ? '已发送' : item.state === 'failed' ? \`失败\${item.error ? \`：\${item.error}\` : ''}\` : item.state === 'disabled' ? '未配置' : '未发送';
      return \`<div class="gold-sync-item"><div class="label">\${label}</div><div class="value">\${esc(text)}</div></div>\`;
    };`;
  const at = source.indexOf(anchor);
  if (at < 0) throw new Error('找不到分享状态变量位置');
  const addition = `\n    const shareMessage = _goldFingerShareMessage
      ? \`<div id="goldShareSendResult" class="gold-share-send-result \${esc(_goldFingerShareMessageType || 'pending')}">\${esc(_goldFingerShareMessage)}</div>\`
      : '<div id="goldShareSendResult" class="gold-share-send-result pending" style="display:none"></div>';`;
  source = `${source.slice(0, at + anchor.length)}${addition}${source.slice(at + anchor.length)}`;
}

if (!source.includes('${shareMessage}')) {
  const marker = '${shareDelivery.error ? `<div class="gold-sync-error">发送原因：${esc(shareDelivery.error)}</div>` : \'\'}';
  const at = source.indexOf(marker);
  if (at < 0) throw new Error('找不到分享结果卡片位置');
  const insertAt = at + marker.length;
  source = `${source.slice(0, insertAt)}\n        \${shareMessage}${source.slice(insertAt)}`;
}

const replacement = `function resendGoldShareFromAdmin() {
  if (_goldFingerSharing) return;
  _goldFingerSharing = true;
  _goldFingerShareMessage = '正在生成分享图并发送，请稍候…';
  _goldFingerShareMessageType = 'pending';
  const button = document.getElementById('goldShareResendButton');
  const resultBox = document.getElementById('goldShareSendResult');
  if (button) { button.disabled = true; button.textContent = '发送中…'; }
  if (resultBox) {
    resultBox.style.display = 'block';
    resultBox.className = 'gold-share-send-result pending';
    resultBox.textContent = _goldFingerShareMessage;
  }
  api('/api/admin/gold-finger/share/resend', { method: 'POST', body: '{}' })
    .then((result) => {
      const state = result && result.delivery && result.delivery.state;
      const success = state === 'sent';
      _goldFingerShareStatus = result;
      _goldFingerShareMessage = success
        ? '发送成功：钉钉、飞书已收到金手指分享图'
        : (state === 'disabled' ? '发送失败：尚未配置机器人' : \`发送失败：\${result?.delivery?.error || '机器人未确认发送成功'}\`);
      _goldFingerShareMessageType = success ? 'success' : 'error';
      showAdminToast(_goldFingerShareMessage, success ? 'success' : 'error');
      const box = document.getElementById('goldShareSendResult');
      if (box) {
        box.style.display = 'block';
        box.className = \`gold-share-send-result \${_goldFingerShareMessageType}\`;
        box.textContent = _goldFingerShareMessage;
      }
      renderGoldFinger().catch(() => {});
    })
    .catch((error) => {
      _goldFingerShareMessage = \`发送失败：\${error.message || '接口请求失败'}\`;
      _goldFingerShareMessageType = 'error';
      showAdminToast(_goldFingerShareMessage, 'error');
      const box = document.getElementById('goldShareSendResult');
      if (box) {
        box.style.display = 'block';
        box.className = 'gold-share-send-result error';
        box.textContent = _goldFingerShareMessage;
      }
    })
    .finally(() => {
      _goldFingerSharing = false;
      const currentButton = document.getElementById('goldShareResendButton');
      if (currentButton) {
        currentButton.disabled = false;
        currentButton.textContent = '补发到机器人';
      }
    });
}

function saveGoldBanners`;

const functionPattern = /function resendGoldShareFromAdmin\(\) \{[\s\S]*?\n\}\n\nfunction saveGoldBanners/;
if (!functionPattern.test(source)) throw new Error('找不到补发函数');
source = source.replace(functionPattern, replacement);

for (const script of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
  new vm.Script(script[1]);
}

fs.mkdirSync(backupDir, { recursive: true });
fs.writeFileSync(path.join(backupDir, 'index.html'), original);
const temporary = `${file}.tmp-${process.pid}`;
try {
  fs.writeFileSync(temporary, source);
  fs.renameSync(temporary, file);
  console.log(`后台发送结果回调已更新。备份：${backupDir}`);
} catch (error) {
  fs.writeFileSync(file, original);
  fs.rmSync(temporary, { force: true });
  throw error;
}
