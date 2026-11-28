const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {pubUser,goldAccess}=require('../src/util');
const policy=require('../../miniprogram/utils/access-policy');
test('registration unlocks gold; active service plans also bypass the gold ad',()=>{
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
function goldPage(user, clock = {setTimeout, clearTimeout}){
 let page,finishAd,finishData,ads=0,loads=0,backs=0;
 const deferredAd=new Promise(r=>finishAd=r),deferredData=new Promise(r=>finishData=r);
 vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.js'),'utf8'),{
  Page:p=>page=p,getApp:()=>({globalData:{statusBarHeight:20,navBarHeight:44}}),console,...clock,
  wx:{showModal(){},showToast(){},navigateBack(){backs++}},
  require:id=>id.endsWith('/api')?{getAppSettings:async()=>({})}:id.endsWith('/store')?{isLogin:()=>true,syncMe:async()=>user}:id.endsWith('/paid-access')?{ensureAccess:async()=>true}:id.endsWith('/access-policy')?policy:{}
 });
 page.setData=(data, callback)=>{Object.assign(page.data,data);if(callback)callback();};page.goBack=()=>backs++;
 page.showGoldRewardedAd=()=>{ads++;return deferredAd};page.loadData=()=>{loads++;return deferredData};
 return {page,finishAd,finishData,stats:()=>({ads,loads,backs})};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('data starts before ad finishes, failed ads stay on the page with retry, service users enter without an ad',async()=>{
 for(const allowed of [true,false]){
  const h=goldPage({id:'u'}),pending=h.page.onLoad();await tick();
  assert.deepEqual(h.stats(),{ads:0,loads:1,backs:0});
  h.page.confirmEntryAd();h.page.confirmEntryAd();await tick();
  assert.deepEqual(h.stats(),{ads:1,loads:1,backs:0});
  h.finishData();await tick();assert.equal(h.page.data.accessLocked,true);
  h.finishAd(allowed);await pending;
  assert.equal(h.page.data.accessLocked,!allowed);
  assert.equal(h.page.data.rewardedAdRetryVisible,!allowed);
  assert.equal(h.stats().backs,0);
  if(!allowed){
   h.page.showGoldRewardedAd=()=>Promise.resolve(true);
   await h.page.retryGoldEntryAd();
   assert.equal(h.page.data.accessLocked,false);
   assert.equal(h.page.data.rewardedAdRetryVisible,false);
  }
 }
 const service=goldPage({id:'s',serviceExpire:Date.now()+86400000}),pending=service.page.onLoad();await tick();
 assert.equal(service.page.data.entryAdNotice,false);
 service.page.confirmEntryAd();await tick();
 assert.deepEqual(service.stats(),{ads:0,loads:1,backs:0});
 service.finishData();await tick();await pending;assert.equal(service.page.data.accessLocked,false);
});
test('chart paint gate resolves only after all expected charts report or page unload releases it',async()=>{
 const h=goldPage({id:'u'});h.page.data.marketCards=[{key:'turnover'},{key:'distribution'},{key:'intraday'}];
 let done=false;const wait=h.page.waitForChartPaint().then(()=>done=true);
 h.page.onChartPainted({detail:{key:'turnover'}});h.page.onChartPainted({detail:{key:'distribution'}});await tick();assert.equal(done,false);
 h.page.onChartPainted({detail:{key:'intraday'}});await wait;assert.equal(done,true);
 const view=fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.wxml'),'utf8');
 assert.match(view,/bindpainted="onChartPainted"/);assert.doesNotMatch(view,/wx:if="\{\{!?accessLocked\}\}"[^>]*class="body/);
});

test('金手指进入提示三秒后只打开一次广告，离开页面时取消', async () => {
  for (const leave of [true, false]) {
    const timers = new Map();
    let nextId = 0;
    const clock = {
      setTimeout(fn, ms) { assert.equal(ms, 3000); timers.set(++nextId, fn); return nextId; },
      clearTimeout(id) { timers.delete(id); },
    };
    const h = goldPage({id:'u'}, clock);
    const entry = h.page.onLoad();
    await tick();
    assert.equal(h.page.data.entryAdNotice, true);
    assert.equal(timers.size, 1);
    const firstTimeout = [...timers.values()][0];
    h.page.onHide();
    assert.equal(timers.size, 0);
    if (leave) {
      h.page.onUnload();
      firstTimeout();
      await entry;
      assert.equal(h.stats().ads, 0);
    } else {
      h.page.onShow();
      const timeout = [...timers.values()][0];
      timeout();
      h.page.confirmEntryAd();
      await tick();
      assert.equal(h.page.data.entryAdNotice, false);
      assert.equal(h.stats().ads, 1);
      h.finishAd(true);
      h.finishData();
      await entry;
    }
  }
});
