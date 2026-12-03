const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function harness(reviewModeEnabled, extraNotes=[]){
  const routes={},mod={exports:{}},today=require('../src/live-course').today();
  const data={settings:{reviewModeEnabled},users:[],notes:[
    {id:'manual',type:'live',category:'直播课',title:'手动直播课',visible:true,liveDate:today,liveAnchors:['沈云龙'],quarkUrl:'https://pan.quark.cn/s/example',time:3},
    {id:'imported',type:'live',category:'直播课',title:'同步课',visible:true,liveDate:today,liveAnchors:['朱胜国'],time:2},
    {id:'draft',type:'live',category:'直播课',title:'未发布',visible:false,liveDate:today,time:4},
    {id:'material',type:'material',category:'资料',visible:true,time:1}, ...extraNotes
  ]};
  const deps={
    '../db':{get:()=>data,save(){}},'../auth':{userIdFor:()=>null},
    '../util':require('../src/util'),'../note-access':require('../src/note-access'),
    '../live-course':require('../src/live-course'),
    '../course-policy':{...require('../src/course-policy'),ensureRotation:()=>false}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/public.js'),'utf8'),{module:mod,require:id=>deps[id]||{},console});
  mod.exports({get:(url,handler)=>routes[url]=handler,post(){}},Error);
  return (surface,filter='all')=>routes['/api/feed']({headers:{'x-client-surface':surface},query:{tab:'live',filter,page:1,size:8}});
}
test('web live tab includes published manual and imported courses even during mini-program review',()=>{
  const result=harness(true)('web');assert.deepEqual(Array.from(result.list,n=>n.id),['manual','imported']);
  assert.equal(result.list[0].hasResource,true);assert.equal(result.list[0].isLiveCourse,true);
  assert.equal(result.filters.find(f=>f.key==='all').count,2);
});
test('teacher and today filters include manual courses and omit drafts',()=>{
  const feed=harness(false);assert.deepEqual(Array.from(feed('web','沈云龙').list,n=>n.id),['manual']);
  assert.equal(feed('web','today').list.length,2);assert.equal(feed('mini').list.length,2);
});
test('review mode shows only published courses on the mini-program live tab',()=>{
 const result=harness(true)('mini');assert.deepEqual(Array.from(result.list,n=>n.id),['manual','imported']);
 assert.equal(result.filters.find(f=>f.key==='all').count,2);
});
test('specified JS replay appears in both all and free live lists during review',()=>{
 const lesson={id:'live_ef1caa16-16ac-46ab-b37a-6e6d07b6a45c',type:'live',title:'【课程回放】js模板使用 2026-11-04 18:45',visible:true,liveDate:'2026-11-04',liveStartTime:'2026-11-04 18:45',free:false,time:1};
 const feed=harness(true,[lesson]);
 for(const filter of ['all','free']){
  const result=feed('mini',filter);const found=result.list.find(n=>n.id===lesson.id);
  assert.ok(found);assert.equal(found.free,true);
 }
 const hidden=harness(true,[{...lesson,visible:false}])('mini','free');assert.ok(!hidden.list.some(n=>n.id===lesson.id));
});
