const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../../miniprogram');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('every existing native-refresh module uses the home animation and disables duplicate native indicator', () => {
  for (const name of ['gold-finger','dark-funds','order-center','tutorials','message-center','tonghua-hot','market-board']) {
    const base = `pages/${name}/${name}`;
    const config = JSON.parse(read(base+'.json'));
    assert.equal(config.enablePullDownRefresh, false, name);
    assert.equal(config.usingComponents['page-refresher'], '/components/page-refresher/index', name);
    assert.match(read(base+'.wxml'), /id="page-refresher"[^>]*bindrefresh="onUnifiedRefresh"/, name);
    assert.match(read(base+'.js'), /onUnifiedRefresh\(\).*refreshPage\(this\)/, name);
  }
  const indicator = template => template.match(/<view slot="refresher" class="refresh-indicator">([\s\S]*?)<\/view>\s*<text>([\s\S]*?)<\/text>/)?.[0].replace(/\s+/g,' ');
  assert.equal(indicator(read('pages/index/index.wxml')), indicator(read('components/page-refresher/index.wxml')));
  assert.match(read('components/page-refresher/index.wxss'), /refresh-indicator.wxss/);
  assert.match(read('app.wxss'), /refresh-indicator.wxss/);
  assert.match(read('pages/market-board/market-board.wxml'), /bindbottom="onReachBottom"/);
});

test('shared indicator flips at home threshold, deduplicates refresh and forwards pagination', () => {
  let def; const events=[];
  vm.runInNewContext(read('components/page-refresher/index.js'), {Component: value => {def=value;}});
  const c={...def.methods,data:{...def.data},setData(p){Object.assign(this.data,p);},triggerEvent(e){events.push(e);}};
  c.pulling({detail:{dy:63}});assert.equal(c.data.refreshReady,false);
  c.pulling({detail:{dy:64}});assert.equal(c.data.refreshReady,true);
  c.refresh();c.refresh();assert.deepEqual(events,['refresh']);
  assert.equal(c.data.refreshing,true);assert.equal(c.data.refreshReady,false);
  c.bottom();assert.deepEqual(events,['refresh','bottom']);
  c.finish();assert.equal(c.data.refreshing,false);
});

test('shared page bridge waits, deduplicates and ends animation even on failed requests', async () => {
  const {refreshPage}=require('../../miniprogram/utils/page-refresh');
  let done, count=0, finished=0;
  const page={selectComponent:()=>({finish(){finished++;}}),onPullDownRefresh(){count++;return new Promise(resolve=>{done=resolve;});}};
  const a=refreshPage(page),b=refreshPage(page);await Promise.resolve();
  assert.equal(a,b);assert.equal(count,1);assert.equal(finished,0);
  done();await a;assert.equal(finished,1);
  const original=global.wx;global.wx={showToast(){}};
  try {page.onPullDownRefresh=async()=>{throw Error('offline');};await refreshPage(page);assert.equal(finished,2);}
  finally {global.wx=original;}
});

test('tabbar white paint covers full bar and safe area under its content and menu dimmer', () => {
  const css=read('custom-tab-bar/index.wxss'),view=read('custom-tab-bar/index.wxml');
  assert.match(view,/style="background-color: #ffffff;"/);
  assert.match(view,/class="tab-solid-background"/);
  assert.match(css,/\.tab-solid-background \{[^}]*bottom: 0;[^}]*background: #ffffff;/);
  assert.match(css,/\.tab-item \{\s*position: relative;\s*z-index: 1;/);
  assert.match(css,/\.tab-dimmer \{[^}]*z-index: 2;/);
  assert.match(css,/\.menu-open \.plus-item \{[^}]*z-index: 3;/);
});
