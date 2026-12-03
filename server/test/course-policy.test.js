const test=require('node:test');
const assert=require('node:assert/strict');
const policy=require('../src/course-policy');
const {pubNote}=require('../src/util');
const day=86400000,now=Date.parse('2026-11-13T12:00:00+08:00');
const note=(teacher,date='2026-11-13')=>({type:'live',visible:true,liveAnchors:[teacher],liveDate:date,liveStartTime:date+' 19:00',quarkUrl:'https://pan.quark.cn/s/example'});
test('random teacher is stable, weekend retains Friday, Monday excludes Friday, persists across reload',()=>{
 const data={notes:[note('朱胜国'),note('杨光松')]};
 assert.equal(policy.ensureRotation(data,now),true);
 const chosen=policy.freeTeacher(data,now);
 assert.equal(data.notes.filter(n=>policy.isFree(n,data,now)).length,1);
 data.notes.push(note('张庆国'));assert.equal(policy.ensureRotation(data,now+1000),false);
 assert.equal(policy.freeTeacher(JSON.parse(JSON.stringify(data)),now+1000),chosen);
 assert.equal(policy.ensureRotation(data,now+day),false);
 assert.equal(policy.ensureRotation(data,now+day*2),false);
 assert.equal(policy.freeTeacher(data,now+day*2),chosen);
 data.notes.push(note('张庆国','2026-11-16'));
 assert.equal(policy.ensureRotation(data,now+day*3),true);assert.equal(policy.freeTeacher(data,now+day*3),'张庆国');
 assert.equal(policy.isFree(note(chosen),data,now+day*3),true);
});
test('admin can manually replace the platform daily free teacher',()=>{
 const data={notes:[note('朱胜国'),note('杨光松')],courseFreeRotation:{date:'2026-11-13',teacher:'朱胜国'},courseFreeRotationHistory:{'2026-11-13':'朱胜国'}};
 policy.setFreeTeacher(data,'杨光松',now);
 assert.equal(policy.freeTeacher(data,now),'杨光松');
 assert.equal(policy.isFree(note('杨光松'),data,now),true);
 assert.equal(policy.isFree(note('朱胜国'),data,now),false);
 assert.throws(()=>policy.setFreeTeacher(data,'今天无课',now),/没有可选择/);
});

test('temporary all-live-course free window expires back to the original allocation',()=>{
 const data={notes:[note('朱胜国'),note('杨光松')],courseFreeRotation:{date:'2026-11-13',teacher:'朱胜国'},courseFreeRotationHistory:{'2026-11-13':'朱胜国'},settings:{liveCoursesAllFreeEnabled:true,liveCoursesAllFreeUntil:now+60000}};
 assert.equal(policy.isFree(note('杨光松'),data,now),true);
 assert.equal(policy.isFree(note('杨光松'),data,now+60001),false);
 assert.equal(policy.isFree(note('朱胜国'),data,now+60001),true);
 data.settings.liveCoursesAllFreeEnabled=false;
 assert.equal(policy.isFree(note('杨光松'),data,now),false);
});

test('only course entitlement qualifies; gold alone does not; expiry is strict',()=>{
 assert.equal(policy.courseAccess({goldExpire:now+day},now),false);
 assert.equal(policy.courseAccess({darkFundCloseExpire:now+day,goldExpire:now+day},now),false);
 assert.equal(policy.courseAccess({courseExpire:now},now),false);
 assert.equal(policy.courseAccess({courseExpire:now+1},now),true);
});
test('free status and short teacher tags are serialized without resource leakage',()=>{
 const n=note('朱胜国',require('../src/trading-date').latestTradingDate()),data={notes:[n]};
 policy.ensureRotation(data);
 const out=pubNote(n,data);assert.equal(out.free,true);
 assert.deepEqual(out.liveTags.map(t=>t.label),['可回放','免费课程','朱老师']);
 assert.equal(out.quarkUrl,undefined);
 assert.equal(policy.teacherLabel('杨光松'),'杨老师');
 assert.equal(policy.teacherLabel('朱胜国',['朱胜国','朱老师']),'朱老师');
  assert.equal(policy.teacherLabel('胡中浩',['胡中浩','胡亚伟']),'胡老师');
  assert.equal(policy.teacherLabel('胡亚伟',['胡中浩','胡亚伟']),'胡老师');
  assert.equal(policy.teacherLabel('张庆国'),'张老师');
  assert.equal(policy.teacherLabel('张群'),'张老师');
  assert.equal(policy.teacherLabel('盛栋'),'盛老师');
  assert.equal(policy.teacherLabel('盛卉'),'盛老师');
 assert.equal(policy.isFree({type:'normal',free:true},data),true);
 const old=pubNote(note('朱胜国','2026-11-01'),data);
 assert.equal(old.free,false);
 assert(!old.liveTags.some(t=>t.key==='free'));
});

test('only selected teacher courses dated today are free, never old or future courses',()=>{
 const data={notes:[note('朱胜国'),note('杨光松')],courseFreeRotation:{date:'2026-11-13',teacher:'朱胜国'}};
 assert.equal(policy.isFree(note('朱胜国'),data,now),true);
 assert.equal(policy.isFree(note('杨光松'),data,now),false);
 for(const date of ['2026-11-12','2026-11-14']){
  const n={...note('朱胜国',date),free:true,updatedAt:now,quarkBackfilledAt:now};
  assert.equal(policy.isFree(n,data,now),false);
 }
 assert.equal(policy.isFree(note('朱胜国'),data,now+day),true);
 assert.equal(policy.isFree(note('朱胜国'),data,now+day*2),true);
 assert.equal(policy.isFree(note('朱胜国','2026-11-14'),data,now+day),false);
 assert.equal(policy.isFree(note('朱胜国'),data,now+day*61),true);
});

test('the daily free teacher must have a visible course on that exact date',()=>{
 const data={liveTableAnchors:['朱胜国','杨光松','当天无课'],notes:[note('朱胜国'),note('杨光松'),note('历史老师','2026-11-12'),{...note('隐藏老师'),visible:false}]};
 let options;
 assert.equal(policy.ensureRotation(data,now,n=>{options=n;return 0;}),true);
 assert.equal(options,2);
 const teacher=policy.freeTeacher(data,now);assert.ok(['朱胜国','杨光松'].includes(teacher));
 const empty={liveTableAnchors:['朱胜国','杨光松'],notes:[]};
 assert.equal(policy.ensureRotation(empty,now),false);
 assert.equal(policy.freeTeacher(empty,now),'');
 data.notes=data.notes.filter(n=>policy.courseDate(n)!=='2026-11-13');
 data.liveTableAnchors=[];
 assert.equal(policy.ensureRotation(data,now),false);
 assert.equal(policy.freeTeacher(data,now),teacher);
});

test('current timetable rooms keep the free-teacher selector available when notes are hidden',()=>{
 const hidden={...note('朱胜国'),id:'hidden-live',visible:false};
 const data={notes:[hidden],liveTableRooms:{123:{room:'123',noteId:'hidden-live',startTime:'2026-11-13 19:00',anchors:['朱胜国','杨光松']}}};
 assert.deepEqual(policy.freeTeacherOptions(data,now),['朱胜国','杨光松']);
 assert.equal(policy.ensureRotation(data,now),true);
 const selected=policy.freeTeacher(data,now);
 assert.ok(['朱胜国','杨光松'].includes(selected));
 policy.setFreeTeacher(data,selected==='朱胜国'?'杨光松':'朱胜国',now);
 assert.equal(policy.freeTeacher(data,now),selected==='朱胜国'?'杨光松':'朱胜国');
});

test('weekday random draw excludes prior teacher and a one-teacher roster never repeats',()=>{
 const data={notes:[note('甲'),note('乙'),note('丙')],courseFreeRotation:{date:'2026-11-12',teacher:'乙'}};
 let size;policy.ensureRotation(data,now,n=>{size=n;return n-1;});
 assert.equal(size,2);assert.notEqual(policy.freeTeacher(data,now),'乙');
 const incomplete={notes:[note('乙')],courseFreeRotation:{date:'2026-11-12',teacher:'乙'}};
 assert.equal(policy.ensureRotation(incomplete,now),true);assert.equal(policy.freeTeacher(incomplete,now),'乙');
});

test('Beijing midnight changes eligibility and legacy date fallback is conservative',()=>{
 const n={type:'live',liveAnchors:['朱胜国'],time:Date.parse('2026-11-15T16:00:00Z')};
 const data={notes:[n]};
 assert.equal(policy.courseDate(n),'2026-11-16');
 assert.equal(policy.isFree(n,data,Date.parse('2026-11-15T15:59:59Z')),false);
 assert.equal(policy.isFree(n,data,Date.parse('2026-11-15T16:00:00Z')),true);
 assert.equal(policy.courseDate({...n,liveStartTime:'2026-11-12 19:00'}),'2026-11-12');
 assert.equal(policy.courseDate({updatedAt:now}),'');
 assert.equal(policy.courseDate({time:Infinity}),'');
});

test('long holiday keeps previous trading day courses, not other dates or other teachers',()=>{
 const data={liveTableAnchors:['朱胜国','杨光松'],courseFreeRotation:{date:'2026-09-30',teacher:'朱胜国'}};
 const holiday=Date.parse('2026-10-05T12:00:00+08:00');
 assert.equal(policy.isFree(note('朱胜国','2026-09-30'),data,holiday),true);
 assert.equal(policy.isFree(note('杨光松','2026-09-30'),data,holiday),false);
 assert.equal(policy.isFree(note('朱胜国','2026-10-05'),data,holiday),false);
 assert.equal(policy.isFree(note('朱胜国','2026-09-29'),data,holiday),false);
 assert.equal(data.courseFreeRotation.teacher,'朱胜国');
});

test('server chooses on startup without requests, persists once, holds weekend, switches next trading day',()=>{
 let time=now,saved=0,callback,cleared=0;
 const data={notes:[note('朱胜国'),note('杨光松')],liveTableAnchors:['朱胜国','杨光松','无课老师']};
 const service=policy.createRotationService({get:()=>data,save(){saved++;}},()=>time,{setInterval(fn){callback=fn;return {unref(){}};},clearInterval(){cleared++;}});
 service.start();service.start();assert.equal(saved,1);
 const teacher=data.courseFreeRotation.teacher;assert.ok(teacher);
 time+=day;callback();assert.equal(saved,1);assert.equal(data.courseFreeRotation.teacher,teacher);
 time+=day*2;data.notes.push(note('张庆国','2026-11-16'));callback();assert.equal(saved,2);assert.notEqual(data.courseFreeRotation.teacher,teacher);
 service.stop();assert.equal(cleared,1);
});
test('course expiry and free rotation survive persistent appState snapshot',()=>{
 const data={users:[{id:'u',courseExpire:now+day}],notes:[],courseFreeRotation:{date:'2026-11-14',teacher:'朱胜国'},courseFreeRotationHistory:{'2026-11-13':'杨光松'}};
 const stored=require('../src/db')._testing.appStateSnapshot(data);
 assert.equal(stored.users[0].courseExpire,now+day);assert.equal(stored.courseFreeRotation.teacher,'朱胜国');
 assert.equal(stored.courseFreeRotationHistory['2026-11-13'],'杨光松');
});


test('specified JS replay is permanently free without changing other courses',()=>{
 const replay={...note('测试老师','2026-11-04'),id:'live_ef1caa16-16ac-46ab-b37a-6e6d07b6a45c',title:'【课程回放】js模板使用 2026-11-04 18:45',free:false};
 const data={notes:[replay],courseFreeRotationHistory:{}};
 assert.equal(policy.isFree(replay,data,now),true);
 assert.equal(pubNote(replay,data).free,true);
 assert.equal(policy.isFree({...replay,id:'another-course'},data,now),false);
});
