const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const { courseState, isLiveCourse } = require('./live-course');
const { run, ReplayError } = require('./replay-process');
const media = require('./replay-media');
const quark = require('./replay-quark');
const { inReplayWindow, coursePriority, listedReplay, replayFallback } = require('./replay-schedule');
const { isSourceSessionConflict } = require('./gold-finger-sync');
const { parseReplayLink } = require('./live-table-link');

const ACTIVE = new Set(['checking','downloading','merging','uploading','sharing','backfilling']);
function rootDir() { return path.resolve(process.env.LIVE_REPLAY_WORK_DIR || path.join(__dirname, '../data/live-replay')); }
function jobDir(room) {
  if (!/^[a-z0-9]{1,32}$/i.test(String(room))) throw new ReplayError('课程标识无效', true);
  return path.join(rootDir(), String(room));
}
function eligible(room, now = Date.now()) {
  if (!room) return false;
  return listedReplay(room) || replayFallback(room, now);
}
function enabled(data) { return data.liveReplayConfig?.enabled === true; }
function roomFor(data, noteId) { return data.liveReplaySources?.[noteId] || Object.values(data.liveTableRooms || {}).find(r => r.noteId === noteId); }
function recordManualBackfill(data, note, room = roomFor(data, note?.id), at = Date.now(), recovered = false) {
  if (!note || !isLiveCourse(note) || !room?.room || !courseState(note).livePlaybackAvailable) return false;
  data.liveReplayJobs ||= {};
  const key = String(room.room);
  const previous = Object.hasOwn(data.liveReplayJobs, key) ? data.liveReplayJobs[key] : null;
  if (previous) return false;
  Object.defineProperty(data.liveReplayJobs, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      room: room.room,
      noteId: note.id,
      state: 'complete',
      attempts: 0,
      sourceDiscoveredAt: Number(room.sourceDiscoveredAt) || null,
      completedAt: at,
      manualBackfill: true,
      manualBackfillRecovered: recovered === true,
      updatedAt: at,
    },
  });
  return true;
}
function backfillMissingManualJobs(data, at = Date.now(), recovered = true) {
  const notes = new Map((data.notes || []).filter(isLiveCourse).map(note => [note.id, note]));
  let changed = false;
  for (const room of roomsFor(data)) {
    const note = notes.get(room.noteId);
    if (recordManualBackfill(data, note, room, at, recovered)) changed = true;
  }
  return changed;
}
function admitReplay(data, room, note, at) {
  if (!enabled(data) || data.settings?.reviewModeEnabled === true || !inReplayWindow(at) || !eligible(room, at)) return false;
  if (!isLiveCourse(note) || courseState(note).livePlaybackAvailable || data.liveReplayJobs?.[room.room]) return false;
  const manual = data.liveReplaySources?.[note.id];
  if (manual && manual.room !== room.room) return false;
  // The worker restores an existing checkpoint under its file lock.
  if (fs.existsSync(path.join(jobDir(room.room), 'checkpoint.json'))) return false;
  data.liveReplayJobs ||= {};
  data.liveReplayJobs[room.room] = {room:room.room, noteId:note.id, state:'queued', attempts:0, queuedAt:at, updatedAt:at};
  return true;
}
function roomsFor(data) {
  const manual = data.liveReplaySources || {};
  return [...Object.values(data.liveTableRooms || {}).filter(r => !manual[r.noteId]), ...Object.values(manual)];
}
function parseManualSource(value) {
  let url, origin;
  try { url = new URL(value); origin = new URL(media.sourceConfig().baseUrl).origin; }
  catch { throw new ReplayError('请填写完整回放地址，并确认课程源站已配置', true); }
  const link = parseReplayLink(url.href);
  if (url.origin !== origin || url.username || url.password || !link) {
    throw new ReplayError('仅支持已配置课程源的 /livetable/play?rid=回放编号 或 ?room=课程编号 地址', true);
  }
  return { room: link.rid || link.room, rid: link.rid, play: link.play };
}
function processingDetail(state, job) {
  const progress = Number.isFinite(Number(job?.progress)) ? Math.max(0, Math.min(100, Number(job.progress))) : null;
  if (state === 'downloading') return `下载中${progress == null ? '' : ` ${progress}%`}`;
  if (state === 'merging') return '下载完成，正在合并视频';
  if (state === 'uploading') {
    if (job?.fileId) return '上传完成，等待生成分享链接';
    return `上传夸克中${progress == null ? '' : ` ${progress}%`}`;
  }
  if (state === 'sharing') return '正在生成夸克分享链接';
  if (state === 'backfilling') return '正在回填课程领取链接';
  if (state === 'checking') return '正在检查源站、视频工具和夸克授权';
  if (job?.fileId || job?.notice) return '已入队，等待生成分享链接';
  return '已入队，等待处理';
}
function isResetRetry(job) {
  return job?.state === 'blocked' && /^已重置，请点击处理／重试/.test(job.error || '');
}
function presentation(ready, state, room, job, at) {
  if (ready || state === 'complete') return { label: '已回填', unifiedState: 'complete', phase: '', reason: '' };
  if (['failed', 'blocked'].includes(state)) {
    return {
      label: '处理失败',
      unifiedState: 'failed',
      phase: '',
      reason: String(job?.error || '处理失败，原因未记录').slice(0, 300),
    };
  }
  if (!eligible(room, at) || state === 'waiting' || state === 'disabled') {
    const reason = !room
      ? '未找到回放源：课程没有房间映射'
      : !eligible(room, at)
        ? '未找到回放源：源站尚未标记课程已结束且可回放'
        : '已找到回放源，自动处理尚未开启';
    return { label: '等待回放源', unifiedState: 'waiting', phase: reason, reason: '' };
  }
  return { label: '处理中', unifiedState: 'processing', phase: processingDetail(state, job), reason: '' };
}
function summary(data, note, at = Date.now()) {
  if (!isLiveCourse(note)) return null;
  const room = roomFor(data, note.id), job = room && data.liveReplayJobs?.[room.room];
  const ready = courseState(note).livePlaybackAvailable;
  const paused = job?.paused === true;
  const state = ready ? 'complete' : paused ? 'paused' : job?.state || (!eligible(room, at) ? 'waiting' : enabled(data) ? 'queued' : 'disabled');
  const view = paused && !ready
    ? { label: '已暂停', unifiedState: 'paused', phase: '处理任务已暂停', reason: '' }
    : presentation(ready, state, room, job, at);
  const observations = [room?.sourceDiscoveredAt, job?.sourceDiscoveredAt, room?.supplementedAt].filter(value => value > 0);
  const timing = {
    discoveredAt: observations.length ? Math.min(...observations) : null,
    queuedAt: job?.queuedAt || null, downloadStartedAt: job?.downloadStartedAt || null,
    uploadStartedAt: job?.uploadStartedAt || null, uploadedAt: job?.uploadedAt || null,
    completedAt: job?.completedAt || null, videoBytes: job?.videoBytes || null,
  };
  return { state, paused, room: room?.room || '', ...view, timing, progress: ACTIVE.has(state) ? job?.progress ?? null : null,
    error: view.reason, notice: job?.notice || '', updatedAt: job?.updatedAt || null,
    nextAttemptAt: state === 'failed' && job?.attempts < 3 ? job?.nextAttemptAt || null : null,
    canRetry: !ready && !paused && (eligible(room, at) || isResetRetry(job)) && !ACTIVE.has(state),
    canReset: !ready && !!job && ['blocked', 'failed'].includes(state),
    canPause: !ready && !!job && !paused && (ACTIVE.has(state) || state === 'queued'),
    manualSource: !!room?.manualSource,
    manualBackfill: job?.manualBackfill === true,
    manualBackfillRecovered: job?.manualBackfillRecovered === true,
    canAddSource: !ready && !paused && ['waiting', 'blocked', 'failed', 'disabled'].includes(state) };
}
async function environment(signal) {
  const checks = [];
  const check = async (name, fn) => {
    try { await fn(); checks.push({ name, ok: true, message: '正常' }); }
    catch (e) { checks.push({ name, ok: false, message: quark.safeMessage(e.message) }); }
  };
  await check('课程源站配置', async () => {
    const c = media.sourceConfig();
    if (!c.baseUrl || !c.username || !c.password) throw new ReplayError('请配置课程源站账号');
  });
  await check('FFmpeg', () => run(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { signal, timeout: 10000 }));
  await check('FFprobe', () => run(process.env.FFPROBE_PATH || 'ffprobe', ['-version'], { signal, timeout: 10000 }));
  await check('工作目录', async () => {
    fs.mkdirSync(rootDir(), { recursive: true, mode: 0o700 });
    fs.accessSync(rootDir(), fs.constants.W_OK);
    const stat = fs.statfsSync(rootDir());
    if (stat.bavail * stat.bsize < 1024 ** 3) throw new ReplayError('可用磁盘不足 1GB');
  });
  await check('夸克授权', () => quark.health(signal));
  return { ok: checks.every(c => c.ok), checks, checkedAt: Date.now() };
}

// One API process per database is required (the existing DB is an in-memory snapshot).
// A filesystem lock also prevents accidentally starting a second local worker.
function createWorker({ store = db, adapters = { media, quark, environment }, now = Date.now } = {}) {
  let running = null, controller = null, timer = null, stopping = false, resetting = false, activeJobRoom = null;
  const data = () => store.get();
  const robot = require('./replay-dingtalk').createRobot(store, adapters.robotRequest);
  const jobs = () => (data().liveReplayJobs ||= {});
  function checkpoint(job) {
    const dir = jobDir(job.room); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'checkpoint.tmp'), JSON.stringify(job), { mode: 0o600 });
    fs.renameSync(path.join(dir, 'checkpoint.tmp'), path.join(dir, 'checkpoint.json'));
  }
  async function update(job, fields) {
    Object.assign(job, fields, { updatedAt: now() }); checkpoint(job); await store.save();
  }
  const reviewPause = new Error('过审模式暂停回放处理');
  function checkReviewMode() {
    if (data().settings?.reviewModeEnabled === true) throw reviewPause;
  }
  function noteFor(job) { return data().notes.find(n => n.id === job.noteId && isLiveCourse(n)); }
  function stillNeeded(job) {
    const note = noteFor(job);
    if (!note) throw new ReplayError('笔记已删除或不再是直播课', true);
    return !courseState(note).livePlaybackAvailable;
  }
  async function execute(job, signal) {
    const dir = jobDir(job.room); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { courseFileName, jobFileName } = require('./replay-filename');
    const previousName = jobFileName(job);
    if (!job.uploadStartedAt && !job.recordId && !job.fileId) {
      const mediaFileName = courseFileName(noteFor(job));
      const previousFile = path.join(dir, previousName);
      if (previousName !== mediaFileName && fs.existsSync(previousFile)) {
        fs.renameSync(previousFile, path.join(dir, mediaFileName));
      }
      if (mediaFileName !== job.mediaFileName) await update(job, { mediaFileName });
    }
    const file = path.join(dir, jobFileName(job));
    await update(job, { state: 'checking', error: '', progress: null, attempts: (job.attempts || 0) + 1 });
    checkReviewMode();
    const health = await adapters.environment(signal);
    if (!health.ok) throw new ReplayError(health.checks.filter(c => !c.ok).map(c => `${c.name}：${c.message}`).join('；'), true);
    if (!stillNeeded(job)) return update(job, { state: 'complete' });
    if (!job.fileId && (!job.merged || !fs.existsSync(file))) {
      if (job.uploadStartedAt) throw new ReplayError('本地视频缺失且已有上传记录，请人工核对夸克后回填', true);
      let duration = job.downloadDuration;
      if (!duration || !fs.existsSync(path.join(dir, 'segments.txt'))) {
        await update(job, { state: 'downloading', progress: 0 });
        checkReviewMode();
        job.downloadStartedAt ||= now();
        checkpoint(job);
        let lastProgressSave = 0;
        duration = await adapters.media.download(roomFor(data(), job.noteId), dir, signal,
          p => {
            Object.assign(job, { progress: p.percent, current: p.current, total: p.total, updatedAt: now() });
            if (now() - lastProgressSave > 5000 || p.percent === 100) { lastProgressSave = now(); return update(job, {}); }
          }, () => {
            if (!roomFor(data(),job.noteId)?.sourceDiscoveredAt && !job.sourceDiscoveredAt) {
              return update(job, {sourceDiscoveredAt:now()});
            }
          });
      }
      await update(job, { state: 'merging', progress: null, downloadDuration: duration });
      checkReviewMode();
      await adapters.media.merge(dir, file, duration, signal);
      await update(job, { merged: true, downloadDuration: null });
    }
    if (!stillNeeded(job)) return update(job, { state: 'complete' });
    if (!job.fileId) {
      await update(job, { state: 'uploading', progress: 0 });
      checkReviewMode();
      let lastSave = 0;
      const result = await adapters.quark.upload(file, job, signal, event => {
        if (event.type === 'progress') {
          job.progress = Math.max(0, Math.min(100, Number(event.data?.percent) || 0)); job.updatedAt = now();
          if (now() - lastSave > 5000) { checkpoint(job); lastSave = now(); }
        }
        if (event.type === 'list') {
          if (event.data?.recordId) job.recordId = event.data.recordId;
          if (event.code === 0 && event.data?.fileId) {
            job.fileId = event.data.fileId;
            job.uploadedAt ||= now();
          }
          checkpoint(job);
        }
      }, () => update(job, { uploadStartedAt: job.uploadStartedAt || now(), videoBytes: fs.statSync(file).size }));
      await update(job, { fileId: result.fileId, uploadedAt: job.uploadedAt || now(), notice: result.notice || '', progress: 100 });
    }
    if (!stillNeeded(job)) return update(job, { state: 'complete' });
    if (!job.shareUrl) {
      await update(job, { state: 'sharing', progress: null });
      checkReviewMode();
      const url = await adapters.quark.share(job.fileId, noteFor(job).title, signal);
      await update(job, { shareUrl: quark.shareUrl(url) });
    }
    await update(job, { state: 'backfilling' });
    checkReviewMode();
    if (stillNeeded(job)) {
      const note = noteFor(job);
      note.quarkUrl = job.shareUrl;
      note.courseUrl = note.baiduUrl || note.quarkUrl;
      robot.track(note);
      await store.save();
      robot.kick();
    }
    await update(job, { state: 'complete', error: '', progress: 100, completedAt: now() });
    // Remove only known, regenerable media after the link is safely persisted.
    for (const name of fs.readdirSync(dir)) {
      if (/^\d{5}\.ts$/.test(name) || name === 'segments.txt' || name === path.basename(file)) fs.unlinkSync(path.join(dir, name));
    }
  }
  function lock() {
    fs.mkdirSync(rootDir(), { recursive: true, mode: 0o700 });
    const file = path.join(rootDir(), 'worker.lock');
    if (fs.existsSync(file)) {
      const pid = Number(fs.readFileSync(file, 'utf8'));
      if (!Number.isInteger(pid) || pid <= 0) throw new ReplayError('工作锁异常，请管理员核对', true);
      try { process.kill(pid, 0); return null; }
      catch (e) { if (e.code !== 'ESRCH') return null; }
      fs.unlinkSync(file);
    }
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code === 'EEXIST') return null; throw e; }
    return () => fs.unlinkSync(file);
  }
  async function processNext() {
    if (data().settings?.reviewModeEnabled === true) return;
    if (stopping) return;
    const release = lock(); if (!release) return;
    let job;
    try {
      let preparationChanged = false;
      // Restore checkpoints only after obtaining the exclusive worker lock.
      for (const room of roomsFor(data()).sort((a, b) => coursePriority(a) - coursePriority(b))) {
        const note = data().notes.find(n => n.id === room.noteId);
        if (!note || !isLiveCourse(note)) continue;
        if (courseState(note).livePlaybackAvailable) {
          if (recordManualBackfill(data(), note, room, now(), true)) preparationChanged = true;
          continue;
        }
        if (!eligible(room, now())) continue;
        let current = jobs()[room.room];
        const saved = path.join(jobDir(room.room), 'checkpoint.json');
        if (fs.existsSync(saved)) {
          const disk = JSON.parse(fs.readFileSync(saved, 'utf8'));
          if (disk.room === room.room && disk.noteId === note.id && (!current || disk.updatedAt >= current.updatedAt)) current = jobs()[room.room] = disk;
        }
        if (current?.state === 'blocked' && current.originRecoveryAttempted !== true
          && /LIVE_REPLAY_MEDIA_ORIGINS|视频地址不在服务器允许的来源中/.test(current.error || '')) {
          Object.assign(current, {
            state: 'queued',
            error: '',
            nextAttemptAt: 0,
            originRecoveryAttempted: true,
            updatedAt: now(),
          });
          preparationChanged = true;
        }
        if (!current) admitReplay(data(), room, note, now());
        if (current && ACTIVE.has(current.state)) { current.state = 'queued'; current.error = ''; current.nextAttemptAt = 0; }
      }
      if (preparationChanged) await store.save();
      job = Object.values(jobs()).sort((a, b) => coursePriority(roomFor(data(), a.noteId)) - coursePriority(roomFor(data(), b.noteId))).find(j => {
        if (j.paused) return false;
        const note = noteFor(j);
        const currentRoom = roomFor(data(), j.noteId);
        if (!note || courseState(note).livePlaybackAvailable || (!eligible(currentRoom, now()) && j.forceManualRetry !== true) || currentRoom.room !== j.room) return false;
        if (!inReplayWindow(now()) && !j.manual) return false;
        return j.state === 'queued' || (j.state === 'failed' && j.attempts < 3 && j.nextAttemptAt <= now());
      });
      if (!job) return;
      controller = new AbortController();
      activeJobRoom = job.room;
      const priorAttempts = job.attempts || 0;
      try { await execute(job, controller.signal); }
      catch (e) {
        if (e === reviewPause) {
          await update(job, { state: 'queued', error: '', progress: null, nextAttemptAt: 0, attempts: priorAttempts });
          return;
        }
        if (job.state === 'merging') delete job.downloadDuration;
        if (isSourceSessionConflict(e.message)) {
          await update(job, { state: 'queued', error: '', progress: null, nextAttemptAt: now() + 30 * 60000 });
          return;
        }
        if (e.code === 'REPLAY_MEDIA_ORIGIN_BLOCKED' && (job.attempts || 0) < 3) {
          await update(job, { state: 'queued', error: '', progress: null, nextAttemptAt: now() + 60000, originRecoveryAttempted: true });
          return;
        }
        if (stopping || controller.signal.aborted || /任务已停止/.test(e.message || '')) {
          await update(job, { state: 'queued', error: '', progress: null, nextAttemptAt: 0 });
          return;
        }
        const stage = job.state || 'unknown';
        const code = String(e.code || e.name || 'UNKNOWN').slice(0, 60);
        const detail = quark.safeMessage(e.message || '任务执行异常');
        console.error(`[课程回放] 房间${job.room}阶段${stage}失败（${code}）：${e.stack || detail}`);
        await update(job, { state: e.blocked ? 'blocked' : 'failed', error: e instanceof ReplayError ? detail : `任务失败（${stage}，${code}）：${detail}`,
          progress: null, nextAttemptAt: now() + Math.min(30, 5 * (job.attempts || 1)) * 60000 });
      } finally { controller = null; activeJobRoom = null; }
    } finally { release(); }
  }
  function tick() {
    if (running || stopping || resetting) return running || Promise.resolve();
    running = processNext().finally(() => { running = null; }); return running;
  }
  async function retry(noteId) {
    const note = data().notes.find(n => n.id === noteId), room = roomFor(data(), noteId);
    if (!note || !isLiveCourse(note)) throw new ReplayError('课程笔记不存在', true);
    if (courseState(note).livePlaybackAvailable) throw new ReplayError('已回填夸克链接，无需重复处理', true);
    let previous = jobs()[room.room];
    const resetRetry = isResetRetry(previous);
    if (!eligible(room, now()) && !resetRetry) throw new ReplayError('上游尚未同时标记已结束和可回放，请先同步课程', true);
    if (running || resetting || (previous && ACTIVE.has(previous.state))) throw new ReplayError('当前有任务正在处理，请稍后再试', true);
    const health = await adapters.environment(new AbortController().signal);
    if (!health.ok) throw new ReplayError(health.checks.filter(c => !c.ok).map(c => `${c.name}：${c.message}`).join('；'), true);
    if (running || resetting) throw new ReplayError('当前有任务正在处理，请稍后再试', true);
    const saved = path.join(jobDir(room.room), 'checkpoint.json');
    if (fs.existsSync(saved)) {
      const disk = JSON.parse(fs.readFileSync(saved, 'utf8'));
      if (disk.room === room.room && disk.noteId === noteId && (!previous || disk.updatedAt >= previous.updatedAt)) previous = disk;
    }
    const job = previous || { room: room.room, noteId, queuedAt:now(), attempts: 0 };
    jobs()[room.room] = job;
    await update(job, { state: 'queued', manual: true, forceManualRetry: !eligible(room, now()), attempts: 0, error: '', nextAttemptAt: 0 });
    return summary(data(), note, now());
  }
  async function reset(noteId) {
    if (running || resetting) throw new ReplayError('当前有任务正在处理，请稍后重置', true);
    const note = data().notes.find(n => n.id === noteId), room = roomFor(data(), noteId);
    if (!note || !isLiveCourse(note) || !room) throw new ReplayError('课程任务不存在', true);
    if (courseState(note).livePlaybackAvailable) throw new ReplayError('已回填的课程不可重置', true);
    const release = lock();
    if (!release) throw new ReplayError('已有任务占用工作锁，请稍后重置', true);
    resetting = true;
    try {
      let job = jobs()[room.room];
      const saved = path.join(jobDir(room.room), 'checkpoint.json');
      if (fs.existsSync(saved)) {
        const disk = JSON.parse(fs.readFileSync(saved, 'utf8'));
        if (disk.room === room.room && disk.noteId === noteId && (!job || disk.updatedAt >= job.updatedAt)) job = disk;
      }
      if (!job || !['failed', 'blocked'].includes(job.state)) throw new ReplayError('仅可重置失败或需要处理的任务', true);
      fs.writeFileSync(path.join(jobDir(room.room), `checkpoint-before-reset-${now()}.json`), JSON.stringify(job), { mode: 0o600 });
      if (job.uploadStartedAt && !job.fileId) {
        const result = await adapters.quark.resetUpload(path.join(jobDir(room.room), require('./replay-filename').jobFileName(job)), new AbortController().signal);
        if (result.fileId) job.fileId = result.fileId;
        else { delete job.uploadStartedAt; delete job.recordId; }
        job.notice = result.notice || '';
      } else if (job.fileId && !job.shareUrl) {
        throw new ReplayError('视频已上传，请使用处理／重试继续分享；分享结果不确定时请在网盘核对并手动回填', true);
      }
      jobs()[room.room] = job;
      await update(job, { state: 'blocked', error: '已重置，请点击处理／重试', attempts: 0, nextAttemptAt: 0, progress: null });
      return summary(data(), note, now());
    } finally { resetting = false; release(); }
  }
  async function supplementSource(noteId, value) {
    if (running || resetting) throw new ReplayError('当前有任务正在处理，请稍后补充回放源', true);
    const note = data().notes.find(n => n.id === noteId);
    if (!note || !isLiveCourse(note)) throw new ReplayError('直播课笔记不存在', true);
    if (courseState(note).livePlaybackAvailable) throw new ReplayError('已回填课程无需补充回放源', true);
    const source = parseManualSource(value);
    const previous = roomFor(data(), noteId), previousJob = previous && jobs()[previous.room];
    if (previousJob && (ACTIVE.has(previousJob.state) || previousJob.state === 'queued')) throw new ReplayError('任务已排队或运行中，不能修改回放源', true);
    if (previousJob && (previousJob.fileId || previousJob.shareUrl)) throw new ReplayError('已有上传结果，请先核对，不可更换课程来源', true);
    if (Object.values(data().liveTableRooms || {}).some(r => r.room === source.room && r.noteId !== noteId) ||
        Object.values(data().liveReplaySources || {}).some(r => r.room === source.room && r.noteId !== noteId) ||
        (jobs()[source.room] && jobs()[source.room].noteId !== noteId)) throw new ReplayError('该回放已关联其他笔记，请核对课程', true);
    const saved = path.join(jobDir(source.room), 'checkpoint.json');
    if (fs.existsSync(saved) && JSON.parse(fs.readFileSync(saved, 'utf8')).noteId !== noteId) throw new ReplayError('该课程已有其他笔记的处理记录，请核对', true);
    // Keep manual sources separate: the rolling upstream list must not erase them.
    data().liveReplaySources ||= {};
    data().liveReplaySources[noteId] = { ...source, noteId, status: 3, hasReplay: true, future: false,
      manualSource: true, supplementedAt: now() };
    await store.save();
    return summary(data(), note, now());
  }
  return { tick, retry, reset, supplementSource, robot, environment: () => adapters.environment(new AbortController().signal),
    list: () => ({
      version: 'replay-source-20261209',
      reviewPaused: data().settings?.reviewModeEnabled === true,
      autoWindowOpen: inReplayWindow(now()),
      sourceSync: require('./live-table-sync').getStatus(),
      enabled: enabled(data()),
      running: !!running,
      activeRoom: activeJobRoom,
      items: data().notes.filter(isLiveCourse).map(n => {
        const item = summary(data(), n, now());
        if (item?.state === 'queued' && !item.paused) {
          if (running && activeJobRoom && activeJobRoom !== item.room) item.phase = '等待其他课程处理完成';
          else if (!running) item.phase = '等待 worker 下一轮检查';
        }
        return { noteId: n.id, ...item, robot: robot.status(n) };
      }),
    }),
    async setTaskPaused(noteId, value) {
      const note = data().notes.find(n => n.id === noteId);
      const room = note && roomFor(data(), noteId);
      if (!note || !isLiveCourse(note) || !room) throw new ReplayError('课程回放任务不存在', true);
      let job = jobs()[room.room];
      const saved = path.join(jobDir(room.room), 'checkpoint.json');
      if (fs.existsSync(saved)) {
        const disk = JSON.parse(fs.readFileSync(saved, 'utf8'));
        if (disk.room === room.room && disk.noteId === noteId && (!job || disk.updatedAt >= job.updatedAt)) job = jobs()[room.room] = disk;
      }
      if (!job) throw new ReplayError('该课程尚未入队', true);
      job.paused = value === true;
      await update(job, {
        paused: job.paused,
        state: 'queued',
        error: '',
        progress: null,
        nextAttemptAt: 0,
      });
      if (job.paused && activeJobRoom === room.room) controller?.abort();
      if (!job.paused) setImmediate(() => tick().catch(() => console.error('[课程回放] 恢复任务检查失败')));
      return summary(data(), note, now());
    },
    async setEnabled(value) {
      if (value) { const health = await this.environment(); if (!health.ok) throw new ReplayError(health.checks.filter(c => !c.ok).map(c => `${c.name}：${c.message}`).join('；'), true); }
      data().liveReplayConfig = { ...data().liveReplayConfig, enabled: value === true }; await store.save();
      return { enabled: enabled(data()) };
    },
    start() { if (timer) return; stopping = false; const check = () => { robot.kick(); tick().catch(() => console.error('[课程回放] 任务检查失败')); }; timer = setInterval(check, 30000); timer.unref?.(); check(); },
    async stop() { stopping = true; clearInterval(timer); timer = null; controller?.abort(); await running; await robot.idle(); } };
}
module.exports = Object.assign(createWorker(), {
  createWorker, summary, eligible, admitReplay, recordManualBackfill, backfillMissingManualJobs,
});
