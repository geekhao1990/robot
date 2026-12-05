const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function resourceHandler(user,free=false){
  const routes={};
  const data={users:user?[{id:'u',...user}]:[],notes:[{id:'course',type:'live'}]};
  const mod={exports:{}};
  const deps={
    '../db':{get:()=>data,save(){}},'../auth':{userIdFor:()=>user?'u':null},
    '../util':{reviewModeApplies:()=>false,webClient:ctx=>ctx.headers['x-client-surface']==='web'},
    '../note-access':{canViewNote:()=>true},
    '../resource-links':{resourceList:()=>[{url:'https://example.com/course'}]},
    '../course-policy':{...require('../src/course-policy'),ensureRotation:()=>false,isFree:()=>free}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/public.js'),'utf8'),{module:mod,require:id=>deps[id]||{},Date,console});
  class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
  mod.exports({get:(url,handler)=>routes[url]=handler,post(){}},HttpError);
  return surface=>routes['/api/notes/:id/resource']({headers:{'x-client-surface':surface},params:{id:'course'}});
}
test('Web and mini-program paid course entitlements agree',()=>{
  for(const user of [{courseExpire:Date.now()+60000},{courseAccessPermanent:true},{serviceExpire:Date.now()+60000}]){
    const call=resourceHandler(user);assert.equal(call('web').url,call('mini').url);
  }
  for(const user of [{},{courseExpire:1},{goldExpire:Date.now()+60000}]){
    const call=resourceHandler(user);for(const surface of ['web','mini'])assert.throws(()=>call(surface),e=>e.status===403);
  }
  assert.throws(()=>resourceHandler(null)('web'),e=>e.status===401);
});
test('Web cannot bypass free-course rewarded ads; service exemption remains',()=>{
  assert.throws(()=>resourceHandler({courseExpire:Date.now()+60000},true)('web'),e=>e.status===403);
  assert.ok(resourceHandler({serviceExpire:Date.now()+60000},true)('web').url);
});
function ui(api){
  const noop=()=>{};const app={innerHTML:'',querySelector:()=>null};
  const context={URL,state:{},app,tabs:{querySelectorAll:()=>[],querySelector:()=>null},renderRoute:noop,renderHome:noop,renderMessages:noop,setChrome:noop,loadPublicSettings:noop,document:{addEventListener:noop,querySelector:()=>null},setInterval:noop,stopDarkPolling:noop,loading:noop,api,escapeHtml:s=>String(s),waterfall:rows=>rows.map(r=>r.id).join(','),console};
  vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/web/core.js'),'utf8'),context);return context;
}
test('Web home uses the fund-flow product name',()=>{
  const c=ui(async()=>({}));
  assert.equal(vm.runInContext('coreEntries[0][1]',c),'资金流向');
});
test('Live filter and pagination use shared feed; late responses do not replace newer views',async()=>{
  const pending=[];const c=ui(url=>new Promise(resolve=>pending.push({url,resolve})));
  const first=c.renderLive('朱胜国',2);const second=c.renderLive('all',1);
  assert.match(pending[0].url,/tab=live&filter=%E6%9C%B1%E8%83%9C%E5%9B%BD&page=2/);
  pending[1].resolve({list:[{id:'new-course'}],filters:[],hasMore:false});await second;
  pending[0].resolve({list:[{id:'old-course'}],filters:[]});await first;
  assert.match(c.app.innerHTML,/new-course/);assert.doesNotMatch(c.app.innerHTML,/old-course/);
});
test('manual share text yields a usable URL while preserving extraction codes',async()=>{
  const share='我用夸克网盘分享了课程\n链接：https://pan.quark.cn/s/abc123 提取码：abcd';
  const c=ui(async()=>({resources:[{name:'夸克网盘',url:share}]})),host={innerHTML:''};
  assert.equal(c.webResourceLink(share),'https://pan.quark.cn/s/abc123');
  assert.equal(c.webResourceLink('pan.quark.cn/s/abc123'),'https://pan.quark.cn/s/abc123');
  assert.equal(c.webResourceLink('javascript:alert(1)'),'');
  c.requireWebLogin=()=>true;c.state.currentNote={id:'manual'};c.document.getElementById=()=>host;
  await c.getResource('manual');assert.match(host.innerHTML,/href="https:\/\/pan.quark.cn\/s\/abc123"/);assert.match(host.innerHTML,/提取码：abcd/);
});
