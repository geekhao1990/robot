const path = require('node:path');
const { ReplayError } = require('./replay-process');

function courseFileName(note) {
  const title = String(note?.title || '').normalize('NFC').trim() || '课程回放';
  const stem = title.replace(/\.mp4$/i, '').replace(/:/g, '：')
    .replace(/[<>"/\\|?*\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  let result = '';
  for (const char of stem || '课程回放') {
    if (Buffer.byteLength(result + char, 'utf8') > 180) break;
    result += char;
  }
  return result.trimEnd() + '.mp4';
}

function jobFileName(job) {
  const name = job.mediaFileName || `course-${job.room}.mp4`;
  if (typeof name !== 'string' || path.basename(name) !== name || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name)
      || name.startsWith('.') || !name.endsWith('.mp4') || Buffer.byteLength(name, 'utf8') > 240) {
    throw new ReplayError('课程视频文件名无效，请核对任务记录', true);
  }
  return name;
}
module.exports = { courseFileName, jobFileName };
