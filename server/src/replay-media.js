const fs = require('node:fs');
const dns = require('node:dns').promises;
const net = require('node:net');
const path = require('node:path');
const { run, ReplayError } = require('./replay-process');
const { getSourceCookie, isSourceLoginRequired, friendlySourceError, liveTableConfig } = require('./gold-finger-sync');
const { parseReplayLink } = require('./live-table-link');

const REPLAY_MEDIA_ORIGIN_BLOCKED = 'REPLAY_MEDIA_ORIGIN_BLOCKED';

function sourceConfig() {
  return liveTableConfig();
}
function blockedOriginError(value, detail = '') {
  let origin = '';
  try { origin = new URL(value).origin; } catch {}
  return new ReplayError(
    `视频地址不在服务器允许的来源中${origin ? `（${origin}）` : ''}或未通过安全校验${detail ? `：${detail}` : ''}，请核实 LIVE_REPLAY_MEDIA_ORIGINS`,
    true,
    REPLAY_MEDIA_ORIGIN_BLOCKED,
  );
}
function checkedUrl(value, base, allowed) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !allowed.has(url.origin)) {
    throw blockedOriginError(url.href);
  }
  return url;
}
function privateIpv4(hostname) {
  const parts = hostname.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}
function privateIpv6(hostname) {
  const value = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (value === '::' || value === '::1') return true;
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateIpv4(mapped[1]);
  return /^(?:fc|fd|fe8|fe9|fea|feb|ff)/i.test(value);
}
function privateHostname(hostname) {
  const value = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!value || value === 'localhost' || value.endsWith('.localhost') || value.endsWith('.local') || value.endsWith('.internal')) return true;
  const version = net.isIP(value);
  if (version === 4) return privateIpv4(value);
  if (version === 6) return privateIpv6(value);
  return false;
}
async function publicMediaOrigin(value, base) {
  let url;
  try { url = new URL(value, base); } catch { throw blockedOriginError(value, '地址格式无效'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw blockedOriginError(url.href, '仅允许无账号信息的 HTTP(S) 地址');
  }
  if (privateHostname(url.hostname)) throw blockedOriginError(url.href, '禁止访问服务器内部地址');
  if (!net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    let addresses;
    try {
      addresses = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true, verbatim: true });
    } catch (error) {
      throw blockedOriginError(url.href, `域名无法解析（${error.code || error.message}）`);
    }
    if (!addresses.length || addresses.some(item => privateHostname(item.address))) {
      throw blockedOriginError(url.href, '域名解析到服务器内部地址');
    }
  }
  return url.origin;
}
function decodeEmbedded(value) {
  return String(value)
    .replace(/\\+u002f/gi, '/')
    .replace(/\\+u003a/gi, ':')
    .replace(/\\+u003f/gi, '?')
    .replace(/\\+u003d/gi, '=')
    .replace(/\\+u0026/gi, '&')
    .replace(/\\+x2f/gi, '/')
    .replace(/\\+\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&#x2f;/gi, '/')
    .replace(/&#x26;/gi, '&');
}
function mediaUrls(html, page) {
  const text = decodeEmbedded(html);
  const values = [...text.matchAll(/(?:https?:\/\/|\/\/|\/|\.{1,2}\/)?[A-Za-z0-9_./~%?=&:@+-]+?\.m3u8(?:\?[^"'`<>\s\\]*)?/gi)]
    .map(match => match[0]);
  return [...new Set(values.flatMap(value => {
    try { return [new URL(value, page).href]; } catch { return []; }
  }))];
}
function mediaUrl(html, page) {
  const urls = mediaUrls(html, page);
  if (urls.length !== 1) {
    throw new ReplayError(`回放页包含${urls.length}个不同的M3U8地址`, true);
  }
  return urls[0];
}
function previewMediaUrl(value) {
  const url = new URL(value);
  return /(?:^|[/_.-])(?:preview|trailer|teaser|sample|advert|ad)(?:[/_.-]|$)/i.test(url.pathname);
}
function playerEndpoints(html, page) {
  const text = decodeEmbedded(html);
  const current = new URL(page);
  const values = [...text.matchAll(/(?:https?:\/\/|\/|\.{1,2}\/)[A-Za-z0-9_./~%?=&:@+#-]+/g)]
    .map(match => match[0]);
  return [...new Set(values.flatMap(value => {
    if (/\$\{|\bm3u8\b/i.test(value)) return [];
    let url;
    try { url = new URL(value, current); } catch { return []; }
    if (url.origin !== current.origin || url.href === current.href) return [];
    if (!/(?:play|player|video|stream|source|media|replay|record|room|vod)/i.test(url.pathname)) return [];
    if (/\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(url.pathname)) return [];
    return [url.href];
  }))];
}
function scriptUrls(html, page) {
  const current = new URL(page);
  return [...new Set([...decodeEmbedded(html).matchAll(/<script[^>]+src=["']([^"']+)["']/gi)]
    .flatMap(match => {
      try {
        const url = new URL(match[1], current);
        return url.origin === current.origin ? [url.href] : [];
      } catch { return []; }
    }))];
}
function generatedPlayerEndpoints(page) {
  const current = new URL(page);
  const room = current.searchParams.get('room');
  const rid = current.searchParams.get('rid');
  if (!(room && /^\d{1,16}$/.test(room)) && !(rid && /^[a-f0-9]{16}$/i.test(rid))) return [];
  const configured = String(process.env.LIVE_REPLAY_PLAYER_ENDPOINTS || '')
    .split(',').map(value => value.trim()).filter(Boolean);
  const templates = [
    ...configured,
    ...(rid ? ['/livetable/stream?rid={rid}'] : []),
    ...(room ? ['/livetable/stream?room={room}'] : []),
    '/livetable/get_play_url?room={room}',
    '/livetable/play_url?room={room}',
    '/livetable/play-url?room={room}',
    '/livetable/playinfo?room={room}',
    '/livetable/play_info?room={room}',
    '/livetable/player?room={room}',
    '/livetable/player/{room}',
    '/livetable/replay?room={room}',
    '/livetable/source?room={room}',
    '/livetable/video?room={room}',
    '/livetable/api/play?room={room}',
    '/livetable/api/player?room={room}',
  ];
  return [...new Set(templates.map(template => {
    try {
      const url = new URL(template.replaceAll('{room}', room || '').replaceAll('{rid}', rid || ''), current);
      return url.origin === current.origin && url.href !== current.href ? url.href : '';
    } catch { return ''; }
  }).filter(Boolean))];
}
function mediaErrors(urls, reasons) {
  const first = reasons.find(Boolean);
  const suffix = first ? `：${first.message}` : '';
  const blocked = reasons.length > 0 && reasons.every(error => error && error.blocked);
  return new ReplayError(`找到${urls.length}个M3U8地址，但播放列表均不可用${suffix}`, blocked);
}
async function resolvePlaylist(client, candidates) {
  const attempted = candidates.slice(0, 8);
  let best = null;
  const reasons = [];
  for (const candidate of attempted) {
    let current = candidate;
    try {
      for (let depth = 0; depth < 4; depth++) {
        const result = await client.get(current, { timeout: 15000 });
        const text = await textBody(result.response);
        if (client.allowMediaUrls) {
          const references = text.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
          await client.allowMediaUrls(references, result.url);
        }
        const parsed = playlist(text, result.url, client.allowed);
        if (parsed.variant) {
          current = parsed.variant;
          if (depth === 3) throw new ReplayError('播放列表嵌套过深', true);
          continue;
        }
        if (!best || parsed.duration > best.duration) best = { url: current, parsed, duration: parsed.duration };
        reasons.push(null);
        break;
      }
    } catch (error) {
      reasons.push(error);
    }
  }
  if (best) return best;
  throw mediaErrors(attempted, reasons);
}
function playlist(text, base, allowed) {
  const lines = text.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines[0] !== '#EXTM3U') throw new ReplayError('源站未返回有效播放列表', true);
  if (lines.some(s => /^#EXT-X-(?:SESSION-)?KEY:/.test(s) && !/METHOD=NONE(?:,|$)/.test(s))) {
    throw new ReplayError('回放存在加密保护，请使用提供方授权的下载接口', true);
  }
  if (lines.some(s => /^#EXT-X-(MAP|BYTERANGE|MEDIA):/.test(s))) throw new ReplayError('暂不支持分离音轨或分段 MP4，请使用完整 TS 回放源', true);
  if (lines.some(s => s.startsWith('#EXT-X-STREAM-INF:'))) {
    const index = lines.findIndex(s => s.startsWith('#EXT-X-STREAM-INF:'));
    if (!lines[index + 1] || lines[index + 1].startsWith('#')) throw new ReplayError('主播放列表无效', true);
    return { variant: checkedUrl(lines[index + 1], base, allowed).href };
  }
  if (!lines.includes('#EXT-X-ENDLIST')) throw new ReplayError('回放尚未完整结束，稍后重试');
  const segments = lines.filter(s => !s.startsWith('#')).map(s => checkedUrl(s, base, allowed).href);
  if (!segments.length || segments.length > 5000) throw new ReplayError('回放分片数量不在安全范围内', true);
  const duration = lines.filter(s => s.startsWith('#EXTINF:')).reduce((n, s) => n + Number(s.slice(8).split(',')[0]), 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new ReplayError('回放时长无效', true);
  return { segments, duration };
}
async function textBody(response, limit = 2 * 1024 * 1024) {
  let size = 0; const parts = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new ReplayError('源站页面超过安全大小限制', true);
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString('utf8');
}
async function session(signal, settings = sourceConfig()) {
  if (!settings.baseUrl || !settings.username || !settings.password) throw new ReplayError('课程源站账号配置不完整', true);
  const origin = new URL(settings.baseUrl).origin;
  const allowed = new Set([origin, ...(process.env.LIVE_REPLAY_MEDIA_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  const sourceCookie = async (rejectedCookie) => {
    try {
      return await getSourceCookie(settings, rejectedCookie);
    } catch (error) {
      throw new ReplayError(friendlySourceError(error.message), true);
    }
  };
  const allowMediaUrl = async (value, base) => {
    const url = new URL(value, base);
    if (!allowed.has(url.origin)) allowed.add(await publicMediaOrigin(url.href));
    return url;
  };
  const allowMediaUrls = async (values, base) => {
    const accepted = [];
    const rejected = [];
    for (const value of values) {
      try {
        const url = await allowMediaUrl(value, base);
        accepted.push(url.href);
      } catch (error) {
        rejected.push(error);
      }
    }
    return { accepted, rejected };
  };
  const get = async (value, { timeout = 120000 } = {}) => {
    let url = checkedUrl(value, origin, allowed);
    let authRetries = 0;
    for (let redirect = 0; redirect < 5;) {
      const cookie = url.origin === origin ? await sourceCookie() : undefined;
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        headers: cookie ? { Cookie: cookie } : {} });
      const location = response.headers.get('location');
      if (isSourceLoginRequired(response, url, origin)) {
        await response.body?.cancel();
        if (authRetries++) throw new ReplayError('课程源站登录已失效，自动重新登录后仍未恢复', true);
        await sourceCookie(cookie);
        continue;
      }
      if ([301,302,303,307,308].includes(response.status)) {
        await response.body?.cancel();
        if (!location) throw new ReplayError('视频重定向无效', true);
        const next = new URL(location, url);
        if (!allowed.has(next.origin)) await allowMediaUrl(next.href, url.href);
        url = checkedUrl(location, url, allowed);
        redirect += 1;
        continue;
      }
      if (!response.ok) { await response.body?.cancel(); throw new ReplayError(`课程源站请求失败（HTTP ${response.status}）`, [401,403].includes(response.status)); }
      return { response, url: url.href };
    }
    throw new ReplayError('视频重定向次数过多', true);
  };
  const cookieFor = async value => {
    const url = checkedUrl(value, origin, allowed);
    return url.origin === origin ? sourceCookie() : '';
  };
  return { get, allowed, origin, cookieFor, allowMediaUrl, allowMediaUrls };
}
async function discoverMediaUrls(client, html, page) {
  const documents = [String(html)];
  const scripts = scriptUrls(html, page).slice(0, 4);
  const scriptResults = await Promise.allSettled(scripts.map(async script => {
    try {
      const result = await client.get(script, { timeout: 10000 });
      return await textBody(result.response);
    } catch (_) {
      return '';
    }
  }));
  for (const result of scriptResults) {
    if (result.status === 'fulfilled' && result.value) documents.push(result.value);
  }
  const endpointUrls = documents.flatMap(document => playerEndpoints(document, page));
  for (const endpoint of [...new Set(endpointUrls)].slice(0, 8)) {
    try {
      const result = await client.get(endpoint, { timeout: 10000 });
      if (/\.m3u8(?:$|[?#])/i.test(result.url) || /application\/(?:vnd\.apple\.mpegurl|x-mpegurl)/i.test(result.response.headers.get('content-type') || '')) {
        await result.response.body?.cancel();
        return [result.url];
      }
      const urls = mediaUrls(await textBody(result.response), result.url).filter(url => !previewMediaUrl(url));
      if (urls.length) return urls;
    } catch (_) {}
  }
  const limited = [...new Set(generatedPlayerEndpoints(page))].slice(0, 12);
  for (let index = 0; index < limited.length; index += 4) {
    const results = await Promise.allSettled(limited.slice(index, index + 4).map(async endpoint => {
      try {
        const result = await client.get(endpoint, { timeout: 10000 });
        if (/\.m3u8(?:$|[?#])/i.test(result.url) || /application\/(?:vnd\.apple\.mpegurl|x-mpegurl)/i.test(result.response.headers.get('content-type') || '')) {
          await result.response.body?.cancel();
          return [result.url];
        }
        return mediaUrls(await textBody(result.response), result.url).filter(url => !previewMediaUrl(url));
      } catch (_) {
        return [];
      }
    }));
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.length) return result.value;
    }
  }
  return [];
}
function replayPage(room) {
  const link = parseReplayLink(room?.play);
  if (!link) throw new ReplayError('回放入口无效', true);
  return link.play;
}
async function download(room, dir, signal, progress, onPlaylistReady = () => {}) {
  const client = await session(signal);
  const page = await client.get(replayPage(room));
  const html = await textBody(page.response);
  let candidates = mediaUrls(html, page.url).filter(url => !previewMediaUrl(url));
  if (!candidates.length) candidates = await discoverMediaUrls(client, html, page.url);
  if (!candidates.length) {
    try {
      const cookie = await client.cookieFor(page.url);
      candidates = (await require('./replay-browser').discoverM3u8({
        url: page.url,
        cookie,
        signal,
      })).filter(url => !previewMediaUrl(url));
    } catch (error) {
      throw new ReplayError(`回放浏览器动态解析失败：${error.message}`, true);
    }
  }
  if (!candidates.length) {
    throw new ReplayError('回放页及播放器接口未返回M3U8地址，请核对源站播放器接口', true);
  }
  const permitted = await client.allowMediaUrls(candidates, page.url);
  if (!permitted.accepted.length) throw mediaErrors(candidates, permitted.rejected);
  candidates = permitted.accepted;
  const resolved = await resolvePlaylist(client, candidates);
  const parsed = resolved.parsed;
  await onPlaylistReady();
  const maxBytes = Number(process.env.LIVE_REPLAY_MAX_BYTES) || 8 * 1024 ** 3;
  let total = 0; const names = [];
  for (let i = 0; i < parsed.segments.length; i++) {
    signal.throwIfAborted();
    const free = fs.statfsSync(dir);
    if (free.bavail * free.bsize < 512 * 1024 ** 2 + total) throw new ReplayError('服务器磁盘空间不足，请清理后重试', true);
    const name = `${String(i).padStart(5, '0')}.ts`, file = path.join(dir, name);
    const { response } = await client.get(parsed.segments[i]);
    const handle = await fs.promises.open(file, 'w', 0o600);
    let size = 0;
    try {
      for await (const chunk of response.body) {
        size += chunk.length; total += chunk.length;
        if (size > 256 * 1024 ** 2 || total > maxBytes) throw new ReplayError('视频超过配置的大小限制', true);
        await handle.writeFile(chunk);
      }
    } finally { await handle.close(); }
    if (!size) throw new ReplayError('源站返回空视频分片');
    const signature = Buffer.alloc(377), input = await fs.promises.open(file, 'r');
    try {
      const { bytesRead } = await input.read(signature, 0, signature.length, 0);
      if (bytesRead < 377 || signature[0] !== 0x47 || signature[188] !== 0x47 || signature[376] !== 0x47) {
        throw new ReplayError('回放分片不是有效 TS 视频，未执行合并和上传', true);
      }
    } finally { await input.close(); }
    names.push(name);
    await progress({ percent: Math.floor((i + 1) / parsed.segments.length * 100), current: i + 1, total: parsed.segments.length });
  }
  fs.writeFileSync(path.join(dir, 'segments.txt'), names.map(n => `file '${n}'`).join('\n'));
  return parsed.duration;
}
async function merge(dir, destination, duration, signal) {
  await run(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe',
    '-f', 'concat', '-safe', '1', '-i', path.join(dir, 'segments.txt'), '-map', '0:v:0', '-map', '0:a?',
    '-c', 'copy', '-movflags', '+faststart', destination], { signal, timeout: 1800000 });
  const result = await run(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', destination], { signal });
  let actual;
  try { actual = Number(JSON.parse(result).format.duration); } catch { /* rejected below */ }
  if (!actual || Math.abs(actual - duration) > Math.max(10, duration * 0.02)) throw new ReplayError('合并后视频时长校验失败，未上传');
}
module.exports = {
  checkedUrl, mediaUrl, mediaUrls, playerEndpoints, generatedPlayerEndpoints,
  discoverMediaUrls, resolvePlaylist, playlist, session, replayPage, download, merge, sourceConfig,
  publicMediaOrigin, REPLAY_MEDIA_ORIGIN_BLOCKED,
};
