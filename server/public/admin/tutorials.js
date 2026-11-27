let tutorialItems = [];
function renderTutorials() {
  return loadAdminView('tutorials', read => read('/api/admin/tutorials'), items => {
    tutorialItems = items;
    const root = document.getElementById('content');
    root.innerHTML = `<div class="toolbar"><span>小程序「怎么用」 · 排序数字越小越靠前</span><button class="btn-primary" id="tutorialAdd">新增教程</button></div>
      <table><thead><tr><th>封面</th><th>标题</th><th>排序</th><th>状态</th><th>操作</th></tr></thead><tbody>${tutorialItems.map((v, i) => `<tr><td>${v.cover ? `<img loading="lazy" decoding="async" fetchpriority="low" src="${esc(v.cover)}" alt="教程封面">` : '无封面'}</td><td>${esc(v.title)}</td><td>${v.sort}</td><td>${v.enabled ? '已上架' : '已下架'}</td><td><button class="btn-sm" data-edit="${i}">编辑</button><button class="btn-sm" data-toggle="${i}">${v.enabled ? '下架' : '上架'}</button><button class="btn-sm del" data-delete="${i}">删除</button></td></tr>`).join('') || '<tr><td colspan="5">还没有教程，点击“新增教程”添加。</td></tr>'}</tbody></table>`;
    document.getElementById('tutorialAdd').onclick = () => editTutorial();
    root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editTutorial(tutorialItems[b.dataset.edit]));
    root.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => mutateTutorial(b, tutorialItems[b.dataset.toggle], false));
    root.querySelectorAll('[data-delete]').forEach(b => b.onclick = () => mutateTutorial(b, tutorialItems[b.dataset.delete], true));
  });
}
function editTutorial(item = {}) {
  openModal(item.id ? '编辑教程' : '新增教程', `
    <div class="field"><label>标题</label><input id="tutorialTitle" maxlength="120" value="${esc(item.title || '')}"></div>
    <div class="field"><label>封面图片地址（选填）</label><input id="tutorialCover" value="${esc(item.cover || '')}" placeholder="https://…"></div>
    <div class="field"><label>视频地址</label><input id="tutorialUrl" value="${esc(item.url || '')}" placeholder="https://…/video.mp4"><div class="hint">填写可直接播放的HTTPS视频链接，不是网盘分享链接。视频域名需在微信小程序后台配置。</div></div>
    <div class="field"><label>排序（越小越靠前）</label><input id="tutorialSort" type="number" step="1" value="${Number(item.sort) || 0}"></div>
    <div class="field"><label>状态</label><select id="tutorialEnabled"><option value="false" ${!item.enabled ? 'selected' : ''}>下架</option><option value="true" ${item.enabled ? 'selected' : ''}>上架</option></select></div>
    <div id="tutorialError" class="err" role="alert"></div>`, async () => {
      const button = document.getElementById('modalOk');
      if (button.disabled) return;
      const value = id => document.getElementById(id).value.trim();
      const data = { title: value('tutorialTitle'), cover: value('tutorialCover'), url: value('tutorialUrl'), sort: Number(value('tutorialSort')), enabled: value('tutorialEnabled') === 'true' };
      button.disabled = true;
      try {
        await api('/api/admin/tutorials' + (item.id ? '/' + encodeURIComponent(item.id) : ''), { method: item.id ? 'PUT' : 'POST', body: JSON.stringify(data) });
        closeModal(); renderTutorials();
      } catch (e) { const el = document.getElementById('tutorialError'); if (el) el.textContent = e.message; }
      finally { button.disabled = false; }
    });
}
async function mutateTutorial(button, item, remove) {
  if (remove && !confirm('确定删除教程“' + item.title + '”？不会删除视频源文件。')) return;
  button.disabled = true;
  try {
    await api('/api/admin/tutorials/' + encodeURIComponent(item.id), { method: remove ? 'DELETE' : 'PUT', ...(remove ? {} : { body: JSON.stringify({ ...item, enabled: !item.enabled }) }) });
    await renderTutorials();
  } catch (e) { alert(e.message); button.disabled = false; }
}
