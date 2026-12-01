const test = require('node:test');
const assert = require('node:assert/strict');
const { feishuTokens, parseFeishuWebhooks } = require('../src/feishu-webhooks');
const { createRobot } = require('../src/replay-dingtalk');
const { sendPosterToChannel, robotConfiguration } = require('../src/gold-share');
const url = token => `https://open.feishu.cn/open-apis/bot/v2/hook/${token}`;
const parser = createRobot({ get: () => ({}), save() {} }).feishuTokenFromWebhook;

test('Feishu arrays support legacy values, deduplication, replacement and explicit clearing', () => {
  assert.deepEqual(feishuTokens({ replayFeishuToken: 'old' }), ['old']);
  assert.deepEqual(feishuTokens({ replayFeishuToken: 'old', replayFeishuTokens: ['a', 'a', 'b'] }), ['a','b']);
  assert.deepEqual(feishuTokens({ replayFeishuToken: 'old', replayFeishuTokens: [] }), []);
  for (const input of [[url('a'), url('b'), url('a')], JSON.stringify([url('a'),url('b')]), `${url('a')}\n${url('b')}`]) {
    assert.deepEqual(parseFeishuWebhooks(input, parser), ['a','b']);
  }
  assert.deepEqual(parseFeishuWebhooks('[]', parser), []);
  for (const input of ['[bad', [url('a'), 'https://example.com/hook'], [null], {}]) {
    assert.throws(() => parseFeishuWebhooks(input, parser));
  }
  assert.deepEqual(robotConfiguration({settings:{replayRobotToken:'ding',replayFeishuTokens:['a','b']}}), {dingTalk:true,feishu:true});
});

test('replay forwards to all unique Feishu targets while DingTalk remains one request', async () => {
  const note = { id:'n1',type:'live',title:'测试课',quarkUrl:'https://pan.quark.cn/s/abc' };
  const data = {notes:[note],settings:{replayRobotToken:'ding',replayFeishuTokens:['bad','ok','ok','network']}};
  const calls=[];
  const robot = createRobot({get:()=>data,save:async()=>{}}, async target => {
    const address=String(target); calls.push(address);
    if(address.endsWith('/network')) throw new Error('secret-url');
    return new Response(JSON.stringify(address.includes('dingtalk') ? {errcode:0} : {code:address.endsWith('/bad')?1:0}));
  });
  robot.track(note, {});
  const result=await robot.send('n1');
  assert.equal(calls.length,4);
  assert.equal(result.channels.dingTalk.state,'sent');
  assert.deepEqual(result.channels.feishu.targets.map(x=>x.state),['failed','sent','unknown']);
  assert.doesNotMatch(JSON.stringify(result), /secret-url|\/hook\//);
});

test('gold poster forwards to every Feishu target despite failures and keeps legacy support', async () => {
  const calls=[];
  const request=async target=>{
    calls.push(String(target));
    if(String(target).endsWith('/bad'))throw new Error('network');
    return new Response(JSON.stringify({code:0}));
  };
  const poster={record:{date:'2026-12-01'},url:'https://example.com/poster.png'};
  const result=await sendPosterToChannel({channel:'feishu',settings:{replayFeishuTokens:['bad','ok']},poster,request});
  assert.equal(calls.length,2);
  assert.equal(result.state,'failed');
  assert.equal(result.targets[1].state,'sent');
  const legacy=await sendPosterToChannel({channel:'feishu',settings:{replayFeishuToken:'old'},poster,request});
  assert.equal(legacy.state,'sent');
  const disabled=await sendPosterToChannel({channel:'feishu',settings:{replayFeishuTokens:[]},poster,request});
  assert.equal(disabled.state,'disabled');
});

test('incremental Feishu changes preserve existing and concurrent additions, and delete only selected rows', () => {
  const {feishuTargetRows,prepareFeishuChanges,applyFeishuChanges}=require('../src/feishu-webhooks');
  const settings={replayFeishuToken:'old'};
  const rows=feishuTargetRows(settings);
  assert.equal(rows.length,1);
  assert.doesNotMatch(JSON.stringify(rows),/old|\/hook\//);
  const add=prepareFeishuChanges({replayFeishuWebhookAdd:[url('new'),url('new')],replayFeishuWebhookRemove:[]},parser);
  assert.deepEqual(applyFeishuChanges(settings,add),['old','new']);
  assert.deepEqual(applyFeishuChanges({replayFeishuTokens:['old','concurrent']},add),['old','concurrent','new']);
  const remove=prepareFeishuChanges({replayFeishuWebhookAdd:[],replayFeishuWebhookRemove:[rows[0].id]},parser);
  assert.deepEqual(applyFeishuChanges({replayFeishuTokens:['old','new']},remove),['new']);
  assert.deepEqual(applyFeishuChanges(settings,prepareFeishuChanges({},parser)),['old']);
  assert.throws(()=>prepareFeishuChanges({replayFeishuWebhookAdd:['https://example.com']},parser));
  assert.throws(()=>prepareFeishuChanges({replayFeishuWebhookRemove:['bad-id']},parser));
});

test('admin plus button adds one input without replacing saved rows and sends incremental changes', () => {
  const fs=require('fs'),vm=require('vm');
  const html=fs.readFileSync(require.resolve('../public/admin/index.html'),'utf8');
  const script=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].find(m=>m[1].includes('function saveSettings()'))[1];
  let inserted='',focused=false,removed=false;
  const list={insertAdjacentHTML(position,html){assert.equal(position,'beforeend');inserted=html;},lastElementChild:{querySelector(){return {focus(){focused=true;}};}}};
  const nodes={adminLoginButton:{},settingReplayFeishuRows:list};
  const ctx=vm.createContext({localStorage:{getItem:()=>''},document:{getElementById:id=>nodes[id],querySelectorAll:()=>[{value:'  '+url('new')+'  '},{value:''}]},setTimeout,clearTimeout});
  vm.runInContext(script,ctx);
  vm.runInContext('addFeishuRow()',ctx);
  assert.match(inserted,/feishu-new-webhook/);assert.equal(focused,true);
  ctx.button={closest:()=>({dataset:{id:'a'.repeat(64)},remove(){removed=true;}})};
  vm.runInContext('removeFeishuRow(button)',ctx);
  assert.equal(removed,true);
  const body=JSON.parse(JSON.stringify(vm.runInContext('feishuChangesBody()',ctx)));
  assert.deepEqual(body,{replayFeishuWebhookAdd:[url('new')],replayFeishuWebhookRemove:['a'.repeat(64)]});
  assert.doesNotMatch(html,/填写后替换整个列表/);
});
