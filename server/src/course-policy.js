const { randomInt } = require('node:crypto');
const { latestTradingDate } = require('./trading-date');
// Explicitly free replay: js模板使用, 2026-11-04 18:45.
const FREE_REPLAY_IDS = new Set(['live_ef1caa16-16ac-46ab-b37a-6e6d07b6a45c']);
function dateKey(now=Date.now()){return new Date(now+28800000).toISOString().slice(0,10);}
function courseAccess(user,now=Date.now()){return !!user && (Number(user.serviceExpire)>now || user.courseAccessPermanent===true || Number(user.courseExpire)>now);}
// 同步笔记的 liveDate/time 是课程发布日期，不使用上传回填或同步更新时间。
function courseDate(note){
  const scheduled=String(note.liveDate||note.liveStartTime||'').match(/^(\d{4}-\d{2}-\d{2})(?:$|[ T])/);
  if(scheduled)return scheduled[1];
  const time=Number(note.time);
  return Number.isFinite(time)&&time>0&&time<=8640000000000000-28800000?dateKey(time):'';
}
function candidates(data, date){
  const live=require('./live-course');
  const noteNames=(data.notes||[])
    .filter(n=>live.isLiveCourse(n)&&n.visible!==false&&courseDate(n)===date)
    .flatMap(n=>Array.isArray(n.liveAnchors)?n.liveAnchors:[])
    .map(n=>String(n).trim()).filter(Boolean);
  // The synced room list is authoritative for the current timetable. Keep its
  // teachers selectable even when the matching note is hidden by review mode.
  const roomNames=Object.values(data.liveTableRooms||{})
    .filter(room=>String(room?.startTime||'').slice(0,10)===date)
    .flatMap(room=>Array.isArray(room?.anchors)?room.anchors:[])
    .map(n=>String(n).trim()).filter(Boolean);
  return [...new Set([...noteNames,...roomNames])].sort();
}
function ensureRotation(data,now=Date.now(),choose=randomInt){
  const date=latestTradingDate(now), previous=data.courseFreeRotation;
  data.courseFreeRotationHistory=data.courseFreeRotationHistory&&typeof data.courseFreeRotationHistory==='object'
    ? data.courseFreeRotationHistory : {};
  const history=data.courseFreeRotationHistory;
  if(previous?.date&&previous.teacher&&!history[previous.date]){
    history[previous.date]=previous.teacher;
  }
  const names=candidates(data,date);
  if(!names.length)return false;
  if(previous?.date===date&&previous.teacher&&names.includes(previous.teacher)){
    if(history[date]!==previous.teacher){history[date]=previous.teacher;return true;}
    return false;
  }
  if(history[date]&&names.includes(history[date])){
    data.courseFreeRotation={...previous,date,teacher:history[date]};
    return false;
  }
  // Keep the published choice even if the source list temporarily changes.
  const previousTeacher=Object.entries(history)
    .filter(([key])=>key<date)
    .sort(([a],[b])=>b.localeCompare(a))[0]?.[1] || '';
  const alternatives=names.filter(name=>name!==previousTeacher);
  const pool=alternatives.length?alternatives:names;
  const teacher=pool[choose(pool.length)];
  data.courseFreeRotation={date,teacher};
  history[date]=teacher;
  return true;
}
function freeTeacher(data,now=Date.now()){
  ensureRotation(data,now);
  const date=latestTradingDate(now);
  return data.courseFreeRotationHistory?.[date]
    || (data.courseFreeRotation?.date===date?data.courseFreeRotation.teacher:'');
}
function teacherForDate(data,date){
  return data.courseFreeRotationHistory?.[date]
    || (data.courseFreeRotation?.date===date?data.courseFreeRotation.teacher:'');
}
function freeTeacherOptions(data,now=Date.now()){
  return candidates(data,latestTradingDate(now));
}
function freeTeacherForUser(data,_userId,now=Date.now()){
  return freeTeacher(data,now);
}
function setFreeTeacherForUser(){
  throw new Error('今日免费老师只能在后台更换');
}
function allLiveCoursesFreeUntil(data,now=Date.now()){
  const settings=data?.settings||{};
  const until=Number(settings.liveCoursesAllFreeUntil)||0;
  return settings.liveCoursesAllFreeEnabled===true&&until>now?until:0;
}
function setFreeTeacher(data,teacher,now=Date.now()){
  const date=latestTradingDate(now), names=freeTeacherOptions(data,now), value=String(teacher||'').trim();
  if(!names.includes(value))throw new Error('所选老师今天没有可选择的直播课程');
  ensureRotation(data,now);
  data.courseFreeRotation={date,teacher:value,manual:true,updatedAt:now};
  data.courseFreeRotationHistory=data.courseFreeRotationHistory&&typeof data.courseFreeRotationHistory==='object'
    ? data.courseFreeRotationHistory : {};
  data.courseFreeRotationHistory[date]=value;
  return {date,teacher:value};
}
function isFree(note,data,now=Date.now()){
  if(!require('./live-course').isLiveCourse(note))return note.free===true;
  if(FREE_REPLAY_IDS.has(note.id))return true;
  if(allLiveCoursesFreeUntil(data,now))return true;
  const date=courseDate(note);
  if(!date)return false;
  if(date===latestTradingDate(now))ensureRotation(data,now);
  const teacher=teacherForDate(data,date);
  return !!teacher && (note.liveAnchors||[]).includes(teacher);
}
function teacherSurname(name){
  const text=String(name||'').trim();
  if(!text)return '';
  return ['欧阳','司马','上官','诸葛','司徒','夏侯','皇甫','尉迟'].find(v=>text.startsWith(v)) || text.slice(0,1);
}
function teacherLabel(name){
  const text=String(name||'').trim();
  if(!text)return '';
  const surname=teacherSurname(text);
  return surname?surname+'老师':'';
}
function createRotationService(storage,clock=Date.now,timers={setInterval,clearInterval}){
  let timer;
  function tick(){
    const data=storage.get();
    if(ensureRotation(data,clock())){
      storage.save();
      console.info('[course-free-rotation] 已选定',data.courseFreeRotation.date,data.courseFreeRotation.teacher);
      return true;
    }
    return false;
  }
  function run(){try{tick();}catch(error){console.error('[course-free-rotation] 自动选择失败',error.message);}}
  function start(){if(timer)return;run();timer=timers.setInterval(run,60000);timer?.unref?.();}
  function stop(){if(timer)timers.clearInterval(timer);timer=null;}
  return {tick,start,stop};
}
let rotationService;
function start(){rotationService ||= createRotationService(require('./db'));rotationService.start();}
function stop(){rotationService?.stop();}
module.exports={courseAccess,isFree,freeTeacher,freeTeacherForUser,freeTeacherOptions,allLiveCoursesFreeUntil,setFreeTeacher,setFreeTeacherForUser,teacherForDate,teacherLabel,dateKey,ensureRotation,courseDate,createRotationService,start,stop};
