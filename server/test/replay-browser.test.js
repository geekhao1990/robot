const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const {
  browserPath,
  cookiePairs,
  mediaCandidate,
  screenshotHtml,
  discoverM3u8,
} = require('../src/replay-browser');

test('browser fallback parses cookies and recognizes HLS network responses', () => {
  assert.deepEqual(cookiePairs('session=abc; theme=dark'), [
    { name: 'session', value: 'abc' },
    { name: 'theme', value: 'dark' },
  ]);
  assert.equal(mediaCandidate('https://media.example/replay.m3u8?token=1'), true);
  assert.equal(mediaCandidate('https://media.example/replay', 'application/vnd.apple.mpegurl'), true);
  assert.equal(mediaCandidate('https://media.example/replay.mp4'), false);
});

test('headless browser captures an M3U8 requested after page JavaScript runs', {
  skip: !browserPath() && 'Chromium is not installed',
  timeout: 30000,
}, async t => {
  let origin;
  let frameOrigin;
  const frameServer = http.createServer((request, response) => {
    if (request.url === '/frame') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><video controls></video><script>
        setTimeout(() => fetch('/api/player')
          .then(response => response.json())
          .then(data => fetch(data.url)), 300);
      </script>`);
      return;
    }
    if (request.url === '/api/player') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ url: `${frameOrigin}/dynamic.m3u8?token=test` }));
      return;
    }
    if (request.url.startsWith('/dynamic.m3u8')) {
      response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      response.end('#EXTM3U\n#EXTINF:1,\n1.ts\n#EXT-X-ENDLIST');
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise(resolve => frameServer.listen(0, '127.0.0.1', resolve));
  t.after(() => frameServer.close());
  frameOrigin = `http://127.0.0.1:${frameServer.address().port}`;

  const server = http.createServer((request, response) => {
    if (request.url === '/play') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><iframe src="${frameOrigin}/frame"></iframe>`);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  origin = `http://127.0.0.1:${server.address().port}`;

  const urls = await discoverM3u8({
    url: `${origin}/play`,
    cookie: 'session=test',
    timeout: 10000,
  });
  assert.deepEqual(urls, [`${frameOrigin}/dynamic.m3u8?token=test`]);
});

test('headless browser renders the gold share HTML as a 1080x1600 PNG', {
  skip: !browserPath() && 'Chromium is not installed',
  timeout: 30000,
}, async t => {
  const output = path.join(require('node:os').tmpdir(), `gold-render-${process.pid}-${Date.now()}.png`);
  t.after(() => require('node:fs').rmSync(output, { force: true }));
  await screenshotHtml({
    html: '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;width:1080px;height:1600px;background:#fff;font-family:"Microsoft YaHei",sans-serif}.title{padding:80px;font-size:64px;color:#1d2736}</style><div class="title">金手指阴阳谱</div>',
    output,
    width: 1080,
    height: 1600,
    timeout: 15000,
  });
  const bytes = require('node:fs').readFileSync(output);
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(bytes.readUInt32BE(16), 1080);
  assert.equal(bytes.readUInt32BE(20), 1600);
});
