const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
test('fund reading guide and gold update notice are visible without retired controls',()=>{
  const read=name=>fs.readFileSync(path.join(__dirname,`../../miniprogram/pages/${name}/${name}.wxml`),'utf8');
  const dark=read('dark-funds'),gold=read('gold-finger');
  assert.match(dark,/bindtap="switchTab">个股查询/);
  assert.match(dark,/怎么读这份资金流向/);
  assert.match(dark,/G \/ S 信号<text class="fund-update-tag">每日收盘后更新<\/text>/);
  assert(gold.indexOf('bindtap="showHistoryInfo"')>gold.indexOf('点金历史'));
  assert(gold.indexOf('class="history-title"')<gold.indexOf('bindtap="showHistoryInfo"'));
  assert.doesNotMatch(gold,/bindtap="refreshGoldFinger"/);
  assert.doesNotMatch(gold, /<ad\b|gold-ad-slot/);
  assert.doesNotMatch(gold, /history-reading-note">Tips：/);
  assert.doesNotMatch(gold, /以设定更新时间为准/);
  assert.match(fs.readFileSync(path.join(__dirname,'../../miniprogram/pages/gold-finger/gold-finger.js'),'utf8'), /showHistoryInfo\(\)[\s\S]*?content: '非实时更新，每半小时更新一次/);
  assert.match(gold, /<page-refresher[^>]*bindrefresh="onUnifiedRefresh"/);
  const goldCss=fs.readFileSync(path.join(__dirname,'../../miniprogram/pages/gold-finger/gold-finger.wxss'),'utf8');
  assert.doesNotMatch(goldCss, /\.history-refresh/);
  assert.doesNotMatch(goldCss, /\.history-reading-note/);
  const table=fs.readFileSync(path.join(__dirname,'../../miniprogram/templates/gold-finger-table.wxml'),'utf8');
  assert.match(table, /history-position-col">建议水位/);
});

test('dark-fund recharge exposes the current ten-query, week and month packs',()=>{
  const base=path.join(__dirname,'../../miniprogram/pages/dark-funds/dark-funds');
  const source=fs.readFileSync(base+'.js','utf8');
  const markup=fs.readFileSync(base+'.wxml','utf8');
  assert.match(source,/createDarkFundTopupOrder\('dark_fund_10'\)/);
  assert.match(source,/sku: 'dark_fund_10'/);
  assert.match(source,/sku: 'dark_fund_week'/);
  assert.match(source,/sku: 'dark_fund_month'/);
  assert.doesNotMatch(source,/sku: 'dark_fund_(100|300|500|1000)'/);
  assert.match(markup,/class="recharge-button" bindtap="openTopupModal"/);
  assert.match(markup,/10次1元 · 7天14元/);
  assert.match(markup,/包月29\.9元 · 含30天金手指/);
  assert.match(markup,/bindtap="purchaseTopup"/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../public/web/dark-funds.js'),'utf8'),/7天9\.9元|30天29元/);
  assert.doesNotMatch(markup + source, /7天9\.9元|包月29元|每日限(?:49|99)次/);
});
test('query buttons are compact and stacked beside the input; member gating remains',()=>{
  const base=path.join(__dirname,'../../miniprogram/pages/dark-funds/dark-funds');
  const wxml=fs.readFileSync(base+'.wxml','utf8'),css=fs.readFileSync(base+'.wxss','utf8');
  assert.match(wxml,/<button wx:if="\{\{goldActive\}\}"[^>]+bindtap="prepareGoldQuery"[^>]+><text class="query-button-title">会员查询/);
  assert.match(wxml, /<text class="query-button-queue">\{\{goldDarkFundAvailable \? '每日1次' : '今日已用'\}\}<\/text>/);
  assert.doesNotMatch(wxml, /code-caption|query-status|今日会员查询已使用/);
  assert.match(css, /\.code-input \{[^}]*font-size: 30rpx/);
  assert.match(css, /\.stock-search-placeholder \{[^}]*font-size: 28rpx/);
  assert.match(wxml, /class="fund-reading-title">怎么读这份资金流向<\/view>/);
  assert.match(css, /\.query-controls \{ display: flex; align-items: stretch; gap: 16rpx/);
  assert.match(css, /\.query-actions \{[^}]*flex-direction: column/);
  assert.match(css, /\.query-actions > button\.query-button \{[^}]*width: 100%;[^}]*height: 76rpx/);
  assert.match(wxml, /class="query-controls">[\s\S]*class="code-box">[\s\S]*class="query-actions /);
  assert.match(wxml, /class="quota-summary"/);
  assert.match(wxml, /剩余查询次数/);
  assert.doesNotMatch(wxml, /query-pair/);
  assert.match(wxml, /class="recharge-button" bindtap="openTopupModal"/);
  assert.match(wxml, /bindtap="prepareIntradayQuery"/);
  assert.match(wxml,/dateLoading \|\| querying \|\| !goldDarkFundAvailable/);
});
function page(api){
  let page,scheduled;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../miniprogram/pages/dark-funds/dark-funds.js'),'utf8'),{
    require:()=>api,Page:p=>page=p,wx:{},setTimeout:fn=>{scheduled=fn;return 1;},clearTimeout(){},
  });
  page.setData=patch=>Object.assign(page.data,patch);
  return {page,run:()=>scheduled()};
}
test('Chinese candidates require selection and stale responses cannot overwrite new input',async()=>{
  const pending=[];const {page:p,run}=page({searchStocks:q=>new Promise(resolve=>pending.push({q,resolve}))});
  p.onCodeInput({detail:{value:'贵州'}});run();
  p.onCodeInput({detail:{value:'ztkj'}});run();
  pending[0].resolve({list:[{stockCode:'600519',stockName:'贵州茅台'}]});
  await new Promise(setImmediate);assert.equal(p.data.stockSuggestions.length,0);
  pending[1].resolve({list:[{stockCode:'600522',stockName:'中天科技'}]});
  await new Promise(setImmediate);assert.equal(p.data.stockCode,'');
  p.selectStock({currentTarget:{dataset:{code:'600522'}}});
  assert.equal(p.data.stockCode,'600522');assert.equal(p.data.stockSuggestion.stockName,'中天科技');
  p.onCodeInput({detail:{value:''}});assert.equal(p.data.stockSuggestion,null);assert.equal(p.data.stockCode,'');
});
test('ranking refresh loads data without repeatedly opening interstitial',async()=>{
  let ads=0;
  const {page:p}=page({getAppSettings:async()=>({darkFundsRankingInterstitialAdUnitId:'adunit-test'}),
    getDarkFundRanking:async()=>({empty:true}),showQueryAd:()=>{ads++;return {promise:Promise.resolve(true),cancel(){}};}});
  p.data.tab='ranking';
  p.data.rankingEnabled=true;
  await p.loadRanking();await p.loadRanking();assert.equal(ads,1);
});
