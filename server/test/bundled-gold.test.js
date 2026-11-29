const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {activateCloseDarkFund,activateCourse,activateService}=require('../src/membership');
const now=Date.parse('2026-11-14T12:00:00+08:00'),day=86400000;
test('monthly grant and renewal do not grant gold',()=>{
 const u={goldExpire:0};activateCloseDarkFund(u,now,30);assert.equal(u.goldExpire,0);
 activateCloseDarkFund(u,now,30);assert.equal(u.goldExpire,0);
 const longer={goldExpire:now+365*day};activateCloseDarkFund(longer,now,30);assert.equal(longer.goldExpire,now+365*day);
 const week={goldExpire:0};activateCloseDarkFund(week,now,7);assert.equal(week.goldExpire,0);
});
test('all service plans preserve rather than extend historical gold expiry',()=>{
 for(const plan of ['service_month','service_year']){
  const u={goldExpire:123};activateService(u,plan,now);assert.equal(u.goldExpire,123);
 }
});
test('course helpers preserve expiry in persisted app snapshot and require supported durations',()=>{
 const u={id:'u'};activateCourse(u,365,now);assert.equal(u.courseExpire,now+365*day);assert.equal(u.goldExpire,undefined);
 assert.throws(()=>activateCourse(u,360,now));
 const state=require('../src/db')._testing.appStateSnapshot({users:[u]});assert.equal(state.users[0].courseExpire,u.courseExpire);
});
test('admin exposes course controls; gold confirmation has no validity-period extra text',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'../..',f),'utf8');
 const admin=read('server/public/admin/index.html');
 const paidAccess=read('miniprogram/utils/paid-access.js');
 assert.match(admin,/setCourseMember\([^\n]+30,this/);assert.match(admin,/setCourseMember\([^\n]+365,this/);assert.match(admin,/关闭课程会员/);
 assert.match(admin,/\/course'/);
 assert.match(paidAccess,/confirmPurchase\('所有老师直播课30天','¥19\.00','免费课程需看激励广告，服务包用户免广告。'\)/);
 assert.doesNotMatch(paidAccess,/收费课程直接领取/);
 for(const f of ['miniprogram/utils/paid-access.js','miniprogram/pages/detail/detail.js'])assert.doesNotMatch(read(f),/有效期内通过激励广告查看；到期后需续费/);
});
test('database reload no longer backfills bundled gold or adds query credits',()=>{
 const vm=require('node:vm'),{createRequire}=require('node:module');
 const file=path.join(__dirname,'../src/db.js');
 const end=Date.now()+20*day;
 const state={users:[{id:'u',goldExpire:0,darkFundCloseExpire:end,darkFundManualRemaining:4}]};
 const context={require:createRequire(file),module:{exports:{}},__dirname:path.dirname(file),process,console,state};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\ndb=state;ensureContentTypes();',context);
 const u=state.users.find(u=>u.id==='u');
 assert.equal(u.goldExpire,0);assert.equal(u.darkFundManualRemaining,4);
 const snapshots=context.module.exports._testing;
 assert.equal(snapshots.appStateSnapshot(state).users[0].bundledGoldRepairV1,undefined);
 assert.equal(snapshots.normalizedStateSnapshot(state).entitlements[0].goldExpire,0);
 u.goldExpire=0;vm.runInNewContext('ensureContentTypes();',context);assert.equal(u.goldExpire,0);
});
