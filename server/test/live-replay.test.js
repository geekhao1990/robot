const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const sourceSessionFile = path.join(os.tmpdir(), `live-replay-sessions-${process.pid}.json`);
process.env.GOLD_FINGER_SESSION_FILE = sourceSessionFile;
test.after(() => fs.rmSync(sourceSessionFile, { force: true }));
const { createWorker, summary, eligible, recordManualBackfill } = require('../src/live-replay');
const {
  checkedUrl, mediaUrl, mediaUrls, playerEndpoints, generatedPlayerEndpoints,
  discoverMediaUrls, resolvePlaylist, playlist, session, replayPage, publicMediaOrigin,
  REPLAY_MEDIA_ORIGIN_BLOCKED,
} = require('../src/replay-media');
const { ReplayError } = require('../src/replay-process');
const quark = require('../src/replay-quark');

function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-test-'));
  const previous = process.env.LIVE_REPLAY_WORK_DIR; process.env.LIVE_REPLAY_WORK_DIR = dir;
  t.after(() => { if (previous === undefined) delete process.env.LIVE_REPLAY_WORK_DIR; else process.env.LIVE_REPLAY_WORK_DIR = previous; fs.rmSync(dir, { recursive: true, force: true }); });
  const data = { notes: [{ id: 'n1', type: 'live', title: '测试课', liveStartTime: '2026-11-05 09:00' }],
    liveTableRooms: { 123: { room: '123', noteId: 'n1', status: 3, hasReplay: true, future: false, play: '/livetable/play?room=123' } }, liveReplayConfig: { enabled: true } };
  const calls = { download: 0, merge: 0, upload: 0, share: 0, saves: 0 };
  const store = { get: () => data, save: async () => { calls.saves++; } };
  const adapters = {
    environment: async () => ({ ok: true, checks: [] }),
    media: { download: async (_room, _dir, _signal, progress) => { calls.download++; await progress({ percent: 100, current: 1, total: 1 }); return 20; },
      merge: async (_dir, file) => { calls.merge++; fs.writeFileSync(file, 'test-video'); } },
    quark: { upload: async (_file, _job, _signal, event, beforeStart) => { calls.upload++; await beforeStart(); event({ type: 'list', code: 0, data: { fileId: 'fid123', recordId: 'rec123' } }); return { fileId: 'fid123' }; },
      share: async () => { calls.share++; return 'https://pan.quark.cn/s/abc'; } },
    ...overrides,
  };
  return { dir, data, calls, adapters, worker: createWorker({ store, adapters, now: () => Date.parse('2026-11-08T20:00:00+08:00') }), store };
}

test('complete replay pipeline checkpoints file ID and backfills only after sharing', async t => {
  const s = setup(t);
  await s.worker.tick();
  assert.equal(s.data.notes[0].quarkUrl, 'https://pan.quark.cn/s/abc');
  assert.equal(s.data.liveReplayJobs['123'].state, 'complete');
  assert.equal(summary(s.data, s.data.notes[0]).label, '已回填');
  await s.worker.tick();
  assert.deepEqual([s.calls.download, s.calls.merge, s.calls.upload, s.calls.share], [1,1,1,1]);
  assert.equal(fs.existsSync(path.join(s.dir, '123', 'course-123.mp4')), false);
  assert.equal(s.data.liveReplayJobs['123'].mediaFileName, '测试课.mp4');
  assert.equal(fs.existsSync(path.join(s.dir, '123', s.data.liveReplayJobs['123'].mediaFileName)), false);
  assert.equal(fs.existsSync(path.join(s.dir, '123', 'checkpoint.json')), true);
});
test('已合并尚未上传的旧回放以当前标题上传', async t => {
  const s = setup(t);
  const title = '【扬帆起航-大师vip】7连冰之后的看法-2026-11-20 19:00';
  s.data.notes[0].title = title;
  s.data.liveReplayJobs = { 123: { room: '123', noteId: 'n1', merged: true, state: 'queued' } };
  fs.mkdirSync(path.join(s.dir, '123'));
  fs.writeFileSync(path.join(s.dir, '123', 'course-123.mp4'), 'already merged');
  const upload = s.adapters.quark.upload;
  let uploadedName;
  s.adapters.quark.upload = async (file, ...args) => {
    uploadedName = path.basename(file);
    assert.equal(fs.readFileSync(file, 'utf8'), 'already merged');
    return upload(file, ...args);
  };
  await s.worker.tick();
  assert.equal(uploadedName, '【扬帆起航-大师vip】7连冰之后的看法-2026-11-20 19：00.mp4');
  assert.equal(s.calls.merge, 0);
  assert.equal(s.data.liveReplayJobs['123'].state, 'complete');
});

test('source eligibility is independent of user-facing recording label', async t => {
  const s = setup(t); s.data.liveTableRooms[123].status = 1;
  await s.worker.tick(); assert.equal(s.calls.download, 0);
  assert.equal(summary(s.data, s.data.notes[0]).state, 'waiting');
  s.data.liveTableRooms[123].status = 3; s.data.liveTableRooms[123].hasReplay = false;
  assert.equal(eligible(s.data.liveTableRooms[123]), false);
  await assert.rejects(s.worker.retry('n1'), /已结束和可回放/);
});
test('all stale historical courses with a valid room automatically enter replay after the fallback window', async t => {
  const s = setup(t);
  Object.assign(s.data.liveTableRooms[123], { status: 1, hasReplay: false, future: false, startTime: '2026-11-07 10:10' });
  assert.equal(eligible(s.data.liveTableRooms[123], Date.parse('2026-11-07T22:09:59+08:00')), false);
  assert.equal(eligible(s.data.liveTableRooms[123], Date.parse('2026-11-07T22:10:00+08:00')), true);
  await s.worker.tick();
  assert.equal(s.calls.download, 1);
  assert.equal(s.calls.upload, 1);
  assert.equal(s.data.liveReplayJobs['123'].state, 'complete');
});
test('manual replay source enables an old note absent from the rolling course list', async t => {
  const s = setup(t);
  const old = process.env.LIVETABLE_SOURCE_URL;
  process.env.LIVETABLE_SOURCE_URL = 'http://source.example:5000';
  t.after(()=>{ if(old === undefined) delete process.env.LIVETABLE_SOURCE_URL; else process.env.LIVETABLE_SOURCE_URL=old; });
  s.data.liveTableRooms = {};
  s.data.liveReplayConfig.enabled = false;
  assert.equal(summary(s.data,s.data.notes[0]).canAddSource,true);
  await s.worker.supplementSource('n1','http://source.example:5000/livetable/play?room=257121');
  assert.equal(summary(s.data,s.data.notes[0]).canRetry,true);
  assert.equal(summary(s.data,s.data.notes[0]).manualSource,true);
  assert.equal(s.data.notes[0].quarkUrl,undefined);
  await s.worker.retry('n1');
  await s.worker.tick();
  assert.equal(s.calls.upload,1);
  assert.equal(s.data.liveReplayJobs['257121'].state,'complete');
  await assert.rejects(s.worker.supplementSource('n1','http://source.example:5000/livetable/play?room=257122'), /已回填/);
});
test('manual replay source accepts the new rid address', async t => {
  const s = setup(t);
  const old = process.env.LIVETABLE_SOURCE_URL;
  process.env.LIVETABLE_SOURCE_URL = 'http://source.example:5000';
  t.after(()=>{ if(old === undefined) delete process.env.LIVETABLE_SOURCE_URL; else process.env.LIVETABLE_SOURCE_URL=old; });
  s.data.liveTableRooms = {};
  s.data.liveReplayConfig.enabled = false;
  const rid = '29a4eb4dc037182f';
  await s.worker.supplementSource('n1', `http://source.example:5000/livetable/play?rid=${rid}`);
  assert.equal(summary(s.data,s.data.notes[0]).manualSource,true);
  await s.worker.retry('n1');
  await s.worker.tick();
  assert.equal(s.calls.upload,1);
  assert.equal(s.data.liveReplayJobs[rid].state,'complete');
});
test('manual replay rejects foreign origins, duplicate ownership and never rewrites source status', async t => {
  const s = setup(t);
  const old = process.env.LIVETABLE_SOURCE_URL;
  process.env.LIVETABLE_SOURCE_URL = 'http://source.example:5000';
  t.after(()=>{ if(old === undefined) delete process.env.LIVETABLE_SOURCE_URL; else process.env.LIVETABLE_SOURCE_URL=old; });
  s.data.liveTableRooms[123].status=1;
  for(const url of ['http://evil.example/livetable/play?room=1','http://source.example:5000/login?room=1','http://source.example:5000/livetable/play?room=1&room=2']) {
    await assert.rejects(s.worker.supplementSource('n1',url));
  }
  s.data.liveTableRooms[456]={room:'456',noteId:'another'};
  await assert.rejects(s.worker.supplementSource('n1','http://source.example:5000/livetable/play?room=456'),/其他笔记/);
  await s.worker.supplementSource('n1','http://source.example:5000/livetable/play?room=257121');
  assert.equal(s.data.liveTableRooms[123].status,1);
  await s.worker.tick();
  assert.equal(s.data.liveReplayJobs['257121'].state,'complete');
  assert.equal(s.data.liveReplayJobs['123'],undefined);
});
test('auto worker continues after 15 courses and discovers later synchronized courses', async t => {
  const s = setup(t);
  for (let i = 0; i < 15; i++) {
    const room = String(200 + i), noteId = 'later' + i;
    s.data.notes.push({id:noteId,type:'live',title:'课程',liveStartTime:'2026-11-05 09:00'});
    s.data.liveTableRooms[room] = {room,noteId,status:3,hasReplay:true,future:false,play:`/livetable/play?room=${room}`};
    await s.worker.tick();
  }
  await s.worker.tick();
  assert.equal(s.calls.upload, 16);
  s.data.notes.push({id:'new',type:'live',title:'新课',liveStartTime:'2026-11-08 09:00'});
  s.data.liveTableRooms['999'] = {room:'999',noteId:'new',status:3,hasReplay:true,future:false,play:'/livetable/play?room=999'};
  await s.worker.tick();
  assert.equal(s.calls.upload, 17);
  assert.equal(s.data.liveReplayJobs['999'].state, 'complete');
});
test('disabled queue does not start, manual single-course trial is supported', async t => {
  const s = setup(t); s.data.liveReplayConfig.enabled = false;
  await s.worker.tick(); assert.equal(s.calls.download, 0);
  const waiting = summary(s.data, s.data.notes[0]);
  assert.equal(waiting.label, '等待回放源');
  assert.match(waiting.phase, /自动处理尚未开启/);
  await s.worker.retry('n1'); await s.worker.tick(); assert.equal(s.calls.upload, 1);
});
test('pausing new auto admission does not strand an already queued course', async t => {
  const s = setup(t);
  s.data.liveReplayConfig.enabled = false;
  s.data.liveReplayJobs = { 123: { room: '123', noteId: 'n1', state: 'queued', attempts: 0 } };
  await s.worker.tick();
  assert.equal(s.calls.download, 1);
  assert.equal(s.data.liveReplayJobs['123'].state, 'complete');
});
test('stop pauses one course and resume continues that queued course', async t => {
  const s = setup(t);
  s.data.liveReplayJobs = { 123: { room: '123', noteId: 'n1', state: 'queued', attempts: 0 } };
  await s.worker.setTaskPaused('n1', true);
  assert.equal(s.data.liveReplayJobs['123'].paused, true);
  assert.equal(summary(s.data, s.data.notes[0]).label, '已暂停');
  await s.worker.tick();
  assert.equal(s.calls.download, 0);

  await s.worker.setTaskPaused('n1', false);
  await s.worker.tick();
  assert.equal(s.data.liveReplayJobs['123'].paused, false);
  assert.equal(s.calls.download, 1);
  assert.equal(s.data.liveReplayJobs['123'].state, 'complete');
});
test('replay presentation is limited to waiting, processing and backfilled states', t => {
  const s = setup(t);
  const note = s.data.notes[0];
  s.data.liveReplayJobs = {};
  s.data.liveReplayJobs[123] = { room: '123', noteId: note.id, state: 'queued', fileId: 'fid' };
  let item = summary(s.data, note);
  assert.equal(item.label, '处理中');
  assert.equal(item.phase, '已入队，等待生成分享链接');
  s.data.liveReplayJobs[123] = { room: '123', noteId: note.id, state: 'downloading', progress: 42 };
  item = summary(s.data, note);
  assert.equal(item.label, '处理中');
  assert.equal(item.unifiedState, 'processing');
  assert.equal(item.phase, '下载中 42%');
  s.data.liveReplayJobs[123] = { room: '123', noteId: note.id, state: 'merging' };
  assert.equal(summary(s.data, note).phase, '下载完成，正在合并视频');
  s.data.liveReplayJobs[123] = { room: '123', noteId: note.id, state: 'uploading', progress: 65 };
  assert.equal(summary(s.data, note).phase, '上传夸克中 65%');
  s.data.liveReplayJobs[123] = { room: '123', noteId: note.id, state: 'failed', error: '回放页未提供唯一 M3U8 地址' };
  item = summary(s.data, note);
  assert.equal(item.label, '处理失败');
  assert.equal(item.unifiedState, 'failed');
  assert.match(item.error, /未提供唯一 M3U8/);
});
test('daytime automatic work waits, manual retries remain available', async t => {
  const s = setup(t);
  const worker = createWorker({store:s.store,adapters:s.adapters,now:()=>Date.parse('2026-11-08T13:01:00+08:00')});
  await worker.tick();
  assert.equal(s.calls.upload,0);
  assert.equal(s.data.liveReplayJobs?.['123'],undefined);
  await worker.retry('n1');
  await worker.tick();
  assert.equal(s.calls.upload,1);
});
test('reset preserves MP4 and requires a failed task; retry then starts a fresh upload', async t => {
  const s = setup(t);
  s.adapters.quark.upload = async (_file, _job, _signal, _event, start) => { await start(); throw new ReplayError('interrupted', true); };
  await s.worker.tick();
  const job = s.data.liveReplayJobs['123'];
  assert.ok(job.uploadStartedAt);
  let resets = 0;
  s.adapters.quark.resetUpload = async file => { assert.equal(path.basename(file), job.mediaFileName); resets++; return { notice: 'reset' }; };
  assert.equal(summary(s.data, s.data.notes[0]).canReset, true);
  await s.worker.reset('n1');
  assert.equal(resets, 1);
  assert.equal(s.data.liveReplayJobs['123'].uploadStartedAt, undefined);
  assert.equal(s.data.liveReplayJobs['123'].state, 'blocked');
  assert.equal(fs.existsSync(path.join(s.dir, '123', job.mediaFileName)), true);
  await s.worker.retry('n1');
  await assert.rejects(s.worker.reset('n1'), /仅可重置/);
});
test('reset reconciles a completed remote file instead of discarding it', async t => {
  const s = setup(t);
  s.adapters.quark.upload = async (_f, _j, _s, _e, start) => { await start(); throw new ReplayError('interrupted', true); };
  await s.worker.tick();
  s.adapters.quark.resetUpload = async () => ({ fileId: 'existing' });
  await s.worker.reset('n1');
  assert.equal(s.data.liveReplayJobs['123'].fileId, 'existing');
  s.data.notes[0].quarkUrl = 'https://pan.quark.cn/s/ready';
  await assert.rejects(s.worker.reset('n1'), /已回填/);
});
test('missing Quark authorization blocks before downloading and enabling', async t => {
  const s = setup(t, { environment: async () => ({ ok: false, checks: [{ name: '夸克授权', ok: false, message: '未授权' }] }) });
  await s.worker.tick(); assert.equal(s.calls.download, 0);
  assert.equal(s.data.liveReplayJobs[123].state, 'blocked');
  assert.match(s.data.liveReplayJobs[123].error, /未授权/);
  await s.worker.tick(); assert.equal(s.data.liveReplayJobs[123].attempts, 1);
  await assert.rejects(s.worker.setEnabled(true), /未授权/);
});
test('sharing failure retries from saved FID, without reuploading', async t => {
  const s = setup(t); let failed = false;
  s.adapters.quark.share = async () => { s.calls.share++; if (!failed) { failed = true; throw new ReplayError('分享暂时失败'); } return 'https://pan.quark.cn/s/retry'; };
  await s.worker.tick(); assert.equal(s.data.notes[0].quarkUrl, undefined);
  assert.equal(s.data.liveReplayJobs[123].fileId, 'fid123');
  await s.worker.retry('n1'); await s.worker.tick();
  assert.equal(s.calls.upload, 1); assert.equal(s.calls.share, 2);
  assert.equal(s.data.notes[0].quarkUrl, 'https://pan.quark.cn/s/retry');
});
test('restart recovers upload checkpoint even if database save was lost', async t => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.dir, '123'));
  fs.writeFileSync(path.join(s.dir, '123', 'checkpoint.json'), JSON.stringify({ room: '123', noteId: 'n1', state: 'uploading', fileId: 'saved-fid', updatedAt: Date.now() }));
  await s.worker.tick(); assert.equal(s.calls.upload, 0); assert.equal(s.calls.download, 0);
  assert.equal(s.calls.share, 1); assert.equal(s.data.notes[0].quarkUrl, 'https://pan.quark.cn/s/abc');
});
test('manual backfill and deletion during download prevent upload and overwrite', async t => {
  const s = setup(t);
  s.adapters.media.merge = async () => { s.data.notes[0].quarkUrl = 'https://pan.quark.cn/s/manual'; };
  await s.worker.tick(); assert.equal(s.calls.upload, 0);
  assert.equal(s.data.notes[0].quarkUrl, 'https://pan.quark.cn/s/manual');
});
test('concurrent ticks do not duplicate work', async t => {
  const s = setup(t);
  await Promise.all([s.worker.tick(), s.worker.tick(), s.worker.tick()]);
  assert.equal(s.calls.upload, 1);
});
test('retries stop automatically after three transient failures', async t => {
  const s = setup(t); s.adapters.media.download = async () => { throw new ReplayError('网络超时'); };
  for (let i = 0; i < 3; i++) {
    await s.worker.tick();
    const job = s.data.liveReplayJobs[123];
    job.nextAttemptAt = 0; job.updatedAt += 100;
  }
  await s.worker.tick(); assert.equal(s.data.liveReplayJobs[123].attempts, 3);
});
test('unexpected replay failures retain their stage and error code for diagnosis', async t => {
  const s = setup(t);
  s.adapters.media.download = async () => {
    const error = new Error('permission denied');
    error.code = 'EACCES';
    throw error;
  };
  await s.worker.tick();
  assert.match(s.data.liveReplayJobs[123].error, /任务失败（downloading，EACCES）：permission denied/);
});
test('origin rejection rebuilds the attempt automatically before final blocking', async t => {
  const s = setup(t);
  s.adapters.media.download = async () => {
    throw new ReplayError('unsafe media origin', true, REPLAY_MEDIA_ORIGIN_BLOCKED);
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    await s.worker.tick();
    const job = s.data.liveReplayJobs[123];
    assert.equal(job.state, 'queued');
    assert.equal(job.attempts, attempt);
    assert.ok(job.nextAttemptAt > Date.parse('2026-11-08T20:00:00+08:00'));
    job.nextAttemptAt = 0;
    job.updatedAt += 1;
  }
  await s.worker.tick();
  assert.equal(s.data.liveReplayJobs[123].attempts, 3);
  assert.equal(s.data.liveReplayJobs[123].state, 'blocked');
  assert.match(s.data.liveReplayJobs[123].error, /unsafe media origin/);
});
test('legacy origin block is requeued once after deployment', async t => {
  const s = setup(t);
  s.data.liveReplayJobs = {
    123: { room: '123', noteId: 'n1', state: 'blocked', attempts: 1,
      error: '视频地址不在服务器允许的来源中，请核实后配置 LIVE_REPLAY_MEDIA_ORIGINS' },
  };
  await s.worker.tick();
  assert.equal(s.calls.download, 1);
  assert.equal(s.data.liveReplayJobs[123].state, 'complete');
  assert.equal(s.data.liveReplayJobs[123].originRecoveryAttempted, true);
  await s.worker.tick();
  assert.equal(s.calls.download, 1);
});
test('reset replay remains manually retryable when the rolling source temporarily disappears', async t => {
  const s = setup(t);
  s.data.liveReplayJobs = {
    123: { room: '123', noteId: 'n1', state: 'blocked', attempts: 0,
      error: '已重置，请点击处理／重试', updatedAt: Date.now() },
  };
  Object.assign(s.data.liveTableRooms[123], { status: 1, hasReplay: false, future: true });
  assert.equal(summary(s.data, s.data.notes[0]).canRetry, true);
  await s.worker.retry('n1');
  assert.equal(s.data.liveReplayJobs[123].forceManualRetry, true);
  await s.worker.tick();
  assert.equal(s.calls.download, 1);
  assert.equal(s.data.liveReplayJobs[123].state, 'complete');
});
test('HLS parser rejects protected, incomplete, unknown-origin and unsupported streams', () => {
  const base = 'https://media.example/a/index.m3u8', allowed = new Set(['https://media.example']);
  const vod = '#EXTM3U\n#EXTINF:12,\n1.ts\n#EXT-X-ENDLIST';
  assert.equal(playlist(vod, base, allowed).duration, 12);
  assert.equal(playlist(vod, base, allowed).segments[0], 'https://media.example/a/1.ts');
  assert.throws(() => playlist(vod.replace('#EXT-X-ENDLIST',''), base, allowed), /尚未完整/);
  assert.throws(() => playlist(vod.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF'), base, allowed), /加密/);
  assert.throws(() => playlist(vod.replace('1.ts','http://127.0.0.1/private'), base, allowed), /允许/);
  assert.throws(() => checkedUrl('file:///etc/passwd', base, allowed), /允许/);
  assert.throws(() => playlist(vod.replace('#EXTINF','#EXT-X-MAP:URI="init"\n#EXTINF'), base, allowed), /暂不支持/);
  assert.equal(mediaUrl('const SRC = "https://media.example/a/index.m3u8?x=1&amp;y=2";', base), base + '?x=1&y=2');
  assert.throws(() => mediaUrl('<html>登录</html>', base), /0个不同的M3U8/);
  assert.throws(() => quark.shareUrl('https://evil.example/s/abc'), /无效/);
});
test('new public media origins are sanitized and allowed only for the current replay session', async () => {
  const originalFetch = global.fetch;
  const origin = `http://course-origin-${Date.now()}.test`;
  const media = 'https://8.8.8.8/replay.m3u8';
  try {
    global.fetch = async url => new Response('#EXTM3U\n#EXTINF:12,\nhttps://8.8.8.8/1.ts\n#EXT-X-ENDLIST');
    const client = await session(new AbortController().signal, {
      baseUrl: origin,
      username: 'course-user',
      password: 'course-pass',
    });
    await assert.rejects(client.get(media), error => error.code === REPLAY_MEDIA_ORIGIN_BLOCKED);
    const registration = await client.allowMediaUrls([media], origin);
    assert.deepEqual(registration.accepted, [media]);
    assert.equal(registration.rejected.length, 0);
    const result = await client.get(media);
    assert.equal(result.response.status, 200);
    assert.equal(client.allowed.has('https://8.8.8.8'), true);
    await assert.rejects(publicMediaOrigin('http://127.0.0.1/private.m3u8'), error => error.code === REPLAY_MEDIA_ORIGIN_BLOCKED);
    await assert.rejects(publicMediaOrigin('file:///etc/passwd'), error => error.code === REPLAY_MEDIA_ORIGIN_BLOCKED);
  } finally {
    global.fetch = originalFetch;
  }
});
test('player page parser accepts escaped and multiple M3U8 sources and selects the complete playable stream', async () => {
  const page = 'https://course.example/livetable/play?room=257121';
  const html = '<script>const a="https:\\/\\/media.example\\/preview.m3u8";const b="https:\\/\\/media.example\\/full.m3u8?x=1\\u0026y=2";fetch("/livetable/player?room=257121")</script>';
  const urls = mediaUrls(html, page);
  assert.deepEqual(urls, [
    'https://media.example/preview.m3u8',
    'https://media.example/full.m3u8?x=1&y=2',
  ]);
  assert.throws(() => mediaUrl(html, page), /2个不同的M3U8/);
  assert.deepEqual(playerEndpoints(html, page), ['https://course.example/livetable/player?room=257121']);

  const playlists = {
    'https://media.example/preview.m3u8': '#EXTM3U\n#EXTINF:5,\nshort.ts\n#EXT-X-ENDLIST',
    'https://media.example/full.m3u8?x=1&y=2': '#EXTM3U\n#EXTINF:60,\n1.ts\n#EXTINF:60,\n2.ts\n#EXT-X-ENDLIST',
  };
  const client = {
    allowed: new Set(['https://media.example']),
    get: async url => ({ url, response: new Response(playlists[url]) }),
  };
  const selected = await resolvePlaylist(client, urls);
  assert.equal(selected.duration, 120);
  assert.equal(selected.url, 'https://media.example/full.m3u8?x=1&y=2');
});
test('player API fallback discovers a dynamically returned M3U8 address', async () => {
  const page = 'https://course.example/livetable/play?room=257121';
  const html = '<script>fetch("/livetable/player?room=257121").then(r=>r.json())</script>';
  const requested = [];
  const client = {
    get: async url => {
      requested.push(url);
      assert.equal(url, 'https://course.example/livetable/player?room=257121');
      return {
        url,
        response: new Response(JSON.stringify({ data: { play_url: 'https:\\/\\/media.example\\/replay.m3u8' } })),
      };
    },
  };
  assert.deepEqual(await discoverMediaUrls(client, html, page), ['https://media.example/replay.m3u8']);
  assert.deepEqual(requested, ['https://course.example/livetable/player?room=257121']);

  const old = process.env.LIVE_REPLAY_PLAYER_ENDPOINTS;
  process.env.LIVE_REPLAY_PLAYER_ENDPOINTS = '/livetable/player/{room}';
  try {
    assert.equal(generatedPlayerEndpoints(page)[0], 'https://course.example/livetable/player/257121');
  } finally {
    if (old === undefined) delete process.env.LIVE_REPLAY_PLAYER_ENDPOINTS;
    else process.env.LIVE_REPLAY_PLAYER_ENDPOINTS = old;
  }
});
test('new rid stream endpoint redirects to the complete M3U8 playlist', async () => {
  const page = 'https://course.example/livetable/play?rid=29a4eb4dc037182f';
  const html = '<script>const SRC = "/livetable/stream?rid=29a4eb4dc037182f"; video.src=SRC</script>';
  const requested = [];
  const client = {
    allowed: new Set(['https://course.example', 'https://media.example']),
    get: async url => {
      requested.push(url);
      if (url === 'https://course.example/livetable/stream?rid=29a4eb4dc037182f') {
        return {
          url: 'https://media.example/asset/replay.m3u8',
          response: new Response(null, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } }),
        };
      }
      throw new Error('unexpected request ' + url);
    },
  };
  assert.deepEqual(await discoverMediaUrls(client, html, page), ['https://media.example/asset/replay.m3u8']);
  assert.deepEqual(requested, ['https://course.example/livetable/stream?rid=29a4eb4dc037182f']);
});
test('replay page follows the current rid link after room metadata changes', () => {
  const rid = 'f2ca27e00beadcc6';
  assert.equal(
    replayPage({ room: '259706', rid: '29a4eb4dc037182f', roomId: '259706', play: `/livetable/play?rid=${rid}` }),
    `/livetable/play?rid=${rid}`,
  );
  assert.throws(() => replayPage({ room: '259706', play: '/livetable/play?room=259706&rid=f2ca27e00beadcc6' }), /回放入口无效/);
});
test('replay media shares the source login and renews it after an authentication redirect', async () => {
  const originalFetch = global.fetch;
  const origin = `http://course-session-${Date.now()}.test`;
  const calls = [];
  let logins = 0;
  try {
    global.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith('/login')) {
        logins += 1;
        return new Response('<html>dashboard</html>', {
          status: 200,
          headers: { 'set-cookie': `session=${logins === 1 ? 'old' : 'new'}` },
        });
      }
      if (options.headers.Cookie === 'session=old') {
        return new Response(null, { status: 302, headers: { location: '/login?next=/livetable/play?room=1' } });
      }
      return new Response('<html>player</html>', { status: 200 });
    };
    const client = await session(new AbortController().signal, {
      baseUrl: origin,
      username: 'course-user',
      password: 'course-pass',
    });
    const page = await client.get('/livetable/play?room=1');
    assert.equal(page.response.status, 200);
    assert.equal(logins, 2);
    assert.equal(calls.at(-1).options.headers.Cookie, 'session=new');
  } finally {
    global.fetch = originalFetch;
  }
});
test('admin script parses and renders actual replay state in its own column', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
  assert.match(html, /<th>回放处理<\/th>/);
  assert.match(html, /检查回放接入/);
  assert.match(html, /data-replay-retry/);
  assert.match(html, /setTimeout\(refreshReplayStatus, 5000\)/);
});

function cliFixture(t) {
  const keys = ['QUARK_CLI_PATH','REPLAY_TEST_AUTH_FAIL','REPLAY_TEST_NO_RECORD'];
  const old = Object.fromEntries(keys.map(k => [k,process.env[k]]));
  t.after(() => { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.QUARK_CLI_PATH = path.join(__dirname, 'fixtures/replay-quark.cjs');
}
test('Quark adapter reads real NDJSON framing and persists successful file IDs', async t => {
  cliFixture(t); const events = [], job = {}; let started = false;
  assert.equal(await quark.health(), true);
  const result = await quark.upload('course-123.mp4', job, undefined, e => events.push(e), async () => { started = true; });
  assert.equal(started, true); assert.equal(result.fileId, 'fixture-fid');
  assert(events.some(e => e.type === 'progress' && e.data.percent === 65));
  assert.equal(await quark.share('fixture-fid', '中文课程标题'), 'https://pan.quark.cn/s/fixture');
});
test('uncertain upload is reconciled by exact unique file name and resumed', async t => {
  cliFixture(t); const job = { uploadStartedAt: 123 }, events = [];
  await quark.upload('course-123.mp4', job, undefined, e => events.push(e));
  assert.equal(job.recordId, 'saved-record');
  assert.deepEqual(events.find(e => e.type === 'result').data.args, ['upload','resume','--record-id','saved-record']);
  process.env.REPLAY_TEST_NO_RECORD = '1';
  await assert.rejects(quark.upload('course-123.mp4', { uploadStartedAt: 123 }, undefined, () => {}), /待核对/);
});
test('expired Quark authorization is a blocking error, not a successful upload', async t => {
  cliFixture(t); process.env.REPLAY_TEST_AUTH_FAIL = '1';
  await assert.rejects(quark.health(), e => e.blocked && /未完成授权/.test(e.message));
});

test('夸克回填同时推送钉钉和飞书，使用课程老师专属机器人文案，并允许手动再次发送', async t => {
  const requests = [];
  const s = setup(t, {robotRequest: async (url, options) => {
    requests.push({url:String(url), payload:JSON.parse(options.body)});
    return String(url).includes('open.feishu.cn')
      ? {ok:true, json:async () => ({code:0,msg:'success'})}
      : {ok:true, json:async () => ({errcode:0})};
  }});
  s.data.settings = {replayRobotToken:'ding-fixture',replayFeishuToken:'feishu-fixture'};
  s.data.notes[0].liveAnchors = ['朱胜国'];
  await s.worker.tick();
  await s.worker.robot.idle();
  const note = s.data.notes[0];
  const title = require('../src/live-course').courseTitle(note.title, note.liveStartTime);
  const expected = `我用夸克网盘给你分享了【朱胜国】${title}，点击链接或复制整段内容，打开「夸克APP」即可获取。\n链接：${note.quarkUrl}`;
  assert.equal(s.worker.robot.status(note).state, 'sent');
  assert.equal(requests.length,2);
  assert.ok(requests.some(item => item.url === 'https://oapi.dingtalk.com/robot/send?access_token=ding-fixture' &&
    item.payload.msgtype === 'text' && item.payload.text.content === expected));
  assert.ok(requests.some(item => item.url === 'https://open.feishu.cn/open-apis/bot/v2/hook/feishu-fixture' &&
    item.payload.msg_type === 'text' && item.payload.content.text === expected));
  const resent = await s.worker.robot.send(note.id,true);
  assert.equal(resent.state,'sent');
  assert.equal(requests.length,4);
});

test('钉钉和飞书独立发送，手动补发会对两个已配置机器人再次发送', async t => {
  const calls = [];
  const request = async url => {
    calls.push(String(url));
    if (String(url).includes('oapi.dingtalk.com')) {
      const first = calls.filter(value => value.includes('oapi.dingtalk.com')).length === 1;
      return {ok:true,json:async()=>({errcode:first ? 310000 : 0,errmsg:first ? 'keywords not in content' : 'ok'})};
    }
    return {ok:true,json:async()=>({code:0,msg:'success'})};
  };
  const s = setup(t,{robotRequest:request});
  s.data.settings = {replayRobotToken:'ding-fixture',replayFeishuToken:'feishu-fixture'};
  await s.worker.tick();
  await s.worker.robot.idle();
  const note = s.data.notes[0];
  assert.equal(s.data.liveReplayJobs['123'].state,'complete');
  let current=s.worker.robot.status(note);
  assert.equal(current.state,'failed');
  assert.equal(current.channels.dingTalk.state,'failed');
  assert.equal(current.channels.feishu.state,'sent');
  const fresh = require('../src/replay-dingtalk').createRobot(s.store,request);
  await Promise.all([fresh.send(note.id,true),fresh.send(note.id,true)]);
  current=fresh.status(note);
  assert.equal(current.state,'sent');
  assert.equal(calls.filter(value => value.includes('open.feishu.cn')).length,2);
  assert.equal(calls.filter(value => value.includes('oapi.dingtalk.com')).length,2);
  assert.equal(s.calls.upload,1);
});

test('已成功渠道在机器人凭据被移除后不会因手动重发变成未配置错误', async t => {
  const s = setup(t,{robotRequest:async()=>({ok:true,json:async()=>({errcode:0})})});
  s.data.settings = {replayRobotToken:'ding-fixture'};
  await s.worker.tick();
  await s.worker.robot.idle();
  const note=s.data.notes[0];
  assert.equal(s.worker.robot.channelStatus(note,'dingTalk').state,'sent');
  s.data.settings.replayRobotToken='';
  const status=await s.worker.robot.send(note.id,true);
  assert.equal(status.channels.dingTalk.state,'sent');
});

test('过审期间既不创建回放任务也不启动已有队列，关闭后恢复', async t => {
  const s = setup(t);
  s.data.settings = {reviewModeEnabled:true};
  await s.worker.tick();
  assert.equal(s.data.liveReplayJobs, undefined);
  s.data.liveReplayJobs = {123:{room:'123',noteId:'n1',state:'queued',attempts:0}};
  await s.worker.tick();
  assert.equal(s.calls.download, 0);
  assert.equal(s.data.liveReplayJobs[123].state, 'queued');
  s.data.settings.reviewModeEnabled = false;
  await s.worker.tick();
  assert.equal(s.calls.upload,1);
  assert.equal(s.data.liveReplayJobs[123].state, 'complete');
});

test('上传期间开启过审后保留文件编号，恢复时继续分享回填', async t => {
  const s = setup(t);
  const upload = s.adapters.quark.upload;
  s.adapters.quark.upload = async (...args) => {
    const output = await upload(...args);
    s.data.settings = {reviewModeEnabled:true};
    return output;
  };
  await s.worker.tick();
  assert.equal(s.calls.share,0);
  assert.equal(s.data.notes[0].quarkUrl,undefined);
  assert.equal(s.data.liveReplayJobs[123].fileId,'fid123');
  assert.equal(s.data.liveReplayJobs[123].attempts,0);
  s.data.settings.reviewModeEnabled=false;
  await s.worker.tick();
  assert.equal(s.calls.upload,1);
  assert.equal(s.calls.share,1);
  assert.equal(s.data.notes[0].quarkUrl,'https://pan.quark.cn/s/abc');
});

test('分片下载完成后暂停，恢复合并时复用已有分片', async t => {
  const s=setup(t);
  const download=s.adapters.media.download;
  s.adapters.media.download=async (room,dir,...args)=>{
    const duration=await download(room,dir,...args);
    fs.writeFileSync(path.join(dir,'segments.txt'),"file '00000.ts'");
    s.data.settings={reviewModeEnabled:true};
    return duration;
  };
  await s.worker.tick();
  assert.equal(s.calls.merge,0);
  s.data.settings.reviewModeEnabled=false;
  await s.worker.tick();
  assert.equal(s.calls.download,1);
  assert.equal(s.calls.merge,1);
  assert.equal(s.calls.share,1);
});

test('钉钉自动发送在过审及切换期间保留待发，关闭后只发一次', async t => {
  let sends=0;
  const s=setup(t,{robotRequest:async url=>{
    sends++;
    return String(url).includes('open.feishu.cn')
      ? {ok:true,json:async()=>({code:0,msg:'success'})}
      : {ok:true,json:async()=>({errcode:0})};
  }});
  s.data.settings={reviewModeEnabled:true,replayRobotToken:'ding-fixture',replayFeishuToken:'feishu-fixture'};
  const note=s.data.notes[0];
  note.quarkUrl='https://pan.quark.cn/s/test';
  s.worker.robot.track(note);
  await s.worker.robot.kick();
  assert.equal(sends,0);
  assert.equal(s.worker.robot.status(note).state,'pending');
  s.data.settings.reviewModeEnabled=false;
  const save=s.store.save;
  s.store.save=async()=>{s.data.settings.reviewModeEnabled=true; await save();};
  await s.worker.robot.kick();
  assert.equal(sends,0);
  assert.equal(s.worker.robot.status(note).state,'pending');
  s.store.save=save;
  s.data.settings.reviewModeEnabled=false;
  await s.worker.robot.kick();
  await s.worker.robot.kick();
  assert.equal(sends,2);
  assert.equal(s.worker.robot.status(note).state,'sent');
});

test('后台时间取自实际处理阶段，旧记录只展示已有时间',async t=>{
  const s=setup(t);
  let clock=Date.parse('2026-11-12T20:00:00+08:00');
  const queued=clock;
  const worker=createWorker({store:s.store,adapters:s.adapters,now:()=>clock});
  s.adapters.media.download=async(_room,_dir,_signal,_progress,ready)=>{ clock+=1000;await ready();return 60; };
  s.adapters.quark.upload=async(_file,_job,_signal,event,start)=>{
    clock+=2000;await start();clock+=60000;
    event({type:'list',code:0,data:{fileId:'fid123'}});return {fileId:'fid123'};
  };
  s.adapters.quark.share=async()=>{clock+=2000;return 'https://pan.quark.cn/s/ok';};
  await worker.tick();
  const times=summary(s.data,s.data.notes[0],clock).timing;
  assert.equal(times.queuedAt,queued);
  assert.equal(times.discoveredAt,queued+1000);
  assert.equal(times.downloadStartedAt,queued);
  assert.equal(times.uploadStartedAt,queued+3000);
  assert.equal(times.uploadedAt-times.uploadStartedAt,60000);
  assert.equal(times.completedAt,queued+65000);
  assert.equal(times.videoBytes,Buffer.byteLength('test-video'));
  s.data.liveReplayJobs[123]={state:'complete',uploadStartedAt:queued+3000,completedAt:queued+65000,updatedAt:clock};
  const old=summary(s.data,s.data.notes[0],clock).timing;
  assert.equal(old.discoveredAt,null);assert.equal(old.uploadedAt,null);
  assert.equal(old.uploadStartedAt,queued+3000);assert.equal(old.completedAt,queued+65000);
});

test('ready course without a task gets a manual backfill audit and never enters download', async t => {
  const s=setup(t);
  const completedAt=Date.parse('2026-12-06T19:18:15+08:00');
  s.data.liveTableRooms[123].sourceDiscoveredAt=completedAt-3600000;
  s.data.notes[0].quarkUrl='https://pan.quark.cn/s/manual';
  assert.equal(recordManualBackfill(s.data,s.data.notes[0],s.data.liveTableRooms[123],completedAt,false),true);
  assert.equal(recordManualBackfill(s.data,s.data.notes[0],s.data.liveTableRooms[123],completedAt+1,false),false);
  const job=s.data.liveReplayJobs[123];
  assert.equal(job.state,'complete');
  assert.equal(job.manualBackfill,true);
  assert.equal(job.manualBackfillRecovered,false);
  assert.equal(job.queuedAt,undefined);
  assert.equal(job.completedAt,completedAt);
  const view=summary(s.data,s.data.notes[0],completedAt+1);
  assert.equal(view.manualBackfill,true);
  assert.equal(view.manualBackfillRecovered,false);
  assert.equal(view.timing.discoveredAt,completedAt-3600000);
  assert.equal(view.timing.completedAt,completedAt);
  await s.worker.tick();
  assert.deepEqual([s.calls.download,s.calls.merge,s.calls.upload,s.calls.share],[0,0,0,0]);
});

test('worker recovers a historical manual backfill as an explicit audit record', async t => {
  const s=setup(t);
  s.data.notes[0].quarkUrl='https://pan.quark.cn/s/manual';
  await s.worker.tick();
  const job=s.data.liveReplayJobs[123];
  assert.equal(job.state,'complete');
  assert.equal(job.manualBackfill,true);
  assert.equal(job.manualBackfillRecovered,true);
  assert.deepEqual([s.calls.download,s.calls.merge,s.calls.upload,s.calls.share],[0,0,0,0]);
});
