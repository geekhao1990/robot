const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {createRouter}=require('../src/router');
const db=require('../src/db');
const {render}=require('../src/sentiment-render');
const {register,merge}=require('../src/sentiment-studio');

const data={date:'2026年12月11日',market:{},rows:[
  {name:'牛弟',change:'+2%',mentalState:'原文',performance:'123'},
  {name:'大胡子',change:'-3%',mentalState:'原文'}
]};
test('only comments and deletion can change a snapshot',()=>{
  const build=rows=>merge({data},{template:'game',rows});
  for (const rows of [[],[{id:1},{id:0}],[{id:0},{id:0}],[{id:2}],[{id:0,comment:'长'.repeat(31)}],
    ...['name','avatar','change','performance','strength','recentState'].map(k=>[{id:0,[k]:'x'}])])
    assert.throws(()=>build(rows),{status:400});
  const result=build([{id:0,comment:'收工'}]);
  assert.deepEqual(result.data.rows,[{...data.rows[0],mentalState:'收工'}]);
  assert.equal(data.rows[0].mentalState,'原文');
});

for (const template of ['classic','game','tabloid','cyber']) {
  test(template+' renders a single remaining row with both edge marks',async()=>{
    const canvas=await render({...data,rows:data.rows.slice(0,1)},template);
    assert.equal(canvas.height,1440);
    assert.equal(canvas.width,template==='classic'?1101:1080);
    const ctx=canvas.getContext('2d');
    for (const [y,color] of [[0,[255,230,0,255]],[1439,[0,0,0,255]]]) {
      const pixels=ctx.getImageData(0,y,canvas.width,1).data;
      assert.ok(Buffer.from(pixels).includes(Buffer.from([...color,...color,...color,...color])));
    }
  });
}

test('publish, moderation, real worker, ownership, cache, quota, withdraw',async t=>{
  const now=Date.now();
  const state={users:[{id:'u',wxOpenId:'test'},{id:'v'}],sessions:{
    admin:{adm:{username:'test',expiresAt:now+60000}},
    app:{a:{userId:'u',expiresAt:now+60000},b:{userId:'v',expiresAt:now+60000}}
  }};
  t.mock.method(db,'get',()=>state);
  t.mock.method(db,'save',async()=>{});
  const router=createRouter();
  register(router,{maintenance:false});
  const root='/api/admin/ladder/sentiment/';
  const call=async (method,url,token,body={})=>{
    const route=router.match(method,url);
    return route.handler({headers:{authorization:token},body,params:route.params});
  };
  await assert.rejects(call('POST',root+'publish','a',{data}),{status:401});
  const {id}=await call('POST',root+'publish','adm',{data});
  const latest=await call('GET','/api/sentiment/latest');
  assert.equal(latest.id,id);
  assert.match(latest.rows[0].avatar,/niudi/);
  const post=()=>call('POST','/api/sentiment/generate','a',{id,template:'classic',rows:[{id:0,comment:'新吐槽'}]});
  process.env.WECHAT_APP_ID='test';
  process.env.WECHAT_APP_SECRET='test';
  process.env.SENTIMENT_DAILY_LIMIT='2';
  let suggest='risky';
  t.mock.method(global,'fetch',async url=>({ok:true,json:async()=>url.includes('stable_token')?
    {access_token:'mock',expires_in:7200}:{errcode:0,result:{suggest}}}));
  await assert.rejects(post(),{status:400});
  suggest='pass';
  async function result(){
    const {task}=await post();
    const url='/api/sentiment/task/'+task;
    await assert.rejects(call('GET',url,'b'),{status:404});
    for(let n=0;n<150;n++){
      const job=await call('GET',url,'a');
      if(job.status==='ready') return job.url;
      assert.equal(job.status,'queued');
      await wait(100);
    }
    assert.fail('worker timeout');
  }
  const file=await result();
  assert.equal(fs.readFileSync(path.join(__dirname,'../public',file)).subarray(1,4).toString(),'PNG');
  assert.equal(await result(),file);
  await assert.rejects(post(),{status:429});
  await call('POST',root+'withdraw','adm',{id});
  await assert.rejects(post(),{status:409});
  assert.equal((await call('GET','/api/sentiment/latest')).published,false);
});
