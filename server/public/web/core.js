/* Web presentation; all content and entitlements come from the shared API. */
let coreRequest = 0;
const coreRouteBase = renderRoute;
const coreHomeBase = renderHome;
const coreMessagesBase = renderMessages;
const coreChromeBase = setChrome;
const coreSettingsBase = loadPublicSettings;
const coreEntries = [['dark','同花暗盘','查询 · 资金趋势'],['gold','金手指','阴阳谱 · 点金历史'],['live','同花直播课','老师课程 · 历史回放']];
function coreEntriesHtml() {
  if (state.settings?.reviewModeEnabled === true) return '';
  return `<section class="core-entries" aria-label="核心功能">${coreEntries.filter(([id])=>id!=='gold'||state.settings?.goldFingerEntryEnabled!==false).map(([id,title,sub])=>`<button data-core-route="${id}" class="core-entry ${id}"><b>${title}</b><span>${sub}</span></button>`).join('')}</section>`;
}
setChrome = function() {
  coreChromeBase();
  const route = state.route === 'live' ? 'home' : state.route;
  tabs.querySelectorAll('[data-route]').forEach(button=>{
    button.classList.toggle('active',button.dataset.route===route);
    if(button.dataset.route===route)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
  });
};
loadPublicSettings = async function() {
  const result = await coreSettingsBase();
  document.querySelectorAll('[data-core-live-tab]').forEach(el=>el.hidden=state.settings?.reviewModeEnabled===true);
  if(state.settings?.reviewModeEnabled===true)document.querySelector('.core-entries')?.remove();
  refreshCoreBadge();
  return result;
};
renderHome = async function(tab=state.homeTab, keyword='') {
  if(tab==='live')return renderLive();
  await coreHomeBase(tab,keyword);
  if(state.route!=='home')return;
  const header=app.querySelector('.home-header');
  if(header){header.querySelector('.home-tabs')?.insertAdjacentHTML('beforeend',`<button data-core-route="live" data-core-live-tab ${state.settings?.reviewModeEnabled===true?'hidden':''}>直播课</button>`);header.insertAdjacentHTML('afterend',coreEntriesHtml());}
};
showQuickEntry = function() {
  if(state.settings?.reviewModeEnabled===true)return;
  closeQuickEntry();
  const host=document.createElement('div');host.id='webQuickEntry';host.className='quick-entry-mask';
  host.innerHTML=`<section class="quick-entry-sheet" role="dialog" aria-modal="true" aria-label="功能入口">${coreEntries.map(([id,title])=>`<button data-core-route="${id}">${title}</button>`).join('')}<button data-core-action="gift">礼品卡</button><button data-core-action="service">联系客服</button><button class="quick-entry-cancel" data-action="close-quick-entry">取消</button></section>`;
  host.addEventListener('click',e=>{if(e.target===host)closeQuickEntry()});document.body.appendChild(host);host.querySelector('button').focus();
};
function coreError(title,error,retry) {
  app.innerHTML=`<div class="notice"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(error.message)}</p><button class="primary" data-core-route="${retry}">重试</button></div>`;
}
async function renderLive(filter='all',page=1) {
  const request=++coreRequest;state.route='live';setChrome();stopDarkPolling();loading();
  try {
    const result=await api(`/api/feed?tab=live&filter=${encodeURIComponent(filter)}&page=${page}&size=20`);
    if(request!==coreRequest||state.route!=='live')return;
    state.liveFilter=filter;state.livePage=page;
    app.innerHTML=`<header class="home-header"><div class="home-tabs"><button data-home-tab="following">关注</button><button data-home-tab="discover">发现</button><button class="active" data-core-route="live">直播课</button></div><div class="search-box" data-action="search">搜索老师、课程</div></header>${coreEntriesHtml()}<section class="live-filters" aria-label="筛选直播课">${(result.filters||[]).map(f=>`<button class="${filter===f.key?'active':''}" data-live-filter="${escapeHtml(f.key)}">${escapeHtml(f.label)} <small>${Number(f.count)||0}</small></button>`).join('')}</section><section class="feed">${result.list?.length?waterfall(result.list):'<div class="empty">暂无符合条件的直播课</div>'}</section><div class="pager"><button data-live-page="${page-1}" ${page<=1?'disabled':''}>上一页</button><span>第 ${page} 页</span><button data-live-page="${page+1}" ${!result.hasMore?'disabled':''}>下一页</button></div>`;
  }catch(error){if(request===coreRequest&&state.route==='live')coreError('直播课加载失败',error,'live')}
}
async function renderTutorials() {
  const request=++coreRequest;state.route='tutorials';setChrome();stopDarkPolling();loading();
  try {
    const result=await api('/api/tutorials');
    if(request!==coreRequest||state.route!=='tutorials')return;
    app.innerHTML=`<header class="page-nav"><h1 class="nav-title">怎么用</h1></header><section class="core-tutorials">${(result.list||[]).map(v=>`<article><h2>${escapeHtml(v.title)}</h2><video controls playsinline preload="none" ${v.cover?`poster="${escapeHtml(v.cover)}"`:''} src="${escapeHtml(v.url)}"></video></article>`).join('')||'<div class="empty">暂无使用教程</div>'}</section>`;
  }catch(error){if(request===coreRequest&&state.route==='tutorials')coreError('教程加载失败',error,'tutorials')}
}
renderMessages = async function(page) {
  if(!state.user){state.route='messages';setChrome();return renderLoginRequired('通知','登录后查看课程和暗盘通知')}
  await coreMessagesBase(page);state.route='messages';setChrome();refreshCoreBadge();
};
renderRoute = function(name) {
  ++coreRequest;closeQuickEntry();document.querySelector('#coreGift')?.remove();
  if(name==='live')return renderLive();
  if(name==='tutorials')return renderTutorials();
  return coreRouteBase(name);
};
function webResourceLink(value) {
  const text = String(value || '').trim();
  const match = text.match(/https?:\/\/[^\s<>"'「」『』【】（）()，。；]+|(?:pan\.quark\.cn|pan\.baidu\.com)\/[^\s<>"'「」『』【】（）()，。；]+/i);
  if (!match) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(match[0]) ? match[0] : `https://${match[0]}`);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch (_) { return ''; }
}
getResource = async function(id) {
  if(!requireWebLogin())return;
  try {
    const result=await api(`/api/notes/${encodeURIComponent(id)}/resource`);
    const host=document.getElementById('resourceLinks');
    if(host&&state.currentNote?.id===id){
      const resources=(result.resources?.length?result.resources:result.url?[{url:result.url}]:[]).filter(r=>r&&String(r.url||'').trim());
      if(!resources.length)return toast('管理员尚未配置获取地址');
      host.innerHTML=resources.map(r=>{
        const url=webResourceLink(r.url);
        return `<section class="resource-item">${url?`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.name||'打开课程资料')}</a>`:'<p>地址格式无法识别，请复制下方内容或联系客服</p>'}<p style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:text">${escapeHtml(r.url)}</p></section>`;
      }).join('');
    }
  }catch(error){toast(error.message)}
};
function showCoreGift() {
  if(!requireWebLogin())return;
  document.querySelector('#coreGift')?.remove();
  const host=document.createElement('div');host.id='coreGift';host.className='login-mask';
  host.innerHTML='<form class="login-panel" id="coreGiftForm"><h2>兑换礼品卡</h2><input class="login-input" name="code" required placeholder="请输入礼品卡卡密" autocomplete="off"><button class="account-login" type="submit">兑换</button><button type="button" class="login-cancel" data-core-action="close-gift">取消</button></form>';
  host.addEventListener('click',e=>{if(e.target===host)host.remove()});
  host.querySelector('form').addEventListener('submit',async e=>{
    e.preventDefault();const button=host.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;
    try{const result=await api('/api/gift-cards/redeem',{method:'POST',body:JSON.stringify({code:host.querySelector('input').value.trim()})});state.user=result.user;host.remove();toast('兑换成功，权益已更新');renderLocation()}catch(error){toast(error.message);button.disabled=false}
  });document.body.appendChild(host);host.querySelector('input').focus();
}
async function refreshCoreBadge() {
  const badge=tabs.querySelector('.core-badge');if(!badge)return;
  const userId=state.user?.id;if(!userId){badge.hidden=true;return}
  try{const result=await api('/api/system-notifications/summary');if(state.user?.id!==userId)return;const count=Number(result.unread)||0;badge.textContent=count>99?'99+':String(count);badge.hidden=!count}catch(_){}
}
document.addEventListener('click',event=>{
  const route=event.target.closest('[data-core-route]');if(route){event.stopImmediatePropagation();closeQuickEntry();return navigate(route.dataset.coreRoute)}
  const filter=event.target.closest('[data-live-filter]');if(filter){event.stopImmediatePropagation();return renderLive(filter.dataset.liveFilter)}
  const page=event.target.closest('[data-live-page]');if(page&&!page.disabled){event.stopImmediatePropagation();return renderLive(state.liveFilter,Number(page.dataset.livePage))}
  const action=event.target.closest('[data-core-action]')?.dataset.coreAction;
  if(action){event.stopImmediatePropagation();closeQuickEntry();if(action==='gift')showCoreGift();if(action==='service')showEnterpriseWechatModal();if(action==='close-gift')document.querySelector('#coreGift')?.remove()}
},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape'){closeQuickEntry();document.querySelector('#coreGift')?.remove()}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCoreBadge()});
setInterval(()=>{if(!document.hidden)refreshCoreBadge()},30000);
