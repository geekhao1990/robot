let sentimentSummaryRevision = 0;
let sentimentSummaryImage = '';
let sentimentSummaryData = null;
let sentimentSummaryTemplate = 'classic';

const SENTIMENT_SUMMARY_TEMPLATE_FALLBACKS = [
  { key: 'classic', label: '经典白底表格' },
  { key: 'cyber', label: '暗黑赛博风' },
  { key: 'tabloid', label: '大字报八卦风' },
  { key: 'game', label: '游戏波动榜风' },
];

const SENTIMENT_SUMMARY_CSS = `
.ss-page{max-width:1500px}
.ss-steps{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}
.ss-template-row{display:flex;align-items:center;gap:12px;margin:0 0 18px;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px}
.ss-template-row label{color:#475569;font-size:13px;font-weight:700}
.ss-template-row select{min-width:220px;height:38px;padding:0 34px 0 12px;color:#0f172a;background:#fff;border:1px solid #cbd5e1;border-radius:7px;font:700 14px/1 "Microsoft YaHei","PingFang SC",sans-serif}
.ss-template-row span{color:#8490a2;font-size:12px}
.ss-workbench{margin-top:22px;display:grid;grid-template-columns:minmax(260px,360px) minmax(0,1fr);gap:20px;align-items:start}
.ss-card{padding:20px;background:#fff;border:1px solid #e8eaee;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.04)}
.ss-card h3{margin-bottom:10px}
.ss-source-preview{display:flex;min-height:260px;margin-top:14px;align-items:center;justify-content:center;overflow:hidden;background:#f7f8fa;border:1px dashed #d8dbe2;border-radius:10px;color:#a0a5ae;text-align:center}
.ss-source-preview img{display:block;width:100%;max-height:520px;object-fit:contain}
.ss-notice{margin:8px 0 14px;padding:11px 13px;color:#6c5830;font-size:13px;line-height:1.65;background:#fff9e9;border:1px solid #f1dfac;border-radius:8px}
.ss-notice.ok{color:#35614c;background:#f1faf5;border-color:#bce3cd}
.ss-meta{display:grid;grid-template-columns:minmax(210px,1.4fr) repeat(5,minmax(110px,1fr));gap:10px;margin:4px 0 16px}
.ss-field label{display:block;margin-bottom:5px;color:#777;font-size:12px}
.ss-field input,.ss-field textarea,.ss-table input,.ss-table textarea{width:100%;border:1px solid #dfe2e8;border-radius:6px;background:#fff;font:13px/1.4 "Microsoft YaHei","PingFang SC",sans-serif}
.ss-field input{height:38px;padding:7px 9px}
.ss-table-wrap{overflow:auto;border:1px solid #e1e4e8;border-radius:10px}
.ss-table{min-width:1210px;margin:0;border:0;border-radius:0;box-shadow:none}
.ss-table th{padding:9px 6px;color:#334155;background:#eef5fc;font-size:13px;text-align:center;white-space:nowrap}
.ss-table td{padding:6px;text-align:center;vertical-align:middle;border-bottom:1px solid #edf0f3;background:#f8fbff}
.ss-table tr:nth-child(even) td{background:#f2f7fb}
.ss-table td input{height:36px;padding:6px 7px;text-align:center}
.ss-table td textarea{min-height:44px;padding:6px 7px;resize:vertical}
.ss-table td.ss-avatar-cell{width:90px;background:#fff}
.ss-table td.ss-name-cell{width:150px;background:#fff}
.ss-table td.ss-name-cell input{color:#153b82;font-weight:600}
.ss-table td.ss-mental-cell{width:280px}
.ss-table td.ss-mental-cell textarea{text-align:left}
.ss-table th:last-child,.ss-table td.ss-actions{position:sticky;right:0;z-index:2;box-shadow:-1px 0 0 #e1e4e8,-10px 0 14px -16px rgba(15,23,42,.35)}
.ss-table th:last-child{z-index:3}
.ss-table tr td.ss-actions{width:112px;white-space:nowrap;background:#f8fbff}
.ss-table tr:nth-child(even) td.ss-actions{background:#f2f7fb}
.ss-avatar-editor{display:flex;flex-direction:column;align-items:center;gap:5px}
.ss-avatar-preview{width:50px;height:50px;overflow:hidden;background:#e6eef7;border:1px solid #d6dde6;border-radius:5px}
.ss-avatar-preview img{display:block;width:100%;height:100%;object-fit:cover;object-position:center 31%}
.ss-avatar-upload{position:relative;overflow:hidden;padding:3px 7px;color:#666;font-size:11px;background:#fff;border:1px solid #d9dde3;border-radius:5px;cursor:pointer}
.ss-avatar-upload input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.ss-row-tools{display:flex;flex-direction:column;align-items:stretch;gap:5px}
.ss-row-tools button{white-space:nowrap}
.ss-output{margin-top:22px}
.ss-output img{display:block;width:min(100%,760px);margin-top:16px;border:1px solid #eceef2;border-radius:8px}
@media(max-width:1100px){.ss-workbench{grid-template-columns:1fr}.ss-meta{grid-template-columns:repeat(2,minmax(0,1fr));overflow:auto}}
`;

function sentimentSummaryEscape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function normalizeSentimentSummaryData(data) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const market = source.market && typeof source.market === 'object' ? source.market : {};
  return {
    date: String(source.date || ''),
    market: {
      shanghai: String(market.shanghai || ''),
      shenzhen: String(market.shenzhen || ''),
      chinext: String(market.chinext || ''),
      star: String(market.star || ''),
      median: String(market.median || ''),
    },
    rows: (Array.isArray(source.rows) ? source.rows : []).map(row => ({
      name: String(row?.name || ''),
      strength: String(row?.strength || ''),
      performance: String(row?.performance || ''),
      change: String(row?.change || ''),
      recentState: String(row?.recentState || ''),
      mentalState: String(row?.mentalState || ''),
      avatar: String(row?.avatar || ''),
    })),
    warnings: Array.isArray(source.warnings) ? source.warnings.map(String) : [],
  };
}

function sentimentSummaryDate() {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
}

function sentimentSummaryTemplateOptions() {
  const options = typeof SENTIMENT_TEMPLATE_OPTIONS !== 'undefined'
    ? SENTIMENT_TEMPLATE_OPTIONS
    : SENTIMENT_SUMMARY_TEMPLATE_FALLBACKS;
  return options.map(option => (
    `<option value="${sentimentSummaryEscape(option.key)}"${option.key === sentimentSummaryTemplate ? ' selected' : ''}>${sentimentSummaryEscape(option.label)}</option>`
  )).join('');
}

function renderSentimentSummary() {
  sentimentSummaryRevision++;
  sentimentSummaryImage = '';
  sentimentSummaryData = null;
  sentimentSummaryTemplate = 'classic';
  document.getElementById('content').innerHTML = `<div class="ss-page">
    <button class="btn-sm" onclick="switchView('aiMedia')">← 返回AI自媒体</button>
    <h2 style="margin-top:16px">情绪汇总图生成</h2>
    <p class="hint" style="margin-top:8px">上传情绪汇总截图，DeepSeek提取为可编辑表格；识别不足时可修改、新增整行、删除整行。三套风格输出1080×1440，经典白底沿用原版比例并整体等比缩放到1440高。</p>
    <p style="margin:16px 0">图片会直接发送DeepSeek，可能产生接口费用。识别缺项会保持空白，不会用0代替。</p>
    <p id="sentimentSummaryConfig">正在检查接口配置…</p>
    <div class="ss-steps">
      <input id="sentimentSummaryFile" type="file" accept="image/png,image/jpeg" onchange="loadSentimentSummaryImage(this)" />
      <button id="sentimentSummaryRecognize" class="btn-primary" onclick="recognizeSentimentSummary(this)" disabled>识别并提取数据</button>
      <button class="btn-sm" onclick="startBlankSentimentTable()">手动新建空白表</button>
    </div>
    <div class="ss-steps">
      <button class="btn-sm" onclick="sentimentPublication('draft',this)">保存草稿</button>
      <button class="btn-primary" onclick="sentimentPublication('publish',this)">发布到小程序</button>
      <button class="btn-sm" onclick="sentimentPublication('withdraw',this)">撤回当前发布</button>
      <select id="ssHistory"></select>
      <button class="btn-sm" onclick="sentimentPublication('load',this)">载入草稿或历史</button>
      <span id="ssActive"></span>
    </div>
    <div class="ss-template-row">
      <label for="sentimentSummaryTemplate">图片模板</label>
      <select id="sentimentSummaryTemplate" onchange="updateSentimentSummaryTemplate(this.value)">${sentimentSummaryTemplateOptions()}</select>
      <span>四套模板都会生成每日随机的 4×4px 方块：上边缘黄色、下边缘黑色；背景及红绿底色也会随机浮动。</span>
    </div>
    <style>${SENTIMENT_SUMMARY_CSS}</style>
    <div class="ss-workbench">
      <section class="ss-card">
        <h3>原图对照</h3>
        <p class="hint">点击选择截图，压缩后用于识图。</p>
        <div class="ss-source-preview" id="sentimentSummarySource">尚未选择图片</div>
      </section>
      <section class="ss-card">
        <h3>可编辑数据</h3>
        <p id="sentimentSummaryNotice" class="ss-notice">上传截图后识别；也可以直接手动新建表格。</p>
        <div id="sentimentSummaryEditor"></div>
      </section>
    </div>
    <div id="sentimentSummaryOutput" class="ss-output"></div>
  </div>`;
  const page = typeof adminPage === 'undefined' ? null : adminPage;
  refreshSentimentHistory().catch(e=>showAdminToast(e.message,'error'));
  api('/api/admin/ladder/sentiment/config', page ? { signal: page.controller.signal } : {}).then(config => {
    if (page && page !== adminPage) return;
    const element = document.getElementById('sentimentSummaryConfig');
    if (element) element.textContent = `DeepSeek：${config.deepseekConfigured ? '已配置' : '未配置'}；模型：${config.model}。未配置时仍可手动新建表格。`;
  }).catch(error => {
    if (!page || page === adminPage) showAdminToast(error.message || '读取识别配置失败', 'error');
  });
}

async function refreshSentimentHistory() {
  const history=await api('/api/admin/ladder/sentiment/history');
  const list=document.getElementById('ssHistory');
  if (!list) return;
  list.replaceChildren();
  if (history.draft) list.add(new Option('最近草稿','draft'));
  for (const item of history.list) list.add(new Option(item.date+' · v'+item.version,item.id));
  const active=history.list.find(p=>p.id===history.active);
  const label=document.getElementById('ssActive');
  label.dataset.id=history.active||'';
  label.textContent=active?'已发布 '+active.date+' · v'+active.version:'尚未发布';
}

async function sentimentPublication(action,button) {
  button.disabled=true;
  try {
    const base='/api/admin/ladder/sentiment/';
    if (action==='load') {
      const id=document.getElementById('ssHistory').value;
      if (!id) throw Error('没有可载入的数据');
      if (sentimentSummaryData && !confirm('用选中记录替换当前编辑内容？')) return;
      const result=await api(base+'load?id='+encodeURIComponent(id));
      if (!button.isConnected) return;
      sentimentSummaryRevision++;
      sentimentSummaryData=normalizeSentimentSummaryData(result.data);
      renderSentimentSummaryEditor();
      clearSentimentSummaryOutput();
      return;
    }
    const id=document.getElementById('ssActive').dataset.id;
    if (action==='withdraw') {
      if (!id) throw Error('暂无发布');
      if (!confirm('撤回当前小程序数据？')) return;
    } else {
      if (!sentimentSummaryData) throw Error('请先创建数据表');
      if (action==='publish') {
        validateSentimentSummaryData(sentimentSummaryData);
        if (!confirm('已核对全部数据，确认替换小程序当前榜单？')) return;
      }
    }
    await api(base+action,{method:'POST',body:JSON.stringify(action==='withdraw'?{id}:{data:sentimentSummaryData})});
    await refreshSentimentHistory();
    showAdminToast({publish:'已发布',draft:'已保存草稿',withdraw:'已撤回'}[action]);
  } catch(e) {showAdminToast(e.message,'error');}
  finally {button.disabled=false;}
}

function clearSentimentSummaryOutput() {
  const output = document.getElementById('sentimentSummaryOutput');
  if (output) output.innerHTML = '';
}

function updateSentimentSummaryTemplate(value) {
  sentimentSummaryTemplate = sentimentNormalizeTemplate(value);
  clearSentimentSummaryOutput();
}

function invalidateSentimentSummary(resetData = false) {
  sentimentSummaryRevision++;
  clearSentimentSummaryOutput();
  if (resetData) sentimentSummaryData = null;
}

async function loadSentimentSummaryImage(input) {
  invalidateSentimentSummary(true);
  sentimentSummaryImage = '';
  const button = document.getElementById('sentimentSummaryRecognize');
  button.disabled = true;
  button.textContent = '识别并提取数据';
  document.getElementById('sentimentSummarySource').textContent = '尚未选择图片';
  document.getElementById('sentimentSummaryEditor').innerHTML = '';
  const file = input.files && input.files[0];
  if (!file) return;
  const revision = sentimentSummaryRevision;
  try {
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      throw new Error('请选择10MB以内PNG/JPG');
    }
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1800 / image.width, 3500 / image.height);
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    let url = canvas.toDataURL('image/jpeg', 0.9);
    for (let quality = 0.8; url.length > 900000 && quality >= 0.4; quality -= 0.1) {
      url = canvas.toDataURL('image/jpeg', quality);
    }
    if (url.length > 900000) throw new Error('图片过大，请裁剪后上传');
    if (revision !== sentimentSummaryRevision) return;
    sentimentSummaryImage = url;
    document.getElementById('sentimentSummarySource').innerHTML = `<img src="${url}" alt="待识别的情绪汇总截图" />`;
    document.getElementById('sentimentSummaryNotice').textContent = '截图已就绪，点击“识别并提取数据”。';
    button.disabled = false;
  } catch (error) {
    showAdminToast(error.message || '读取图片失败', 'error');
  }
}

function startBlankSentimentTable() {
  invalidateSentimentSummary();
  sentimentSummaryData = {
    date: sentimentSummaryDate(),
    market: { shanghai: '', shenzhen: '', chinext: '', star: '', median: '' },
    rows: [{
      name: '', strength: '', performance: '', change: '', recentState: '', mentalState: '', avatar: '',
    }],
    warnings: [],
  };
  renderSentimentSummaryEditor();
  document.getElementById('sentimentSummaryNotice').textContent = '空白表已创建，请填写昵称和数据；可继续新增或删除整行。';
}

async function recognizeSentimentSummary(button) {
  if (!sentimentSummaryImage) return;
  invalidateSentimentSummary(true);
  const revision = sentimentSummaryRevision;
  button.disabled = true;
  button.textContent = '识别中，请稍候…';
  try {
    const result = await api('/api/admin/ladder/sentiment/recognize', {
      method: 'POST',
      body: JSON.stringify({ image: sentimentSummaryImage }),
    });
    if (revision !== sentimentSummaryRevision) return;
    sentimentSummaryData = normalizeSentimentSummaryData(result.data);
    renderSentimentSummaryEditor();
    const warnings = sentimentSummaryData.warnings || [];
    document.getElementById('sentimentSummaryNotice').textContent = [
      result.warning || '请逐行核对数据。',
      warnings.length ? `识别提醒：${warnings.join('；')}` : '',
    ].filter(Boolean).join(' ');
    showAdminToast(`已提取${sentimentSummaryData.rows.length}行，请人工核对`);
  } catch (error) {
    showAdminToast(error.message || '识别失败', 'error');
  } finally {
    button.disabled = false;
    button.textContent = '识别并提取数据';
  }
}

function sentimentSummaryMetaHtml(data) {
  const field = (key, label, value) => `<div class="ss-field"><label>${label}</label><input value="${sentimentSummaryEscape(value)}" oninput="updateSentimentMarket('${key}',this.value)" /></div>`;
  return `<div class="ss-meta">
    <div class="ss-field"><label>标题日期</label><input value="${sentimentSummaryEscape(data.date)}" oninput="updateSentimentDate(this.value)" placeholder="例如 2026年12月8日" /></div>
    ${field('shanghai', '沪', data.market.shanghai)}
    ${field('shenzhen', '深', data.market.shenzhen)}
    ${field('chinext', '创', data.market.chinext)}
    ${field('star', '科创', data.market.star)}
    ${field('median', '中位数', data.market.median)}
  </div>`;
}

function sentimentSummaryAvatar(row) {
  return typeof sentimentAvatarUrl === 'function' ? sentimentAvatarUrl(row) : String(row.avatar || '');
}

function renderSentimentSummaryEditor() {
  const editor = document.getElementById('sentimentSummaryEditor');
  if (!editor) return;
  if (!sentimentSummaryData) {
    editor.innerHTML = '<div class="ai-result-empty">先上传截图识别，或手动新建空白表。</div>';
    return;
  }
  const rows = sentimentSummaryData.rows || [];
  const rowHtml = rows.map((row, index) => {
    const avatar = sentimentSummaryAvatar(row);
    return `<tr>
      <td class="ss-avatar-cell"><div class="ss-avatar-editor">
        <div class="ss-avatar-preview"><img id="sentimentAvatarPreview${index}" src="${sentimentSummaryEscape(avatar)}" alt="" /></div>
        <label class="ss-avatar-upload">换头像<input type="file" accept="image/png,image/jpeg,image/webp" onchange="updateSentimentAvatar(${index},this)" /></label>
      </div></td>
      <td class="ss-name-cell"><input value="${sentimentSummaryEscape(row.name)}" placeholder="昵称" oninput="updateSentimentField(${index},'name',this.value)" /></td>
      <td><input value="${sentimentSummaryEscape(row.strength)}" placeholder="现有实力" oninput="updateSentimentField(${index},'strength',this.value)" /></td>
      <td><input value="${sentimentSummaryEscape(row.performance)}" placeholder="今日表现" oninput="updateSentimentField(${index},'performance',this.value)" /></td>
      <td><input value="${sentimentSummaryEscape(row.change)}" placeholder="今日波动" oninput="updateSentimentField(${index},'change',this.value)" /></td>
      <td><input value="${sentimentSummaryEscape(row.recentState)}" placeholder="近期状态" oninput="updateSentimentField(${index},'recentState',this.value)" /></td>
      <td class="ss-mental-cell"><textarea placeholder="今日精神状态" oninput="updateSentimentField(${index},'mentalState',this.value)">${sentimentSummaryEscape(row.mentalState)}</textarea></td>
      <td class="ss-actions"><div class="ss-row-tools">
        <button class="btn-sm del" onclick="deleteSentimentRow(${index})">删除整行</button>
        ${row.avatar ? `<button class="btn-sm" onclick="clearSentimentAvatar(${index})">恢复匹配头像</button>` : ''}
      </div></td>
    </tr>`;
  }).join('');
  editor.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px">
      <span class="hint">当前${rows.length}行；生成图片时自动按今日波动从大到小排序，非数字默认0%并显示白底。</span>
      <button class="btn-sm" onclick="addSentimentRow()">＋ 新增整行</button>
    </div>
    ${sentimentSummaryMetaHtml(sentimentSummaryData)}
    <div class="ss-table-wrap"><table class="ss-table">
      <thead><tr><th>头像</th><th>昵称</th><th>现有实力</th><th>今日表现</th><th>今日波动</th><th>近期状态</th><th>今日精神状态</th><th>操作</th></tr></thead>
      <tbody>${rowHtml || '<tr><td colspan="8" style="padding:26px;color:#999">暂无数据行，请点击“新增整行”。</td></tr>'}</tbody>
    </table></div>
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;margin-top:16px">
      <button class="btn-sm" onclick="addSentimentRow()">＋ 新增整行</button>
      <button id="sentimentSummaryConfirm" class="btn-primary" onclick="confirmSentimentSummary(this)">确认数据并生成图片</button>
    </div>`;
}

function updateSentimentDate(value) {
  if (sentimentSummaryData) sentimentSummaryData.date = value;
}

function updateSentimentMarket(key, value) {
  if (sentimentSummaryData?.market && Object.prototype.hasOwnProperty.call(sentimentSummaryData.market, key)) {
    sentimentSummaryData.market[key] = value;
  }
}

function updateSentimentField(index, field, value) {
  const row = sentimentSummaryData?.rows?.[index];
  if (!row || !['name', 'strength', 'performance', 'change', 'recentState', 'mentalState'].includes(field)) return;
  row[field] = value;
  if (field === 'name') {
    const preview = document.getElementById(`sentimentAvatarPreview${index}`);
    if (preview) preview.src = sentimentSummaryAvatar(row);
  }
}

function addSentimentRow() {
  if (!sentimentSummaryData) {
    startBlankSentimentTable();
    return;
  }
  if (sentimentSummaryData.rows.length >= 40) return showAdminToast('最多40行，请拆分生成', 'error');
  sentimentSummaryData.rows.push({
    name: '', strength: '', performance: '', change: '', recentState: '', mentalState: '', avatar: '',
  });
  renderSentimentSummaryEditor();
  clearSentimentSummaryOutput();
}

function deleteSentimentRow(index) {
  const row = sentimentSummaryData?.rows?.[index];
  if (!row) return;
  if (row.name && !confirm(`确定删除「${row.name}」这一整行吗？`)) return;
  sentimentSummaryData.rows.splice(index, 1);
  renderSentimentSummaryEditor();
  clearSentimentSummaryOutput();
}

function clearSentimentAvatar(index) {
  const row = sentimentSummaryData?.rows?.[index];
  if (!row) return;
  row.avatar = '';
  renderSentimentSummaryEditor();
}

async function updateSentimentAvatar(index, input) {
  const row = sentimentSummaryData?.rows?.[index];
  const file = input.files && input.files[0];
  if (!row || !file) return;
  try {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) throw new Error('请选择8MB以内图片');
    const image = await createImageBitmap(file);
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    const scale = Math.max(size / image.width, size / image.height);
    const sourceWidth = size / scale;
    const sourceHeight = size / scale;
    ctx.drawImage(
      image,
      (image.width - sourceWidth) / 2,
      (image.height - sourceHeight) * 0.31,
      sourceWidth,
      sourceHeight,
      0,
      0,
      size,
      size,
    );
    image.close();
    row.avatar = canvas.toDataURL('image/jpeg', 0.82);
    renderSentimentSummaryEditor();
    clearSentimentSummaryOutput();
  } catch (error) {
    showAdminToast(error.message || '头像处理失败', 'error');
  }
}

function validateSentimentSummaryData(data) {
  if (!String(data?.date || '').trim()) throw new Error('请填写标题日期');
  if (!Array.isArray(data?.rows) || !data.rows.length) throw new Error('请至少保留1行数据');
  data.rows.forEach((row, index) => {
    if (!String(row.name || '').trim()) throw new Error(`第${index + 1}行昵称不能为空，请补充或删除该行`);
  });
}

function sentimentChangeValue(row) {
  return sentimentParseChange(row?.change).value;
}

function sortSentimentRowsByChange(rows) {
  return rows
    .map((row, index) => ({ row, index, value: sentimentChangeValue(row) }))
    .sort((left, right) => {
      return right.value - left.value || left.index - right.index;
    })
    .map(item => item.row);
}

async function confirmSentimentSummary(button) {
  const revision = sentimentSummaryRevision;
  try {
    if (!sentimentSummaryData) throw new Error('请先识别或新建数据表');
    validateSentimentSummaryData(sentimentSummaryData);
    if (!confirm('已对照原图核对日期、指数和每一行数据，确认生成情绪汇总图？')) return;
    sentimentSummaryData.rows = sortSentimentRowsByChange(sentimentSummaryData.rows);
    renderSentimentSummaryEditor();
    clearSentimentSummaryOutput();
    button.disabled = true;
    const result = await api('/api/admin/ladder/sentiment/confirm', {
      method: 'POST',
      body: JSON.stringify({ confirmed: true, data: sentimentSummaryData }),
    });
    if (revision !== sentimentSummaryRevision) return;
    const watermark = prompt('请确认本次图片水印，可修改；留空则不显示水印。', '指标仓库');
    if (watermark === null) return;
    if (watermark.trim().length > 30) throw new Error('水印请控制在30字以内');
    if (document.fonts) await document.fonts.ready;
    const data = normalizeSentimentSummaryData(result.data);
    data.rows = sortSentimentRowsByChange(data.rows);
    const canvas = await drawSentimentSummary(data, watermark.trim(), undefined, sentimentSummaryTemplate);
    if (revision !== sentimentSummaryRevision) return;
    const squares = sentimentDailyEdgeSquares(canvas.width, canvas.height, data.date);
    const url = canvas.toDataURL('image/png');
    const output = document.getElementById('sentimentSummaryOutput');
    output.innerHTML = '';
    const position = document.createElement('p');
    position.className = 'ss-notice ok';
    position.textContent = `黑方块位置：${squares.map(square => {
      const edge = square.edge === 'top' ? '上边缘' : '下边缘';
      const corner = square.x < canvas.width / 2 ? '左侧' : '右侧';
      const color = square.edge === 'top' ? '黄色' : '黑色';
      return `${edge}${corner}${color}方块，左上角 x=${square.x}，y=${square.y}`;
    }).join('；')}；每个 ${squares[0].size}×${squares[0].size}px；画布 ${canvas.width}×${canvas.height}px`;
    output.appendChild(position);
    const link = document.createElement('a');
    link.href = url;
    link.download = `情绪汇总-${data.date || '未命名'}-${sentimentTemplateLabel(sentimentSummaryTemplate)}.png`;
    link.textContent = '下载PNG';
    link.className = 'btn-primary';
    output.appendChild(link);
    const image = document.createElement('img');
    image.src = url;
    image.alt = '情绪汇总图效果预览';
    output.appendChild(image);
    showAdminToast(`已生成${sentimentTemplateLabel(sentimentSummaryTemplate)}`);
  } catch (error) {
    showAdminToast(error.message || '生成失败', 'error');
  } finally {
    button.disabled = false;
  }
}
