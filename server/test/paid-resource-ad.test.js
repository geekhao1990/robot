const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function harness(user={courseExpire:Date.now()+86400000},purchaseAllowed=false){
 let page,close,claimed=0,ads=0;const modals=[];
 const ad={onClose:f=>close=f,onError:()=>{},show:async()=>{ads++},load:async()=>{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/detail/detail.js'),'utf8'),{
  Page:p=>page=p,console,
  wx:{showLoading(){},hideLoading(){},showModal:args=>modals.push(args),createRewardedVideoAd:()=>ad},
  require:id=>id.endsWith('/store')?{syncMe:async()=>user,isLogin:()=>true}:id.endsWith('/api')?{getAppSettings:async()=>({rewardedAdEnabled:true,rewardedVideoAdUnitId:'adunit-test'})}:id.endsWith('/util')?{toast(){}}:id.endsWith('/access-policy')?require('../../miniprogram/utils/access-policy'):id.endsWith('/paid-access')?{active:u=>u.serviceExpire>Date.now()||u.courseAccessPermanent===true||u.courseExpire>Date.now(),ensureAccess:async()=>purchaseAllowed}:{}
 });
 page.setData=patch=>Object.assign(page.data,patch);page.data.note={id:'live',free:false,hasResource:true};
 page.showResource=async()=>{claimed++};
 return {page,modals,close:result=>close(result),claimed:()=>claimed,ads:()=>ads};
}
test('valid paid course members claim immediately without a rewarded ad',async()=>{
 for(const user of [{courseExpire:Date.now()+86400000},{courseAccessPermanent:true}]){
  const h=harness(user);await h.page.onGetResource();
  assert.equal(h.claimed(),1);assert.equal(h.ads(),0);assert.equal(h.page.data.resourceClaiming,false);
 }
});
test('free courses require complete ads for ordinary users and active course members alike',async()=>{
 for(const user of [{courseExpire:0},{courseExpire:Date.now()+86400000},{courseAccessPermanent:true}]){
  const h=harness(user);h.page.data.note.free=true;await h.page.onGetResource();
  assert.equal(h.claimed(),0);assert.equal(h.ads(),1);
  h.close({isEnded:true});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.claimed(),1);
 }
});
test('newly purchased course access claims immediately without a rewarded ad',async()=>{
 const h=harness({courseExpire:0},true);await h.page.onGetResource();assert.equal(h.claimed(),1);assert.equal(h.ads(),0);
});
test('free resource early close or missing SDK completion never claims',async()=>{
 for(const result of [undefined,{}, {isEnded:false}]){
  const h=harness();await h.page.handleGetResource();h.close(result);
  assert.equal(h.claimed(),0);assert.equal(h.page.data.resourceClaiming,false);
 }
});
test('expired course member who declines purchase cannot claim',async()=>{
 const h=harness({courseExpire:1});await h.page.handlePaidCourseResource();assert.equal(h.claimed(),0);
 assert.equal(h.page.data.resourceClaiming,false);
});

test('ordinary users start loading during ad playback and unlock only after completion',async()=>{
 for(const paidAccess of [true,false]){
  let page,loads=0,ads=0,backs=0;
  vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.js'),'utf8'),{
   Page:p=>page=p,getApp:()=>({globalData:{statusBarHeight:20,navBarHeight:44}}),
   wx:{navigateBack:()=>backs++,showModal:()=>{}},
   require:id=>id.endsWith('/api')?{getAppSettings:async()=>({})}:id.endsWith('/store')?{isLogin:()=>true,syncMe:async()=>({id:'u'})}:id.endsWith('/access-policy')?require('../../miniprogram/utils/access-policy'):id.endsWith('/paid-access')?{ensureAccess:async()=>paidAccess}:{}
  });
  page.setData=patch=>Object.assign(page.data,patch);page.loadData=async()=>{loads++};page.goBack=()=>backs++;
  page.waitForEntryAdConfirmation=async()=>{};
  page.showGoldRewardedAd=async()=>{ads++;return true};
  page.onLoad();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ads,1);assert.equal(loads,1);assert.equal(backs,0);
 }
});
test('active service packages enter gold directly without creating or showing an ad',async()=>{
 let page,loads=0,ads=0;
 vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.js'),'utf8'),{
  Page:p=>page=p,getApp:()=>({globalData:{statusBarHeight:20,navBarHeight:44}}),
  wx:{navigateBack:()=>{},showModal:()=>{}},
  require:id=>id.endsWith('/api')?{getAppSettings:async()=>({})}:id.endsWith('/store')?{isLogin:()=>true,syncMe:async()=>({id:'service',serviceActive:true})}:id.endsWith('/access-policy')?require('../../miniprogram/utils/access-policy'):{}
 });
 page.setData=patch=>Object.assign(page.data,patch);page.loadData=async()=>{loads++};
 page.waitForEntryAdConfirmation=()=>{throw Error('service package must not show ad confirmation')};
 page.showGoldRewardedAd=async()=>{ads++;return true};
 await page.onLoad();
 assert.equal(ads,0);assert.equal(loads,1);assert.equal(page.data.accessLocked,false);
});
test('all active service packages bypass rewarded ads on free and paid courses',async()=>{
 for(const free of [true,false]){
  const h=harness({serviceExpire:Date.now()+86400000});h.page.data.note.free=free;
  await h.page.onGetResource();assert.equal(h.claimed(),1);assert.equal(h.ads(),0);
 }
 const h=harness({serviceExpire:Date.now()-1});h.page.data.note.free=true;
 await h.page.onGetResource();assert.equal(h.claimed(),0);assert.equal(h.ads(),1);
});


test('missing replay URL immediately shows the configured-entry modal without ads or claiming',async()=>{
 for(const free of [true,false]){
  const h=harness();h.page.data.note={id:'live',isLiveCourse:true,livePlaybackAvailable:false,hasResource:false,free};
  await h.page.onGetResource();
  assert.equal(h.modals.length,1);assert.equal(h.modals[0].content,'没有配置入口');assert.equal(h.ads(),0);assert.equal(h.claimed(),0);
 }
 const h=harness();h.page.data.note.hasResource=false;await h.page.handleGetResource();assert.equal(h.modals[0].content,'没有配置入口');assert.equal(h.ads(),0);
});
