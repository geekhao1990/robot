const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {pubUser,goldAccess}=require('../src/util');
const policy=require('../../miniprogram/utils/access-policy');
test('registration unlocks gold through ads; active service plans are exempt from the gold ad',()=>{
 assert.equal(goldAccess(null),false);assert.equal(goldAccess({id:'registered'}),true);
 for(const user of [{id:'u'},{id:'u',goldExpire:Date.now()+86400000},{id:'u',courseExpire:Date.now()+86400000},{id:'u',darkFundCloseExpire:Date.now()+86400000}]){
  assert.equal(pubUser(user).goldAccess,true);assert.equal(pubUser(user).rewardedAdExempt,false);assert.equal(pubUser(user).darkFundUnlimited,false);
 }
 for(const servicePlan of ['service_month','service_year','service_custom']){
  const user={id:'u',servicePlan,serviceExpire:Date.now()+86400000};
  const result=pubUser(user);
  for(const key of ['goldAccess','courseAccess','rewardedAdExempt','darkFundUnlimited','darkFundEnabled'])assert.equal(result[key],true,key);
  assert.equal(result.decisionPioneerEnabled,false);
  assert.equal(policy.rewardedAdExempt(user),true);
  user.serviceExpire=Date.now()-1;const expired=pubUser(user);
  assert.equal(expired.goldAccess,true);assert.equal(expired.courseAccess,false);assert.equal(expired.darkFundUnlimited,false);assert.equal(policy.rewardedAdExempt(user),false);
 }
 assert.equal(pubUser({id:'u',decisionPioneerEnabled:true}).decisionPioneerEnabled,true);
});
function goldPage(user){
 let page,finishAd,finishData,ads=0,loads=0,backs=0;
 const deferredAd=new Promise(r=>finishAd=r),deferredData=new Promise(r=>finishData=r);
 vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.js'),'utf8'),{
  Page:p=>page=p,getApp:()=>({globalData:{statusBarHeight:20,navBarHeight:44}}),console,setTimeout,clearTimeout,
  wx:{showModal(){},showToast(){},navigateBack(){backs++}},
  require:id=>id.endsWith('/api')?{getAppSettings:async()=>({})}:id.endsWith('/store')?{isLogin:()=>true,syncMe:async()=>user}:id.endsWith('/paid-access')?{ensureAccess:async()=>true}:id.endsWith('/access-policy')?policy:{}
 });
 page.setData=(data, callback)=>{Object.assign(page.data,data);if(callback)callback();};page.goBack=()=>backs++;
 page.showGoldRewardedAd=()=>{ads++;return deferredAd};page.loadData=()=>{loads++;return deferredData};
 return {page,finishAd,finishData,stats:()=>({ads,loads,backs})};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('ordinary users watch one ad, while active service users enter directly without any ad',async()=>{
 const ordinary=goldPage({id:'u'}),ordinaryPending=ordinary.page.onLoad();await tick();
 assert.deepEqual(ordinary.stats(),{ads:1,loads:1,backs:0});
 assert.equal(ordinary.page.data.entryAdNotice,undefined);
 ordinary.finishData();await tick();assert.equal(ordinary.page.data.accessLocked,true);
 ordinary.finishAd(true);await ordinaryPending;assert.equal(ordinary.page.data.accessLocked,false);

 const service=goldPage({id:'s',serviceExpire:Date.now()+86400000}),servicePending=service.page.onLoad();await tick();
 assert.deepEqual(service.stats(),{ads:0,loads:1,backs:0});
 assert.equal(service.page.data.entryAdNotice,undefined);
 service.finishData();await servicePending;assert.equal(service.page.data.accessLocked,false);
});
test('chart paint gate resolves only after all expected charts report or page unload releases it',async()=>{
 const h=goldPage({id:'u'});h.page.data.marketCards=[{key:'turnover'},{key:'distribution'},{key:'intraday'}];
 let done=false;const wait=h.page.waitForChartPaint().then(()=>done=true);
 h.page.onChartPainted({detail:{key:'turnover'}});h.page.onChartPainted({detail:{key:'distribution'}});await tick();assert.equal(done,false);
 h.page.onChartPainted({detail:{key:'intraday'}});await wait;assert.equal(done,true);
 const view=fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.wxml'),'utf8');
 assert.match(view,/bindpainted="onChartPainted"/);assert.doesNotMatch(view,/wx:if="\{\{!?accessLocked\}\}"[^>]*class="body/);
});
