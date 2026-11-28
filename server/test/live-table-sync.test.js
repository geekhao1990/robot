const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { isNewInterfaceCourse, parseItems, parseAnchors, applyItems, cleanupImportedLegacyHistory, admitExistingReplays, fetchLiveTableWindow, playback, dueSlot } = require('../src/live-table-sync');
const {available,courseTitle,courseContent,courseState}=require('../src/live-course');
const { pubNote } = require('../src/util');
const item = { room_id:256949, title:'课程标题', play:'/livetable/play?room=256949',start_time:'2026-11-02 08:50',status:3,has_replay:1,is_future:0 };
const data = () => ({ users:[{id:'u',name:'THS复盘课',official:true}],notes:[] });
test('replay sync spans midnight from 15:00 through 13:00', () => {
  const { inReplayWindow } = require('../src/replay-schedule');
  for (const [time, allowed] of [['09:31',true],['11:00',true],['11:01',true],['12:30',true],['13:00',true],['13:01',false],['14:59',false],['15:00',true],['23:59',true],['00:00',true]]) {
    const now = Date.parse(`2026-11-08T${time}:00+08:00`);
    assert.equal(inReplayWindow(now), allowed, time);
    assert.equal(dueSlot(now, true) !== null, allowed, time);
  }
});
test('automatic replay also enables ongoing course synchronization', () => {
  const { syncEnabled } = require('../src/live-table-sync');
  assert.equal(syncEnabled({}, false), false);
  assert.equal(syncEnabled({}, true), true);
  assert.equal(syncEnabled({liveReplayConfig:{enabled:true}}, false), true);
  assert.equal(syncEnabled({liveReplayConfig:{enabled:false}}, false), false);
  assert.equal(syncEnabled({settings:{goldLiveSourceSessionEnabled:false},liveReplayConfig:{enabled:true}}, true), false);
});
test('every day Beijing overnight window has 45 half-hour slots', () => {
  const time=s=>Date.parse('2026-11-07T'+s+'+08:00'); // Saturday also runs.
  assert.equal(dueSlot(time('13:01:00')),null);
  assert.equal(dueSlot(time('14:59:59')),null);
  const slots=new Set();
  for(let m=0;m<1440;m+=30){const h=String(Math.floor(m/60)).padStart(2,'0'),min=String(m%60).padStart(2,'0');const slot=dueSlot(time(h+':'+min+':00'));if(slot)slots.add(slot);}
  assert.equal(slots.size,45);
  assert.equal(dueSlot(time('13:00:00')),'2026-11-07 13:00');
  assert.equal(dueSlot(time('08:44:00')),'2026-11-07 08:30');
  assert.equal(dueSlot(time('21:00:00')),'2026-11-07 21:00');
});
test('live source supports wrapped/array response and rejects wrong destinations', () => {
  assert.deepEqual(parseItems([item]),parseItems({items:[item]}));
  for(const play of ['http://evil.test/play','/livetable/play?room=9']) assert.throws(()=>parseItems([{...item,play}]));
  assert.throws(()=>parseItems([item,item]));
});
test('new rid replay and poster routes are accepted without changing the numeric room key', () => {
  const [row] = parseItems([{
    room_id: 259706,
    title: '【决策早知道】盘前要闻-2026-11-24 09:00',
    play: '/livetable/play?rid=29a4eb4dc037182f',
    poster: '/livetable/poster?rid=29a4eb4dc037182f',
    start_time: '2026-11-24 09:00',
    status: 3,
    has_replay: 1,
    is_future: 0,
  }]);
  assert.equal(row.room, '259706');
  assert.equal(row.roomId, '259706');
  assert.equal(row.rid, '29a4eb4dc037182f');
  assert.equal(row.play, '/livetable/play?rid=29a4eb4dc037182f');
  assert.equal(row.replayEligible, true);
});
test('teacher replay API supplies history now that date and page filters are ignored', async () => {
  const current = {
    ...item,
    room_id: 259706,
    title: '【决策早知道】盘前要闻-2026-11-24 09:00',
    play: '/livetable/play?rid=29a4eb4dc037182f',
    poster: '/livetable/poster?rid=29a4eb4dc037182f',
    start_time: '2026-11-24 09:00',
    anchors: ['张庆国'],
  };
  const calls = [];
  const result = await fetchLiveTableWindow(
    async (endpoint) => {
      calls.push(endpoint);
      if (endpoint.startsWith('/livetable/api/replays')) {
        return {
          items: [{
            rid: 'c4f310c661727a4a',
            anchor: '张庆国',
            start: '2026-11-23 16:30',
            end: '2026-11-23 17:21',
            title: '【国策金声-大师vip】大师持仓透视-2026-11-23 16:30',
          }],
          total: 1,
        };
      }
      return { items: [current] };
    },
    { baseUrl: 'http://course.test', username: 'u', password: 'p' },
    { room: '259000', startTime: '2026-11-23 16:30' },
  );
  assert.equal(result.history.overlap, true);
  assert.ok(calls.some(endpoint => endpoint.startsWith('/livetable/api/replays?q=%E5%BC%A0%E5%BA%86%E5%9B%BD')));
  assert.ok(result.items.some(row => row.rid === 'c4f310c661727a4a' && row.room === 'c4f310c661727a4a'));
});
test('new interface never imports or overwrites courses before 2026-11-24', () => {
  assert.equal(isNewInterfaceCourse({ startTime: '2026-11-23 16:30' }), false);
  assert.equal(isNewInterfaceCourse({ startTime: '2026-11-24 09:00' }), true);
});
test('cleanup removes only history-only rid records before the cutoff', () => {
  const d = data();
  d.notes = [
    { id: 'new-old', type: 'live', title: '误导入的旧课程', liveDate: '2026-11-23' },
    { id: 'old-room', type: 'live', title: '旧规则课程', liveDate: '2026-11-23' },
  ];
  d.liveTableRooms = {
    c4f310c661727a4a: { room: 'c4f310c661727a4a', rid: 'c4f310c661727a4a', noteId: 'new-old', startTime: '2026-11-23 16:30' },
    219: { room: '219', noteId: 'old-room', startTime: '2026-11-23 16:30' },
  };
  d.liveReplayJobs = { c4f310c661727a4a: { room: 'c4f310c661727a4a' }, 219: { room: '219' } };
  assert.equal(cleanupImportedLegacyHistory(d), 1);
  assert.deepEqual(d.notes.map(note => note.id), ['old-room']);
  assert.ok(d.liveTableRooms['219']);
  assert.equal(d.liveTableRooms.c4f310c661727a4a, undefined);
  assert.ok(d.liveReplayJobs['219']);
  assert.equal(d.liveReplayJobs.c4f310c661727a4a, undefined);
});
test('an already synced rid replay enters the queue without another course sync', () => {
  const now = Date.parse('2026-11-24T15:00:00+08:00');
  const d = data();
  d.notes = [{
    id: 'n-rid',
    type: 'live',
    title: '【决策早知道】盘前要闻-2026-11-24 09:00',
    liveDate: '2026-11-24',
    liveStartTime: '2026-11-24 09:00',
  }];
  d.liveReplayConfig = { enabled: true };
  d.settings = {};
  d.liveTableRooms = {
    259706: {
      room: '259706',
      roomId: '259706',
      rid: '29a4eb4dc037182f',
      noteId: 'n-rid',
      startTime: '2026-11-24 09:00',
      status: 3,
      hasReplay: true,
      future: false,
      play: '/livetable/play?rid=29a4eb4dc037182f',
    },
  };
  d.liveReplayJobs = {};
  assert.equal(admitExistingReplays(d, now), true);
  assert.equal(d.liveReplayJobs['259706'].noteId, 'n-rid');
  assert.equal(d.liveReplayJobs['259706'].state, 'queued');
});
test('incremental course window backfills the previous day when the latest page no longer overlaps', async () => {
  const row = (room, startTime) => ({
    ...item,
    room_id: room,
    play: `/livetable/play?room=${room}`,
    title: `${startTime}课程`,
    start_time: startTime,
  });
  const current = row(220, '2026-11-20 09:00');
  const historical = row(219, '2026-11-19 18:50');
  const calls = [];
  const fetcher = async (endpoint) => {
    calls.push(endpoint);
    return { items: endpoint.includes('date=2026-11-19') ? [historical] : [current] };
  };
  const result = await fetchLiveTableWindow(
    fetcher,
    { baseUrl: 'http://course.test', username: 'u', password: 'p' },
    { room: '219', startTime: '2026-11-19 18:50' },
  );
  assert.deepEqual(result.items.map((value) => value.room), ['220', '219']);
  assert.equal(result.history.overlap, true);
  assert.equal(result.boundary.room, '220');
  assert.equal(calls.length, 2);
});
test('incremental course window avoids history requests when the latest page already overlaps', async () => {
  const historical = { ...item, room_id: 219, play: '/livetable/play?room=219', start_time: '2026-11-19 18:50' };
  const current = { ...item, room_id: 220, play: '/livetable/play?room=220', start_time: '2026-11-20 09:00' };
  let calls = 0;
  const result = await fetchLiveTableWindow(
    async () => { calls++; return { items: [current, historical] }; },
    { baseUrl: 'http://course.test', username: 'u', password: 'p' },
    { room: '219', startTime: '2026-11-19 18:50' },
  );
  assert.equal(calls, 1);
  assert.equal(result.history.overlap, true);
});
test('incremental course window falls back to pagination when date filters are unavailable', async () => {
  const historical = { ...item, room_id: 219, play: '/livetable/play?room=219', start_time: '2026-11-19 18:50' };
  const current = { ...item, room_id: 220, play: '/livetable/play?room=220', start_time: '2026-11-20 09:00' };
  const calls = [];
  const result = await fetchLiveTableWindow(
    async (endpoint) => {
      calls.push(endpoint);
      if (endpoint.includes('page=2')) return { items: [historical] };
      return { items: [current] };
    },
    { baseUrl: 'http://course.test', username: 'u', password: 'p' },
    { room: '219', startTime: '2026-11-19 18:50' },
  );
  assert.deepEqual(result.items.map((value) => value.room), ['220', '219']);
  assert.equal(result.history.overlap, true);
  assert.ok(calls.some((endpoint) => endpoint.includes('page=2')));
});
test('idempotent sync preserves admin free/visibility and respects deletion', () => {
  const d=data();const rows=parseItems([item]);
  assert.equal(applyItems(d,rows).created,1);const note=d.notes[0];
  assert.equal(note.content,'');assert.equal(note.free,true);
  note.free=false;note.visible=false;applyItems(d,rows);
  assert.equal(d.notes.length,1);assert.equal(note.free,false);assert.equal(note.visible,false);
  assert.equal(playback(d,note),item.play);
  const safe=pubNote(note);assert.equal(safe.hasResource,false);
  assert(!JSON.stringify(safe).includes('256949'));assert(!JSON.stringify(safe).includes('myhexin'));
  d.notes=[];assert.equal(applyItems(d,rows).created,0);
});
test('all courses dated today are visible before replay processing starts', () => {
  const d=data(), date=new Date(Date.now()+28800000).toISOString().slice(0,10), at=Date.now();
  applyItems(d,parseItems([{...item,start_time:date+' 10:10',status:0,has_replay:0,is_future:1}]),at);
  assert.equal(d.notes[0].visible,true);
  assert.equal(d.notes[0].liveDate,date);
});
test('empty title uses start date and anchors; later title replaces same note', () => {
  const d=data();
  const rows=parseItems([{...item,title:'',anchors:['张庆国']}]);
  assert.equal(rows[0].title,'11月2日张庆国课程 08:50');
  applyItems(d,rows);const id=d.notes[0].id;
  assert.equal(parseItems([{...item,title:'',anchors:['杨光松','张群']}])[0].title,'11月2日杨光松、张群课程 08:50');
  applyItems(d,parseItems([item]));
  assert.equal(d.notes.length,1);assert.equal(d.notes[0].id,id);assert.equal(d.notes[0].title,courseTitle(item.title,item.start_time));
});
test('live free courses enter ad branch, paid courses enter membership plus ad branch', () => {
  let page;vm.runInNewContext(fs.readFileSync(require.resolve('../../miniprogram/pages/detail/detail.js'),'utf8'),{
    require:p=>p.endsWith('/store')?{isLogin:()=>true}:p.endsWith('/util')?{}:{}, Page:p=>page=p
  });
  for(const free of [false,true]) {
    let branch;page.onGetResource.call({data:{note:{type:'live',isLiveCourse:true,hasResource:true,livePlaybackAvailable:true,free}},handleGetResource:()=>branch='ad',handlePaidCourseResource:()=>branch='paid-ad'});
    assert.equal(branch,free?'ad':'paid-ad');
  }
});
test('Quark uses the illustrated guide and copies the complete resource text', async () => {
  let page, copied, modal;
  const url = 'https://pan.quark.cn/s/example 提取码：1234';
  const source = fs.readFileSync(require.resolve('../../miniprogram/pages/detail/detail.js'),'utf8');
  vm.runInNewContext(source, {
    require:p=>p.endsWith('/api')?{getResource:async()=>({resources:[{provider:'quark',name:'夸克网盘',url}]})}:{},
    Page:p=>page=p,
    wx:{setClipboardData:options=>{copied=options.data;options.success();},showModal:options=>{modal=options;}}
  });
  page.data.note={id:'live-note',title:'测试直播课'};
  page.setData=patch=>Object.assign(page.data,patch);
  await page.showResource();
  assert.equal(copied,undefined);
  assert.equal(modal,undefined);
  assert.equal(page.data.resourceModalVisible,true);
  assert.equal(page.data.selectedResource.url,url);
  page.copySelectedResource();
  assert.match(copied,/^我用夸克网盘给你分享了测试直播课/);
  assert.match(copied,new RegExp(url));
  assert.equal(page.data.resourceCopied,true);
  const markup=fs.readFileSync(require.resolve('../../miniprogram/pages/detail/detail.wxml'),'utf8');
  assert.match(markup,/course-status-row/);
  assert.doesNotMatch(markup,/>观看直播<|>播放回放</);
});

test('daily free teacher playback requires login but no paid course membership', async () => {
  const d=data(); applyItems(d,parseItems([item])); let handler;
  d.notes[0].liveAnchors=['朱胜国'];
  d.notes[0].visible=true;
  const freeDate=require('../src/trading-date').latestTradingDate();
  d.notes[0].liveDate=freeDate;
  d.notes[0].liveStartTime=freeDate+' 10:00';
  d.courseFreeRotation={date:freeDate,teacher:'朱胜国'};
  d.courseFreeRotationHistory={[freeDate]:'朱胜国'};
  const realRequire=require('node:module').createRequire(require.resolve('../src/routes/public'));
  let mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/routes/public'),'utf8'),{
    module:mod,require:p=>p==='../db'?{get:()=>d,save:()=>{}}:p==='../auth'?{userIdFor:token=>token?'u':null}:realRequire(p)
  });
  mod.exports({get:(path,fn)=>{if(path==='/api/notes/:id/resource')handler=fn;}},class extends Error{constructor(status,msg){super(msg);this.status=status;}});
  const ctx={headers:{},params:{id:d.notes[0].id}};
  assert.throws(()=>handler(ctx),e=>e.status===401);
  ctx.headers.authorization='test';
  assert.throws(()=>handler(ctx),e=>e.status===404);
  d.notes[0].quarkUrl='https://pan.quark.cn/s/example';
  assert.equal(handler(ctx).resources[0].provider,'quark');
  assert.equal(handler(ctx).url,d.notes[0].quarkUrl);
});
test('synced poster, author, chronological order and first-upgrade defaults repair old notes',()=>{
  const d=data(), rows=parseItems([item]);rows[0].cover='https://example.test/uploads/test.png';rows[0].coverRatio=.75;
  applyItems(d,rows);const n=d.notes[0];
  assert.equal(n.author.name,'THS复盘课');assert.equal(n.cover,rows[0].cover);assert.equal(n.images[0],n.cover);
  assert.equal(n.time,Date.parse('2026-11-02T08:50:00+08:00'));assert.equal(n.type,'live');
  n.liveDefaultsV2=false;n.free=false;n.quarkUrl='https://pan.quark.cn/s/example';applyItems(d,rows);
  assert.equal(n.free,true);assert.equal(n.quarkUrl,'https://pan.quark.cn/s/example');
  assert.equal(available({...n,visible:false,liveDate:'2026-11-03'},Date.parse('2026-11-02T23:59:59+08:00')),false);
  assert.equal(available({...n,liveDate:'2026-11-03'},Date.parse('2026-11-03T00:00:00+08:00')),true);
  assert.deepEqual(parseAnchors('<span data-anchor="张庆国"></span><span data-anchor="杨光松"></span>'),['张庆国','杨光松']);
});
test('live feed hides unpublished future courses and shows published previews outside the today filter',()=>{
  const d=data(), date=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const future=new Date(Date.now()+28800000+86400000).toISOString().slice(0,10);
  applyItems(d,parseItems([
    {...item,start_time:date+' 09:00',anchors:['张庆国']},
    {...item,room_id:2,play:'/livetable/play?room=2',start_time:date+' 19:00',anchors:['杨光松']},
    {...item,room_id:3,play:'/livetable/play?room=3',start_time:future+' 09:00',anchors:['张庆国']}
  ]));
  const priorDate=require('../src/trading-date').latestTradingDate(Date.now()-86400000);
  applyItems(d,parseItems([{...item,room_id:4,play:'/livetable/play?room=4',start_time:priorDate+' 10:00',anchors:['张庆国']}]));
  d.notes.find(n=>n.liveDate===priorDate).visible=true;
  d.courseFreeRotationHistory={[priorDate]:'张庆国',[date]:'杨光松'};
  const realRequire=require('node:module').createRequire(require.resolve('../src/routes/public'));
  const mod={exports:{}},routes=new Map();d.settings={};d.liveTableAnchors=['张庆国','杨光松','胡中浩'];
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/routes/public'),'utf8'),{module:mod,require:p=>p==='../db'?{get:()=>d,save:()=>{}}:p==='../auth'?{userIdFor:()=>null}:realRequire(p)});
  mod.exports({get:(p,fn)=>routes.set(p,fn)},Error);
  const call=filter=>routes.get('/api/feed')({query:{tab:'live',filter},headers:{}});
  assert.equal(call('all').total,3);assert.equal(call('today').total,2);assert.equal(call('张庆国').total,2);
  assert.equal(call('all').list[0].liveStartTime,date+' 19:00');
  assert.equal(call('all').filters.find(f=>f.key==='胡中浩').count,0);
  assert.equal(call('all').filters.find(f=>f.key==='胡中浩').label,'胡老师');
  const free=call('free');
  assert.equal(free.total,2);
  assert.equal(free.filters.find(f=>f.key==='free').label,'免费课程');
  const preview = d.notes.find(n => n.liveDate === future);
  const detail = () => routes.get('/api/notes/:id')({params:{id:preview.id},headers:{}});
  assert.equal(preview.visible, false);
  assert.throws(detail);
  preview.visible = true;
  assert.equal(call('all').total, 4);
  assert.equal(call('today').total, 2);
  assert.equal(call('张庆国').total, 3);
  assert.equal(detail().id, preview.id);
  assert.equal(detail().livePlaybackAvailable, false);
  preview.visible = false;
  assert.equal(call('all').total, 3);
  assert.throws(detail);
});

test('list cards and detail both render course status directly below the title', () => {
  for (const name of ['../../miniprogram/components/note-card/note-card', '../../miniprogram/pages/detail/detail']) {
    const markup = fs.readFileSync(require.resolve(name + '.wxml'), 'utf8');
    const styles = fs.readFileSync(require.resolve(name + '.wxss'), 'utf8');
    assert.match(markup, /class="title(?:\s[^"]*)?"[^>]*>[^<]+<\/view>\s*<view wx:if="\{\{(?:note\.)?liveTags\.length\}\}" class="course-status-row"/);
    assert.match(markup, /wx:for="\{\{(?:note\.)?liveTags\}\}"/);
    assert.match(styles, /@import "\.\.\/\.\.\/styles\/course-status.wxss"/);
  }
});
test('removed cross-promotion lines stay absent from gold and course pages',()=>{
  assert.doesNotMatch(fs.readFileSync(require.resolve('../../miniprogram/pages/gold-finger/gold-finger.wxml'),'utf8'),/每天都有免费直播课|free-course-promo/);
  const detail=fs.readFileSync(require.resolve('../../miniprogram/pages/detail/detail.wxml'),'utf8');
  assert.doesNotMatch(detail,/想查看课程中提到的|买卖股票前，先看看|每天都有免费直播课/);
});

test('upstream status gates replay processing independently of the three display tags', () => {
  const d=data();
  const currentDate=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const beforeStart = Date.parse(currentDate+'T00:00:00+08:00');
  for (const [status,has_replay,is_future,label,eligible] of [[0,0,1,'预告',false],[1,1,0,'录制中',false],[3,0,0,'录制中',false],[3,1,0,'录制中',true]]) {
    applyItems(d,parseItems([{...item,start_time:currentDate+' 23:59',status,has_replay,is_future}]));
    assert.equal(d.liveTableRooms[item.room_id].replayEligible,eligible);
    assert.equal(Boolean(playback(d,d.notes[0])),eligible);
    assert.deepEqual(courseState(d.notes[0], beforeStart).liveTags.map(tag=>tag.label), [label]);
    assert.equal(pubNote(d.notes[0]).hasResource,false);
  }
  d.notes[0].quarkUrl='https://pan.quark.cn/s/example';
  applyItems(d,parseItems([item]));
  const note=pubNote(d.notes[0]);
  assert.equal(note.liveTags[0].label,'可回放');
  assert.equal(note.hasResource,true);
  assert(!JSON.stringify(note).includes('pan.quark.cn'));
  assert.equal(courseTitle('课程 2026-11-04 15:08','2026-11-04 15:10'),'课程 2026-11-04 15:08');
  assert.equal(courseTitle('课程 11月4日 15：08','2026-11-04 15:10'),'课程 11月4日 15：08');
  assert.equal(courseContent('点击下方按钮观看直播\n（直播链接失效后，点击播放回放获取）'),'');
});

test('course display uses start time and Quark backfill, including legacy notes without source status', () => {
  const start = Date.parse('2026-11-05T09:00:00+08:00');
  const base = { type: 'live', liveStartTime: '2026-11-05 09:00' };
  const check = (note, now, label, ready = false) => {
    const state = courseState(note, now);
    assert.deepEqual(state.liveTags.map(tag => tag.label), [label]);
    assert.equal(state.livePlaybackAvailable, ready);
  };
  check(base, start - 1, '预告');
  check(base, start, '录制中');
  check(base, start + 86400000, '录制中');
  check({ ...base, liveSourceStatus: 0, liveSourceFuture: true }, start, '录制中');
  check({ ...base, liveSourceStatus: 3, liveSourceHasReplay: true }, start, '录制中');
  check({ ...base, baiduUrl: 'https://pan.baidu.com/s/example' }, start, '录制中');
  check({ ...base, courseUrl: 'https://live.myhexin.com/player/?a=live&i=123' }, start, '录制中');
  check({ ...base, quarkUrl: '  ' }, start, '录制中');
  check({ ...base, quarkUrl: 'https://pan.quark.cn/s/example' }, start, '可回放', true);
  check({ ...base, courseUrl: 'https://pan.quark.cn/s/legacy' }, start, '可回放', true);
  check({ type: 'live', title: '盘前要闻-2026-11-05 9：00' }, start, '录制中');
  check({ type: 'live', title: '课程', time: start - 86400000 }, start, '预告');
  assert.deepEqual(courseState({ type: 'note' }, start), {});
});

test('过审模式跳过新增和更新，恢复同步后才生成当天的课程笔记', () => {
  const d=data(), rows=parseItems([item]);
  const now=Date.parse('2026-11-02T08:45:00+08:00');
  d.settings={reviewModeEnabled:true};
  assert.equal(require('../src/live-table-sync').syncEnabled(d,true),false);
  assert.equal(applyItems(d,rows,now).paused,true);
  assert.equal(d.notes.length,0);
  d.settings.reviewModeEnabled=false;
  assert.equal(applyItems(d,rows,now).created,1);
  d.settings.reviewModeEnabled=true;
  const title=d.notes[0].title;
  assert.equal(applyItems(d,[{...rows[0],title:'过审期间更新'}],now).updated,0);
  assert.equal(d.notes[0].title,title);
});

test('开课满一小时共用一次轻查；上传期间仍能入队，遵守过审和金手指同步',async () => {
  const start=Date.parse('2026-11-12T18:58:00+08:00');
  let clock=start+59*60000, requests=0, goldBusy=false, pauseDuringFetch=false;
  const d=data();
  d.liveReplayConfig={enabled:true};
  d.settings={};
  const FakeDate=class extends Date {static now(){return clock;}};
  const rows=['804711','804712'].map(id=>({...item,room_id:id,play:'/livetable/play?room='+id,start_time:'2026-11-12 18:58'}));
  applyItems(d,parseItems(rows.map(r=>({...r,status:1,has_replay:0}))),start);
  d.liveReplayJobs={'other':{room:'other',state:'uploading'}};
  const gold={liveTableConfig:()=>({}),getStatus:()=>({running:goldBusy}),fetchAuthenticatedJson:async endpoint=>{
    requests++;assert.equal(endpoint,'/livetable/data');
    if(pauseDuringFetch)d.settings.reviewModeEnabled=true;
    return rows;
  }};
  const mod={exports:{}},realRequire=require('node:module').createRequire(require.resolve('../src/live-table-sync'));
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/live-table-sync'),'utf8'),{
    module:mod,require:key=>key==='./db'?{get:()=>d,save:async()=>{}}:key==='./gold-finger-sync'?gold:realRequire(key),
    process,console,Date:FakeDate,
  });
  async function check(){d.liveTableSyncState={lastSlotKey:dueSlot(clock),status:'success'};await mod.exports.tick(clock);}
  await check();assert.equal(requests,0);
  clock+=60000;goldBusy=true;await check();assert.equal(requests,0);
  goldBusy=false;pauseDuringFetch=true;await check();
  assert.equal(d.liveReplayJobs['804711'],undefined);
  clock+=180000;await check();assert.equal(requests,1);
  pauseDuringFetch=false;d.settings.reviewModeEnabled=false;await check();
  assert.equal(requests,2);
  for(const row of rows) {
    assert.equal(d.liveReplayJobs[row.room_id].queuedAt,clock);
    assert.equal(d.liveTableRooms[row.room_id].sourceDiscoveredAt,clock);
  }
  assert.equal(d.liveReplayJobs.other.state,'uploading');
  clock+=180000;await check();assert.equal(requests,2);
  applyItems(d,parseItems(rows),clock);
  assert.equal(d.liveTableRooms['804711'].sourceDiscoveredAt,clock-180000);
});
