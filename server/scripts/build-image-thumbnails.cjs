const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR, COURSE_COVER_DIR, buildThumbnail } = require('../src/image-thumbnail');

const limitArg = process.argv.find((value) => /^--limit=\d+$/.test(value));
const limit = limitArg ? Math.max(1, Number(limitArg.split('=')[1])) : 500;
const sources = [];
for (const [sourceType, dir] of [['upload', UPLOAD_DIR], ['courseCover', COURSE_COVER_DIR]]) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir)) {
    if (/^[A-Za-z0-9._-]+\.(?:jpe?g|png|gif|webp)$/i.test(name)) sources.push({ name, sourceType });
  }
}
const selected = sources.slice(0, limit);

let cursor = 0;
let built = 0;
let skipped = 0;
async function worker() {
  while (cursor < selected.length) {
    const item = selected[cursor++];
    const result = await buildThumbnail(item.name, 480, item.sourceType).catch(() => null);
    if (result) built += 1;
    else skipped += 1;
  }
}

Promise.all([worker(), worker()]).then(() => {
  console.log(`首页缩略图处理完成：生成/复用 ${built} 张，保留原图 ${skipped} 张`);
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
