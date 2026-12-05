const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function harness(api){
  const noop=()=>{},elements={'#mpFeed':{innerHTML:''},'#mpMore':{},'#mpFilters':{},'#mpLibrary':{innerHTML:''}};
  const c={api,state:{route:'home',homeTab:'discover',settings:{},user:{id:'u'},profileTab:'collects'},app:{innerHTML:''},document:{querySelector:key=>elements[key]||null,querySelectorAll:()=>[],addEventListener:noop},window:{addEventListener:noop,scrollTo:noop},setChrome:noop,stopDarkPolling:noop,loading:noop,renderRoute:noop,renderNote:noop,openNote:noop,loadPublicSettings:noop,escapeHtml:s=>String(s).replaceAll('<','&lt;'),imageUrl:s=>s,waterfall:rows=>rows.map(r=>r.id).join(','),toast:noop,refreshCoreBadge:noop,requestAnimationFrame:f=>f(),requireWebLogin:()=>true};
  vm.createContext(c);vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/web/parity.js'),'utf8'),c);return {c,elements,get:expression=>vm.runInContext(expression,c)};
}
test('home ignores old tab responses and deduplicates load-more records',async()=>{
  const pending=[];const h=harness(url=>new Promise(resolve=>pending.push({url,resolve})));
  const old=h.c.parityLoadFeed(true);h.c.state.homeTab='live';const current=h.c.parityLoadFeed(true);
  pending[1].resolve({list:[{id:'live1'}],hasMore:true});await current;
  pending[0].resolve({list:[{id:'stale'}],hasMore:true});await old;
  assert.equal(h.elements['#mpFeed'].innerHTML,'live1');
  const more=h.c.parityLoadFeed();assert.match(pending[2].url,/page=2&size=8/);pending[2].resolve({list:[{id:'live1'},{id:'live2'}],hasMore:false});await more;
  assert.equal(h.elements['#mpFeed'].innerHTML,'live1,live2');assert.equal(h.elements['#mpMore'].disabled,true);
});
test('profile library never replaces newer tab or a logged-out view',async()=>{
  const pending=[];const h=harness(()=>new Promise(resolve=>pending.push(resolve)));h.c.state.route='profile';
  const collects=h.c.loadProfileTab('collects'),likes=h.c.loadProfileTab('likes');
  pending[1]([{id:'liked'}]);await likes;pending[0]([{id:'collected'}]);await collects;assert.equal(h.elements['#mpLibrary'].innerHTML,'liked');
  const next=h.c.loadProfileTab('collects');h.c.state.user=null;pending[2]([{id:'private'}]);await next;assert.doesNotMatch(h.elements['#mpLibrary'].innerHTML,/private/);
});
test('profile entries follow the mini-program feature switches',()=>{
  const h=harness();h.c.state.settings={reviewModeEnabled:true};assert.deepEqual(Array.from(h.c.parityEntries(),e=>e[0]),['service','gift','orders']);
  h.c.state.settings={goldFingerEntryEnabled:false,calendarEnabled:true,tonghuaHotEnabled:true,darkFundRankingEnabled:true};
  assert.deepEqual(Array.from(h.c.parityEntries(),e=>e[0]),['dark','hot','calendar','rank','video','service','gift','orders']);
  assert.equal(h.c.parityEntries().find(e=>e[0]==='dark')[1],'资金流向');
});
test('failed feed remains retryable at the same page',async()=>{
  const h=harness(async()=>{throw Error('offline')});await h.c.parityLoadFeed(true);assert.equal(h.elements['#mpMore'].disabled,false);assert.equal(h.get('parity.busy'),false);assert.equal(h.get('parity.page'),1);
});
