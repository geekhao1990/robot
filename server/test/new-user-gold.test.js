const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {grantNewUserGold}=require('../src/new-user-gold');
test('new registration receives four non-expiring dark-fund queries without any gold expiry',()=>{
  const u={goldExpire:0};assert.equal(grantNewUserGold(u,1000),true);assert.equal(u.goldExpire,0);
  assert.equal(u.goldOpenedAt,undefined);assert.equal(u.newUserGoldGiftAt,undefined);
  assert.equal(u.darkFundTrialRemaining,4);assert.equal(u.darkFundTrialGranted,4);
  assert.equal(Object.hasOwn(u,'darkFundTrialExpireAt'),false);
  assert.equal(Object.hasOwn(u,'darkFundTrialExpiresAt'),false);
  assert.equal(grantNewUserGold(u,2000),false);
  for(const old of [{goldExpire:1},{goldOpenedAt:1},{goldActivatedAt:1},{newUserGoldGiftAt:1}]) assert.equal(grantNewUserGold(old,1000),false);
});
test('admin permanent count includes the four new-user credits',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/admin/index.html'),'utf8');
 assert.match(html,/Number\(u\.darkFundTrialRemaining\)/);
 assert.match(html,/Number\(u\.darkFundManualRemaining\) \|\| 0\) \+ trialDarkFundRemaining/);
 assert.match(html,/新用户 \$\{trialDarkFundRemaining\}/);
});

test('four trial credits are consumed individually and never regranted',()=>{
 const {consumeTrial,trialRemaining,ensureTrial}=require('../src/dark-fund-trial');
 const u={id:'new'};grantNewUserGold(u,1000);
 for(let n=4;n>0;n--){assert.equal(trialRemaining(u),n);assert.equal(consumeTrial(u),true);}
 assert.equal(consumeTrial(u),false);assert.equal(ensureTrial({darkFundOrders:[]},u),false);
 assert.equal(grantNewUserGold(u,2000),false);assert.equal(trialRemaining(u),0);
});
