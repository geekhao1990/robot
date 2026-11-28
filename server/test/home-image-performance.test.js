const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('homepage cards render one lazy cover and no blur/duplicate image', () => {
  const wxml = read('../miniprogram/components/note-card/note-card.wxml');
  const wxss = read('../miniprogram/components/note-card/note-card.wxss');
  const covers = wxml.match(/class="cover"/g) || [];
  assert.equal(covers.length, 1);
  assert.doesNotMatch(wxml, /cover-bg/);
  assert.doesNotMatch(wxss, /filter:\s*blur/);
  assert.match(wxml, /class="cover"[\s\S]*?lazy-load/);
  assert.match(wxml, /class="avatar"[\s\S]*?lazy-load/);
  assert.match(wxml, /mode="aspectFill"/);
  assert.match(wxml, /binderror="onCoverError"/);
});

test('only app-upload URLs are rewritten to the 480px thumbnail path', () => {
  const source = read('../miniprogram/utils/image-url.js');
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require(id) {
      if (id === './config') return { baseUrl: 'https://app.nankaitechschool.com' };
      return require(id);
    },
  });
  const { thumbnailUrl } = module.exports;
  assert.equal(
    thumbnailUrl('https://app.nankaitechschool.com/uploads/up_1.jpg'),
    'https://app.nankaitechschool.com/uploads/thumbs/up_1.jpg-480.jpg',
  );
  assert.equal(
    thumbnailUrl('/uploads/up_2.webp?v=1'),
    'https://app.nankaitechschool.com/uploads/thumbs/up_2.webp-480.jpg',
  );
  assert.equal(
    thumbnailUrl('/images/course-cover/sunlaoshi.jpg'),
    'https://app.nankaitechschool.com/images/thumbs/course-cover/sunlaoshi.jpg-480.jpg',
  );
  assert.equal(
    thumbnailUrl('https://app.nankaitechschool.com/images/course-cover/sunlaoshi.jpg'),
    'https://app.nankaitechschool.com/images/thumbs/course-cover/sunlaoshi.jpg-480.jpg',
  );
  assert.equal(thumbnailUrl('https://example.com/photo.jpg'), 'https://example.com/photo.jpg');
});

test('course status uses component-safe teacher class and cover can fall back', () => {
  const status = read('../miniprogram/styles/course-status.wxss');
  const card = read('../miniprogram/components/note-card/note-card.js');
  assert.doesNotMatch(status, /\[[^\]]*(?:class|id)/);
  assert.match(status, /\.course-status\.teacher/);
  assert.match(card, /onCoverError/);
  assert.match(card, /originalCover/);
});

test('thumbnail route validates names and caps requested widths', () => {
  const thumbs = require('../src/image-thumbnail');
  assert.deepEqual(
    thumbs.parseThumbnailName('up_123.jpg-480.jpg'),
    { sourceName: 'up_123.jpg', width: 480 },
  );
  assert.equal(thumbs.parseThumbnailName('../secret.jpg-480.jpg'), null);
  assert.equal(thumbs.parseThumbnailName('up_123.jpg-9999.jpg'), null);
  assert.equal(thumbs.normalizeWidth(20), 160);
  assert.equal(thumbs.normalizeWidth(2000), 960);
});

test('upload server serves cached thumbnails while retaining normal upload originals', () => {
  const index = read('src/index.js');
  const upload = read('src/upload.js');
  assert.match(index, /serveThumbnail/);
  assert.match(index, /Cache-Control/);
  assert.match(upload, /warmThumbnail\(name, 480\)/);
});
