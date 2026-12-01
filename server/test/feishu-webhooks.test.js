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
