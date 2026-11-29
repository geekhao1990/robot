/* Home and profile use the mini-program's layout and the same authenticated API. */
const parity = { sequence:0, profileSequence:0, notes:[], page:1, more:true, busy:false, filter:'all', expanded:true, likes:new Set(), returnTo:null };
const parityRouteBase=renderRoute, parityNoteBase=renderNote, parityOpenBase=openNote;
function parityActive(sequence,route){return parity.sequence===sequence&&state.route===route}
function parityEntries(){
  const s=state.settings||{}, entries=[];
  if(s.reviewModeEnabled!==true){
    entries.push(['dark','同花暗盘']);if(s.goldFingerEntryEnabled!==false)entries.push(['gold','金手指','阴阳谱']);
    if(s.tonghuaHotEnabled===true)entries.push(['hot','同花热点']);
    if(s.calendarEnabled===true)entries.push(['calendar','潜伏日历']);
    if(s.darkFundRankingEnabled===true)entries.push(['rank','暗盘榜']);
    entries.push(['video','同花直播课']);
  }
  return [...entries,['service','联系客服'],['gift','礼品卡'],['orders','订单中心']];
}
function parityMenu(){return `<div class="mp-functions" aria-label="功能入口">${parityEntries().map(([id,label,sub])=>`<button data-mp-entry="${id}"><img src="/web/assets/mini/market-${id}.svg" alt=""><span>${label}${sub?`<small>${sub}</small>`:''}</span></button>`).join('')}</div>`}
noteCard=function(note){
  const cover=(note.images||[])[0]||note.cover,liked=parity.likes.has(note.id),ratio=Math.max(.72,Math.min(Number(note.coverRatio)||1.3,1.5));
  return `<article class="note-card" data-note="${escapeHtml(note.id)}" tabindex="0" aria-label="${escapeHtml(note.title)}"><div class="cover-wrap" style="padding-bottom:${ratio*100}%">${cover?`<img class="cover-bg" src="${escapeHtml(imageUrl(cover))}" alt=""><img class="note-cover" src="${escapeHtml(imageUrl(cover))}" alt="" loading="lazy">`:''}${note.video?'<span class="mp-video-tag">▶</span>':''}</div><div class="note-body"><h3 class="note-title ${note.isLiveCourse?'mp-live-title':''}">${escapeHtml(note.title)}</h3>${note.liveTags?.length?`<div class="mp-course-tags">${note.liveTags.map(t=>`<span>${escapeHtml(t.label)}</span>`).join('')}</div>`:''}<div class="author"><img src="${escapeHtml(imageUrl(note.author?.avatar))}" alt=""><span class="author-name">${escapeHtml(note.author?.name||'')}</span><button class="mp-like ${liked?'active':''}" data-mp-like="${escapeHtml(note.id)}" aria-label="点赞" aria-pressed="${liked}"><b>${liked?'♥':'♡'}</b><span>${Number(note.likes)||0}</span></button></div></div></article>`;
};
function parityHomeShell(){
  const tab=state.homeTab;
  return `<section class="mp-home"><header class="home-header"><div class="home-tabs">${[['following','关注'],['discover','发现'],['live','直播课']].filter(([key])=>key!=='live'||state.settings?.reviewModeEnabled!==true).map(([key,label])=>`<button data-mp-tab="${key}" class="${tab===key?'active':''}">${label}</button>`).join('')}</div><button class="search-box" data-action="search"><i class="search-icon"></i><span>搜索</span></button></header><div class="mp-refresh" aria-live="polite"></div><div id="mpFilters"></div><section id="mpFeed" class="feed"></section><button id="mpMore" class="mp-more" data-mp-action="more">加载中…</button>${tab==='live'?`<div class="mp-module-links">${parityMenu()}</div>`:''}</section>`;
}
function parityFilters(){
  const host=document.querySelector('#mpFilters');if(!host)return;
  host.innerHTML=state.homeTab==='live'?`<div class="mp-filter-bar ${parity.expanded?'':'collapsed'}"><div class="mp-filters">${(parity.filters||[]).map(f=>`<button data-mp-filter="${escapeHtml(f.key)}" class="${parity.filter===f.key?'active':''}">${escapeHtml(f.label)}（${Number(f.count)||0}）</button>`).join('')}</div><button data-mp-action="filters">${parity.expanded?'收起 ∧':'展开 ∨'}</button></div>`:'';
}
function parityFeedDraw(){
  const feed=document.querySelector('#mpFeed'),more=document.querySelector('#mpMore');if(!feed||!more)return;
  feed.innerHTML=parity.notes.length?waterfall(parity.notes):`<div class="empty">${state.homeTab==='following'?'还没有关注内容':'这里还没有内容～'}</div>`;
  more.textContent=parity.busy?'加载中…':parity.more?'上拉或点击加载更多':'没有更多了～';more.disabled=parity.busy||!parity.more;
  parityFilters();
}
async function parityLoadFeed(reset=false){
  if(parity.busy&&!reset||!reset&&!parity.more)return;
  const sequence=reset?++parity.sequence:parity.sequence,tab=state.homeTab,filter=parity.filter,page=reset?1:parity.page;
  parity.busy=true;const more=document.querySelector('#mpMore');if(more){more.disabled=true;more.textContent='加载中…'}
  try{
    const result=await api(`/api/feed?tab=${tab}&page=${page}&size=8&filter=${encodeURIComponent(filter)}`);
    if(!parityActive(sequence,'home')||state.homeTab!==tab||parity.filter!==filter)return;
    const rows=reset?[]:parity.notes.slice(),ids=new Set(rows.map(n=>n.id));for(const note of result.list||[])if(!ids.has(note.id)){rows.push(note);ids.add(note.id)}
    parity.notes=rows;parity.filters=result.filters||[];parity.page=page+1;parity.more=!!result.hasMore;parity.busy=false;parityFeedDraw();
  }catch(error){if(parityActive(sequence,'home')){parity.busy=false;if(more){more.disabled=false;more.textContent='加载失败，点击重试'}toast(error.message)}}
}
renderHome=async function(tab=state.homeTab){
  if(tab==='following'&&!state.user){showLoginModal();return}
  const returning=parity.returnTo?.route==='home'&&parity.returnTo.tab===tab;
  const offset=returning?parity.returnTo.scroll:0;parity.returnTo=null;
  ++parity.sequence;state.route='home';state.homeTab=tab;parity.busy=false;setChrome();stopDarkPolling();
  app.innerHTML=parityHomeShell();
  if(returning){parityFeedDraw();requestAnimationFrame(()=>window.scrollTo(0,offset));return}
  parity.notes=[];parity.page=1;parity.more=true;window.scrollTo(0,0);
  if(state.user){const sequence=parity.sequence;try{const me=await api('/api/me');if(!parityActive(sequence,'home'))return;parity.likes=new Set(me.likes||[])}catch(_){}}
  await parityLoadFeed(true);
};
renderLive=function(filter='all'){if(parity.returnTo?.tab!=='live')parity.filter=filter;return renderHome('live')};
const paritySettingsBase=loadPublicSettings;
loadPublicSettings=async function(){
  const result=await paritySettingsBase();
  if(state.route==='profile'){const menu=document.querySelector('.mp-functions');if(menu)menu.outerHTML=parityMenu()}
  return result;
};
renderProfile=async function(){
  const sequence=++parity.sequence;state.route='profile';setChrome();stopDarkPolling();loading();
  try{
    if(state.token){const me=await api('/api/me');if(!parityActive(sequence,'profile'))return;state.user=me.user;parity.likes=new Set(me.likes||[])}
  }catch(error){if(!parityActive(sequence,'profile'))return;if(error.status===401){state.token='';state.user=null;persistToken('')}else{app.innerHTML=`<div class="notice">${escapeHtml(error.message)}<button data-route="profile">重试</button></div>`;return}}
  if(!parityActive(sequence,'profile'))return;
  const user=state.user;
  app.innerHTML=`<section class="mp-profile"><div class="mp-refresh" aria-live="polite"></div><header class="mp-hero"><button class="mp-avatar" data-mp-action="${user?'avatar':'login'}"><img src="${escapeHtml(imageUrl(user?.avatar))}" alt="${user?'查看头像':'登录'}"></button><div class="mp-identity"><div class="mp-name-row">${user?`<h1>${escapeHtml(user.name)}</h1><button data-mp-action="edit" aria-label="编辑资料"><img src="/web/assets/mini/edit-pen.svg" alt=""></button>`:'<button class="mp-login" data-action="open-login">点击登录</button>'}</div>${user?`<button class="mp-user-id" data-mp-action="copy">ID：${escapeHtml(user.id)}（点击复制）</button>`:'<p>使用手机号或用户 ID 登录</p>'}</div></header>${parityMenu()}${user?`<div class="mp-library-tabs"><button data-mp-library="collects" class="${state.profileTab==='collects'?'active':''}">收藏</button><button data-mp-library="likes" class="${state.profileTab==='likes'?'active':''}">赞过</button></div><section class="feed" id="mpLibrary"></section>`:''}</section>`;
  if(user)await loadProfileTab(state.profileTab||'collects');refreshCoreBadge();
  if(parity.returnTo?.route==='profile'){const offset=parity.returnTo.scroll;parity.returnTo=null;requestAnimationFrame(()=>window.scrollTo(0,offset))}
};
loadProfileTab=async function(tab){
  if(!['collects','likes'].includes(tab))return;
  const sequence=++parity.profileSequence,userId=state.user?.id;state.profileTab=tab;
  document.querySelectorAll('[data-mp-library]').forEach(el=>el.classList.toggle('active',el.dataset.mpLibrary===tab));
  const host=document.querySelector('#mpLibrary');if(!host)return;host.innerHTML='<div class="empty">加载中…</div>';
  try{const notes=await api(`/api/me/${tab}`);if(sequence!==parity.profileSequence||state.route!=='profile'||state.user?.id!==userId)return;host.innerHTML=notes.length?waterfall(notes):`<div class="empty">${tab==='collects'?'还没有收藏的笔记':'还没有赞过的笔记'}</div>`}
  catch(error){if(sequence===parity.profileSequence&&state.route==='profile')host.innerHTML=`<div class="empty">${escapeHtml(error.message)}<button data-mp-library="${tab}">重试</button></div>`}
};
function parityModal(content,label){
  document.querySelector('#mpModal')?.remove();const host=document.createElement('div');host.id='mpModal';host.className='mp-modal-mask';host.innerHTML=`<section class="mp-modal" role="dialog" aria-modal="true" aria-label="${label}">${content}</section>`;
  host.addEventListener('click',event=>{if(event.target===host)parityCloseModal()});document.body.appendChild(host);host.querySelector('input,button')?.focus();return host;
}
function parityCloseModal(){if(!parity.saving)document.querySelector('#mpModal')?.remove()}
showCoreGift=function(){
  const host=parityModal('<form id="mpGift"><h2>礼品卡</h2><p class="mp-editor-tip">输入卡密兑换对应权益</p><div class="gift-row"><input name="code" maxlength="80" required placeholder="请输入礼品卡卡密"><button type="submit" class="primary">兑换</button></div><button type="button" class="login-cancel" data-mp-action="close">关闭</button></form>','礼品卡');
  host.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault();if(!state.user){parityCloseModal();return showLoginModal()}if(parity.saving)return;
    const button=host.querySelector('[type=submit]');parity.saving=true;button.disabled=true;
    try{const result=await api('/api/gift-cards/redeem',{method:'POST',body:JSON.stringify({code:host.querySelector('input').value.trim()})});state.user=result.user;host.remove();toast(result.alreadyRedeemed?'该卡已兑换，权益已生效':'兑换成功，权益已更新');renderLocation()}catch(error){toast(error.message)}finally{parity.saving=false;button.disabled=false}
  });
};
function parityEditor(){
  if(!requireWebLogin())return;
  const host=parityModal(`<form id="mpEditor"><h2>编辑个人资料</h2><div class="mp-editor-row"><label>ID</label><span>${escapeHtml(state.user.id)}</span><button type="button" data-mp-action="copy">复制</button></div><div class="mp-editor-row"><label for="mpPassword">设置密码</label><input id="mpPassword" type="password" autocomplete="new-password" maxlength="64" placeholder="至少6位，不修改可留空"></div><p class="mp-editor-tip">可通过 ID 和密码在网页版登录</p><div class="mp-editor-actions"><button type="button" data-mp-action="close">取消</button><button type="submit" class="save">保存</button><button type="button" class="logout" data-mp-action="logout">退出登录</button></div></form>`,'编辑个人资料');
  host.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault();if(parity.saving)return;const password=host.querySelector('input').value;if(password&&password.length<6)return toast('密码至少6位');
    parity.saving=true;host.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{const result=await api('/api/me/profile',{method:'PUT',body:JSON.stringify({password,confirmPassword:password})});state.user=result.user;host.remove();toast('资料已更新');renderProfile()}
    catch(error){toast(error.message)}finally{parity.saving=false;host.querySelectorAll('button').forEach(b=>b.disabled=false)}
  });
}
async function parityCopy(){try{await navigator.clipboard.writeText(String(state.user.id));toast('ID已复制')}catch(_){toast('复制失败，请长按 ID 手动复制')}}
async function parityLike(button){
  if(!requireWebLogin()||button.disabled)return;button.disabled=true;const id=button.dataset.mpLike,userId=state.user.id;
  try{const result=await api(`/api/like/${encodeURIComponent(id)}`,{method:'POST'});if(state.user?.id!==userId)return;if(result.liked)parity.likes.add(id);else parity.likes.delete(id);const note=parity.notes.find(n=>n.id===id);if(note)note.likes=result.likes;button.classList.toggle('active',result.liked);button.setAttribute('aria-pressed',String(result.liked));button.querySelector('b').textContent=result.liked?'♥':'♡';button.querySelector('span').textContent=Number(result.likes)||0}catch(error){toast(error.message)}finally{button.disabled=false}
}
async function parityEntry(id){
  if(!parityEntries().some(item=>item[0]===id))return;
  if(id==='service')return showEnterpriseWechatModal();if(id==='gift')return showCoreGift();
  if(id==='video')return navigate('live');if(!requireWebLogin())return;
  if(id==='rank'){history.pushState({route:'dark'},'','#dark');return renderDark('ranking')}
  return navigate(id);
}
openNote=function(id){if(['home','profile'].includes(state.route))parity.returnTo={route:state.route,tab:state.homeTab,scroll:window.scrollY};return parityOpenBase(id)};
renderNote=function(id){++parity.sequence;state.route='note';return parityNoteBase(id)};
renderRoute=function(name){++parity.sequence;parityCloseModal();if(name==='hot'||name==='calendar')return parityBoard(name);return parityRouteBase(name)};
showEnterpriseWechatModal=function(){parityModal('<h2 class="mp-service-title">售前咨询，售后拉群<br>请您与我联系</h2><img class="mp-service-qr" src="/web/assets/enterprise-wechat.jpg" alt="客服二维码"><p class="mp-editor-tip">长按识别或扫码添加客服</p><button class="mp-service-close" data-mp-action="close">关闭</button>','联系客服')};
window.showEnterpriseWechatModal=showEnterpriseWechatModal;
function parityStocks(stocks){return (stocks||[]).map(s=>`<div class="mp-board-stock"><b>${escapeHtml(s.name||s.stockName||'')}</b><small>${escapeHtml(s.code||s.stockCode||'')}</small>${s.change?`<span> ${escapeHtml(s.change)}</span>`:''}${s.detail?`<details><summary>解析</summary><p>${escapeHtml(s.detail)}</p></details>`:''}</div>`).join('')}
async function parityBoard(name,hotTab=0){
  if(!requireWebLogin())return;
  const enabled=name==='calendar'?state.settings?.calendarEnabled:state.settings?.tonghuaHotEnabled;
  if(enabled!==true)return toast('该功能已关闭');
  const sequence=++parity.sequence;state.route=name;setChrome();stopDarkPolling();loading();
  try{
    const data=await api(name==='calendar'?'/api/market/calendar':hotTab===2?'/api/tonghua-hot/blocks':'/api/tonghua-hot');
    if(!parityActive(sequence,name))return;
    const head=`<header class="page-nav"><button class="back" data-action="back">‹</button><div class="nav-title">${name==='calendar'?'潜伏日历':'同花热点'}</div></header>`;
    if(data.pending){app.innerHTML=head+`<div class="empty">${escapeHtml(data.updateError||'正在准备数据，请稍候')}<button data-route="${name}">重试</button></div>`;return}
    let body='';
    if(name==='calendar'){
      const cross=webMarketModel.calendarCross(data);body=(cross.length?`<article><h2>多概念交集</h2>${parityStocks(cross)}</article>`:'')+webMarketModel.rows('calendar',data).map(row=>`${row.dateHeading?`<h2>${escapeHtml(row.dateHeading)}</h2>`:''}<details open><summary><b>${escapeHtml(row.name)}</b> ${escapeHtml(row.tag)}</summary>${parityStocks(row.stocks)}${row.industries.map(ind=>`<h3>${escapeHtml(ind.name)}</h3>${parityStocks(ind.stocks)}`).join('')}</details>`).join('');
    }else{
      body=`<div class="mp-filters">${['热点题材','热点概念','最强风口'].map((label,index)=>`<button data-mp-hot-tab="${index}" class="${hotTab===index?'active':''}">${label}</button>`).join('')}</div>`;
      body+=hotTab===2?(data.blocks||[]).map(b=>`<details><summary>${escapeHtml(b.name)} ${escapeHtml(b.change??'')}%</summary>${parityStocks((b.stock_list||[]).filter(s=>s.is_st!==1&&s.is_new!==1))}</details>`).join(''):(data.events||[]).map(e=>`<details data-mp-hot-event="${escapeHtml(e.eventId)}"><summary>${escapeHtml(hotTab===1?e.investmentDirection||e.title:e.title||e.name||'热点题材')}</summary><div class="mp-hot-detail">展开加载详情</div></details>`).join('');
    }
    app.innerHTML=head+`<section class="mp-board"><p>${escapeHtml(data.date||'')}</p>${body||'<div class="empty">暂无数据</div>'}<p>数据仅供参考，请勿作为投资依据。</p></section>`;
    app.querySelectorAll('[data-mp-hot-event]').forEach(el=>el.addEventListener('toggle',async()=>{
      if(!el.open||el.dataset.loaded)return;el.dataset.loaded='loading';const host=el.querySelector('.mp-hot-detail');host.textContent='加载中…';
      try{const result=await api(`/api/tonghua-hot/events/${encodeURIComponent(el.dataset.mpHotEvent)}`);if(!document.body.contains(el))return;const groups=[];const collect=items=>(items||[]).forEach(t=>{groups.push(t);collect(t.children)});collect(result.themes);host.innerHTML=`<p>${escapeHtml(result.summary||'')}</p>`+groups.map(g=>`<h3>${escapeHtml(g.showName)}</h3>${parityStocks(g.topStocks)}`).join('');el.dataset.loaded='done'}catch(error){delete el.dataset.loaded;host.textContent=error.message+'，收起后展开重试'}
    }));
  }catch(error){if(parityActive(sequence,name))coreError('加载失败',error,name)}
}
document.addEventListener('click',event=>{const target=event.target.closest('[data-mp-hot-tab]');if(target){event.stopImmediatePropagation();parityBoard('hot',Number(target.dataset.mpHotTab))}},true);
document.addEventListener('click',event=>{
  const target=event.target.closest('[data-mp-tab],[data-mp-filter],[data-mp-library],[data-mp-like],[data-mp-entry],[data-mp-action]');if(!target)return;event.stopImmediatePropagation();
  if(target.dataset.mpTab)return renderHome(target.dataset.mpTab);
  if(target.dataset.mpFilter){parity.filter=target.dataset.mpFilter;return parityLoadFeed(true)}
  if(target.dataset.mpLibrary)return loadProfileTab(target.dataset.mpLibrary);
  if(target.dataset.mpLike)return parityLike(target);
  if(target.dataset.mpEntry)return parityEntry(target.dataset.mpEntry);
  const action=target.dataset.mpAction;
  if(action==='more')return parityLoadFeed();if(action==='filters'){parity.expanded=!parity.expanded;return parityFilters()}
  if(action==='login')return showLoginModal();if(action==='edit')return parityEditor();if(action==='copy')return parityCopy();if(action==='close')return parityCloseModal();
  if(action==='avatar'){const host=parityModal(`<button class="mp-avatar-close" data-mp-action="close" aria-label="关闭">×</button><img class="mp-avatar-large" src="${escapeHtml(imageUrl(state.user.avatar))}" alt="头像">`,'头像预览');host.classList.add('avatar-preview');return}
  if(action==='logout'&&!parity.saving&&window.confirm('确定要退出登录吗？')){state.token='';state.user=null;persistToken('');parity.likes.clear();parity.returnTo=null;parityCloseModal();toast('已退出登录');return renderProfile()}
},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')parityCloseModal();if(event.key==='Enter'&&event.target.matches('.note-card'))openNote(event.target.dataset.note)});
window.addEventListener('scroll',()=>{if(state.route==='home'&&window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-150)parityLoadFeed()},{passive:true});
let parityTouch=null;
document.addEventListener('touchstart',event=>{parityTouch=window.scrollY<=0&&['home','profile'].includes(state.route)&&!event.target.closest('button,input,#mpModal')?event.touches[0].clientY:null},{passive:true});
document.addEventListener('touchmove',event=>{if(parityTouch===null)return;const indicator=document.querySelector('.mp-refresh');if(indicator)indicator.textContent=event.touches[0].clientY-parityTouch>64?'松开刷新':'下拉刷新'},{passive:true});
document.addEventListener('touchend',event=>{const delta=parityTouch===null?0:event.changedTouches[0].clientY-parityTouch;parityTouch=null;const indicator=document.querySelector('.mp-refresh');if(indicator)indicator.textContent='';if(delta>64){if(state.route==='home')parityLoadFeed(true);if(state.route==='profile')renderProfile()}},{passive:true});
