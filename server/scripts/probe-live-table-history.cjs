const path = require('path');

const app = path.resolve(process.argv[2] || '/www/wwwroot/app.nankaitechschool.com');
const auth = require(path.join(app, 'src', 'gold-finger-sync.js'));
const requestedDate = String(process.argv[3] || '2026-11-19');
const compactDate = requestedDate.replace(/-/g, '');

function payloadItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.list)) return payload.list;
  return [];
}

function summarize(payload) {
  const items = payloadItems(payload);
  const dates = [...new Set(items.map((item) => String(item?.start_time || '').slice(0, 10)).filter(Boolean))].sort();
  return {
    count: items.length,
    dates,
    rooms: items.slice(0, 5).map((item) => String(item?.room_id || '')),
    keys: payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload).slice(0, 20) : [],
  };
}

async function main() {
  const endpoints = [
    '/livetable/data',
    `/livetable/data?date=${encodeURIComponent(requestedDate)}`,
    `/livetable/data?date=${compactDate}`,
    `/livetable/data?start_date=${encodeURIComponent(requestedDate)}&end_date=${encodeURIComponent(requestedDate)}`,
    `/livetable/data?start=${encodeURIComponent(requestedDate)}&end=${encodeURIComponent(requestedDate)}`,
    `/livetable/data?day=${encodeURIComponent(requestedDate)}`,
    '/livetable/data?limit=100',
    '/livetable/data?page=2',
    '/livetable/data?page=2&limit=100',
    '/livetable/data?offset=3&limit=100',
    '/livetable/data?offset=15&limit=100',
    `/livetable/data?before=${encodeURIComponent(`${requestedDate} 23:59`)}`,
    `/livetable/data?after=${encodeURIComponent(`${requestedDate} 00:00`)}`,
  ];

  for (const endpoint of endpoints) {
    try {
      const summary = summarize(await auth.fetchAuthenticatedJson(endpoint));
      console.log(JSON.stringify({ endpoint, ok: true, ...summary }));
    } catch (error) {
      console.log(JSON.stringify({ endpoint, ok: false, error: error.message }));
    }
  }

  try {
    const response = await auth.fetchAuthenticatedResponse('/livetable');
    const html = await response.text();
    const routes = [...new Set([...html.matchAll(/["'`](\/livetable(?:\/data)?[^"'`<>\s]*)/g)].map((match) => match[1]))];
    const scripts = [...new Set([...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((match) => match[1]))];
    console.log(JSON.stringify({ page: '/livetable', length: html.length, routes, scripts }));
    for (const script of scripts.slice(0, 20)) {
      try {
        const source = await (await auth.fetchAuthenticatedResponse(new URL(script, process.env.LIVETABLE_SOURCE_URL || process.env.GOLD_FINGER_SOURCE_URL).href)).text();
        const found = [...new Set([...source.matchAll(/["'`](\/livetable(?:\/data)?[^"'`<>\s]*)/g)].map((match) => match[1]))];
        console.log(JSON.stringify({ script, length: source.length, routes: found.slice(0, 100) }));
      } catch (error) {
        console.log(JSON.stringify({ script, ok: false, error: error.message }));
      }
    }
  } catch (error) {
    console.log(JSON.stringify({ page: '/livetable', ok: false, error: error.message }));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
