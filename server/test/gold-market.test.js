const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createService, validate,slot } = require('../src/gold-market');
const { cards } = require('../../miniprogram/utils/gold-market');
const chart = {status_code:0,data:{charts:{point_list:[[1,0,2]],mtime:'2026-11-13 15:00'}}};
const dist = {status_code:0,data:{table:Array.from({length:11},()=>({value:0})),up:0,down:0}};
test('market snapshots persist, concurrent reads merge, failures retain previous data', async()=>{
  let now=Date.parse('2026-11-13T09:30:00+08:00'),calls=0,saves=0,failed=false;
  const initial=now;
  const state={};
  const service=createService({get:()=>state,save:()=>{saves++;}},async url=>{calls++;if(failed)throw Error('offline');return url.endsWith('/dist')?dist:chart;},()=>now);
  const [a,b]=await Promise.all([service.read(),service.read()]);
  assert.equal(calls,3);assert.equal(saves,3);assert.deepEqual(a,b);
  await service.read();assert.equal(calls,3);
  failed=true;now+=1800000;
  const stale=await service.read();assert.equal(calls,6);
  assert.deepEqual(stale.turnover.data,chart.data);assert.equal(stale.turnover.fetchedAt,initial);assert.ok(stale.turnover.error);
  assert.equal(Object.keys(state.marketSnapshots).length,4);
});

test('China-time trading slots, lunch, final 16:59 update and last-trading-day weekend retention',()=>{
 const s=t=>slot(Date.parse(t+'+08:00'));
 assert.equal(s('2026-11-13T09:59:00'),'2026-11-13:09:30');
 assert.equal(s('2026-11-13T10:00:00'),'2026-11-13:10:00');
 assert.equal(s('2026-11-13T12:30:00'),'2026-11-13:11:30');
 assert.equal(s('2026-11-13T15:00:00'),'2026-11-13:15:00');
 assert.equal(s('2026-11-13T16:58:59'),'2026-11-13:15:00');
 assert.equal(s('2026-11-13T16:59:00'),'2026-11-13:16:59');
 assert.equal(s('2026-11-14T12:00:00'),'2026-11-13:16:59');
 assert.equal(s('2026-11-16T09:29:00'),'2026-11-13:16:59');
});

test('scheduled slot survives restart, keeps Friday snapshots throughout weekend',async()=>{
 const state={},clock=()=>Date.parse('2026-11-13T16:59:00+08:00');let calls=0;
 const storage={get:()=>state,save(){}};
 const fetcher=async url=>{calls++;return url.endsWith('/dist')?dist:chart;};
 await createService(storage,fetcher,clock).read();
 const weekend=await createService(storage,fetcher,()=>clock()+86400000).read();
 assert.equal(calls,3);assert.deepEqual(weekend.turnover.data,chart.data);
});
test('public snapshot returns existing cache immediately while refresh continues in background',async()=>{
  const state={marketSnapshots:{'gold-turnover':{data:chart.data,fetchedAt:1}}};
  const service=createService({get:()=>state,save(){}},async()=>{
    await new Promise(resolve=>setTimeout(resolve,20));
    return chart;
  },()=>Date.now(),{warn(){}});
  const updating=service.read();
  const snapshot=service.snapshot();
  assert.deepEqual(snapshot.turnover.data,chart.data);
  assert.equal(snapshot.trend.error,'暂无数据');
  await updating;
});
test('market validation rejects bad responses, never substitutes fake chart data',()=>{
  assert.throws(()=>validate('turnover',{status_code:1}));
  assert.throws(()=>validate('distribution',{status_code:0,data:{table:[]}}));
  assert.ok(cards({}).every(c=>c.empty));
});

test('same-layer 2D charts draw in scoped nodes at actual size and pixel ratio',()=>{
  let definition,strokes=0,scaled;
  const context={};
  for(const name of ['clearRect','save','restore','rect','clip','setLineDash','beginPath','moveTo','lineTo','fillText'])context[name]=()=>{};
  context.stroke=()=>{strokes++;};context.scale=(x,y)=>{scaled=[x,y];};
  const node={getContext:()=>context};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../miniprogram/components/market-chart/index.js'),'utf8'),{
    require:()=>require('../../miniprogram/components/market-chart/paint'),
    Component:value=>{definition=value;},wx:{nextTick:fn=>fn(),getWindowInfo:()=>({pixelRatio:3})},clearTimeout,setTimeout
  });
  const instance={_ready:true,data:{chart:{labels:['09:30','15:00'],series:[{values:[1,2],color:'#f00'},{values:[2,3],color:'#00f',dashed:true}]}},
    renderFailed(){assert.fail('2D drawing must succeed');},
    triggerEvent(name,detail){assert.equal(name,'painted');assert.equal(detail.ok,true);},
    createSelectorQuery(){return {select(id){assert.equal(id,'#plot');return this;},fields(options){assert.equal(options.node,true);return this;},exec(fn){fn([{node,width:320,height:195}]);}};}};
  definition.methods.draw.call(instance);
  assert.equal(strokes,7);assert.equal(node.width,960);assert.equal(node.height,585);assert.deepEqual(scaled,[3,3]);
  definition.methods.draw.call(instance);assert.equal(strokes,14);assert.equal(node.width,960);
  assert.match(fs.readFileSync(path.join(__dirname,'../../miniprogram/components/market-chart/index.wxml'),'utf8'),/wx:if="\{\{!chart.bars\}\}" class="legend"/);
});

test('missing trend recovers in the same weekend slot without re-fetching valid panels or parallel logins',async()=>{
  let now=Date.parse('2026-11-14T10:00:00+08:00'),calls=[],active=0,maximum=0;
  const state={marketSnapshots:{'gold-market-slot':'2026-11-13:16:59','gold-turnover':{data:chart.data},'gold-distribution':{data:dist.data},'gold-trend':{error:'暂时无法更新'}}};
  let fail=true;
  const service=createService({get:()=>state,save(){}},async url=>{
    calls.push(url);maximum=Math.max(maximum,++active);
    await Promise.resolve();active--;if(fail)throw Error('HTTP 503');return chart;
  },()=>now,{warn(){}});
  await service.read();assert.deepEqual(calls,['/api/chart/limitup']);
  assert.equal(state.marketSnapshots['gold-trend'].errorCode,'SOURCE_HTTP_503');
  await service.read();assert.equal(calls.length,1);
  now+=300000;fail=false;const recovered=await service.read();
  assert.equal(calls.length,2);assert.deepEqual(recovered.trend.data,chart.data);assert.equal(recovered.trend.error,'');
  await service.read();assert.equal(calls.length,2);assert.equal(maximum,1);
});

test('failed missing snapshots have bounded backoff across restarts',async()=>{
  let now=Date.parse('2026-11-14T10:00:00+08:00'),calls=0;
  const state={},storage={get:()=>state,save(){}},fetcher=async()=>{calls++;throw Error('offline');};
  const make=()=>createService(storage,fetcher,()=>now,{warn(){}});
  await make().read();assert.equal(calls,3);
  now+=300000;await make().read();assert.equal(calls,6);
  now+=600000;await make().read();assert.equal(calls,9);
  now+=3600000;await make().read();assert.equal(calls,9);
});
test('turnover uses full-day previous total; missing is distinct from zero',()=>{
  const list=cards({turnover:{data:{charts:{point_list:[[1,0,1e8],[2,2e8,3e8],[3,null,4e8]],header:[{key:'predict_turnover',val:5e8}]}}},distribution:{data:dist.data}});
  assert.deepEqual(list[0].series[0].values,[0,2,null]);
  assert.deepEqual(list[0].metrics.map(m=>m.value),['2亿','5亿','4亿','1亿']);
  assert.equal(list[1].empty,false);assert.equal(list[1].metrics[0].value,0);assert.equal(list[1].metrics[2].value,'—');
});
test('intraday table uses China time and latest-first, chart retains all points',()=>{
  const ts=Date.parse('2026-11-13T01:30:00Z');
  const c=cards({trend:{data:{charts:{point_list:Array.from({length:80},(_,i)=>[ts+i*60000,i,0,null,1])}}}})[2];
  assert.equal(c.labels[0],'09:30');assert.equal(c.series[0].values.length,80);assert.equal(c.rows.length,60);
  assert.equal(c.rows[0].time,'10:49');assert.equal(c.rows[0].limitUp,'—');assert.equal(c.rows[0].down,0);
});
test('gold entry works without any featured note and guards disabled/review modes',async()=>{
  const code=fs.readFileSync(path.join(__dirname,'../../miniprogram/utils/gold-entry.js'),'utf8');
  let settings={},url='',depth=1;const mod={exports:{}};
  vm.runInNewContext(code,{module:mod,require:()=>({getAppSettings:async()=>settings}),getCurrentPages:()=>Array(depth),wx:{navigateTo:o=>{url=o.url;o.success();},redirectTo:o=>{url='redirect:'+o.url;o.success();},showToast:()=>{}}});
  assert.equal(await mod.exports.openGoldEntry(),true);assert.match(url,/^\/pages\/gold-finger\/gold-finger/);
  depth=8;await mod.exports.openGoldEntry();assert.match(url,/^redirect:/);
  settings={reviewModeEnabled:true};assert.equal(await mod.exports.openGoldEntry(),false);
  settings={goldFingerEntryEnabled:false};assert.equal(await mod.exports.openGoldEntry(),false);
});
test('all six modules register and render common bottom navigation',()=>{
  for(const name of ['gold-finger','dark-funds','dark-funds-result','index','detail','tonghua-hot','market-board']){
    const base=path.join(__dirname,'../../miniprogram/pages',name,name);
    assert.ok(JSON.parse(fs.readFileSync(base+'.json','utf8')).usingComponents['module-links'],name);
    assert.match(fs.readFileSync(base+'.wxml','utf8'),/<module-links /,name);
  }
  for(const name of ['gold-finger','dark-funds','dark-funds-result','tonghua-hot','market-board']){
    const base=path.join(__dirname,'../../miniprogram/pages',name,name);
    assert.equal(JSON.parse(fs.readFileSync(base+'.json','utf8')).usingComponents['persistent-tab-bar'],'/custom-tab-bar/index');
    assert.match(fs.readFileSync(base+'.wxml','utf8'),/<persistent-tab-bar \/>/);
    assert.match(fs.readFileSync(base+'.wxss','utf8'),/144rpx \+ env\(safe-area-inset-bottom\)/);
  }
});
test('bottom shortcuts exclude self and switch the live-course filter',()=>{
  let component,depth=1,navigated='';const app={globalData:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../miniprogram/components/module-links/index.js'),'utf8'),{
    Component:c=>{component=c;},require:id=>id.endsWith('/api')?{getCachedAppSettings:()=>({})}:id.endsWith('/function-entries')?require('../../miniprogram/utils/function-entries'):{openGoldEntry:()=>{navigated='gold';}},
    getApp:()=>app,getCurrentPages:()=>Array(depth),wx:{navigateTo:o=>{navigated=o.url;},redirectTo:o=>{navigated='redirect:'+o.url;},switchTab:o=>{navigated=o.url;},showToast:()=>{}}
  });
  const instance={data:{current:'gold'},setData(v){Object.assign(this.data,v);}};
  Object.assign(instance,component.methods);instance.update();
  assert.equal(instance.data.entries.length,4);
  assert.ok(!instance.data.entries.some(e=>e.id==='gold'));
  assert.ok(instance.data.entries.some(e=>e.id==='gift'));
  assert.ok(instance.data.entries.some(e=>e.id==='service'));
  instance.open({currentTarget:{dataset:{id:'video'}}});assert.equal(app.globalData.pendingFeedTab,'live');assert.equal(navigated,'/pages/index/index');
});
