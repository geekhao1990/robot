const { replayMatches } = require('./live-table-link');

// Beijing time, daily window. Existing in-flight work is never interrupted.
function inReplayWindow(now = Date.now()) {
  const date = new Date(now + 8 * 3600000);
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return minutes >= 900 || minutes <= 780;
}
function coursePriority(course) {
  const anchors = Array.isArray(course?.anchors) ? course.anchors : [];
  return anchors.some(name => /朱胜国|杨光松/.test(String(name))) ? 0 : 1;
}
function listedReplay(room) {
  return !!room && Number(room.status) === 3 && room.hasReplay === true && room.future !== true &&
    replayMatches(room);
}
function replayFallback(room, now = Date.now()) {
  if (!room || room.future === true) return false;
  if (!replayMatches(room)) return false;
  const start = String(room.startTime || '').match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/);
  if (!start) return false;
  const startsAt = Date.parse(`${start[1]}T${start[2]}:00+08:00`);
  const hours = Math.max(1, Math.min(72, Number(process.env.LIVE_REPLAY_FALLBACK_HOURS) || 12));
  return Number.isFinite(startsAt) && now >= startsAt + hours * 3600000;
}
module.exports = { inReplayWindow, coursePriority, listedReplay, replayFallback };
