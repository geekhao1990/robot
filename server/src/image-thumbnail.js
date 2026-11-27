// Homepage image thumbnails. Originals stay untouched; generated JPEGs are cached outside public/uploads.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '../public/uploads'));
const COURSE_COVER_DIR = path.resolve(process.env.COURSE_COVER_DIR || path.join(__dirname, '../public/images/course-cover'));
const THUMB_DIR = path.resolve(process.env.IMAGE_THUMB_DIR || path.join(__dirname, '../data/image-thumbnails'));
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 160;
const MAX_WIDTH = 960;
const BUILD_TIMEOUT_MS = 20 * 1000;
const BUILD_CONCURRENCY = 2;
const SOURCE_NAME = /^[A-Za-z0-9._-]+\.(?:jpe?g|png|gif|webp)$/i;
const THUMB_NAME = /^(.+\.(?:jpe?g|png|gif|webp))-(\d{3,4})\.jpg$/i;
const inFlight = new Map();
const buildQueue = [];
let activeBuilds = 0;
let ffmpegUnavailableUntil = 0;

function normalizeWidth(value) {
  const width = Number(value) || DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
}

const SOURCE_DIRS = {
  upload: UPLOAD_DIR,
  courseCover: COURSE_COVER_DIR,
};

function sourcePath(name, sourceType = 'upload') {
  const base = path.basename(String(name || ''));
  if (base !== name || !SOURCE_NAME.test(base)) return '';
  const dir = SOURCE_DIRS[sourceType];
  return dir ? path.join(dir, base) : '';
}

function thumbnailPath(name, width = DEFAULT_WIDTH, sourceType = 'upload') {
  const base = path.basename(String(name || ''));
  if (base !== name || !SOURCE_NAME.test(base)) return '';
  const namespace = sourceType === 'courseCover' ? 'course-cover-' : 'upload-';
  return path.join(THUMB_DIR, `${namespace}${base}-${normalizeWidth(width)}.jpg`);
}

function parseThumbnailName(value) {
  let name;
  try {
    name = decodeURIComponent(String(value || ''));
  } catch (_) {
    return null;
  }
  const match = THUMB_NAME.exec(name);
  const width = Number(match && match[2]);
  if (!match || !SOURCE_NAME.test(match[1]) || width < MIN_WIDTH || width > MAX_WIDTH) return null;
  return { sourceName: match[1], width };
}

function runWithSlot(task) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeBuilds += 1;
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      } finally {
        activeBuilds -= 1;
        const next = buildQueue.shift();
        if (next) next();
      }
    };
    if (activeBuilds < BUILD_CONCURRENCY) run();
    else buildQueue.push(run);
  });
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg thumbnail timeout'));
    }, BUILD_TIMEOUT_MS);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4096) stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT') ffmpegUnavailableUntil = Date.now() + 5 * 60 * 1000;
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      reject(new Error(stderr.trim() || `ffmpeg exited with ${code}`));
    });
  });
}

async function buildThumbnail(sourceName, requestedWidth = DEFAULT_WIDTH, sourceType = 'upload') {
  const source = sourcePath(sourceName, sourceType);
  const target = thumbnailPath(sourceName, requestedWidth, sourceType);
  if (!source || !target) throw new Error('invalid image name');

  const key = target;
  if (inFlight.has(key)) return inFlight.get(key);
  const work = runWithSlot(async () => {
    const sourceStat = await fs.promises.stat(source);
    const skipMarker = `${target}.skip`;
    try {
      const cached = await fs.promises.stat(target);
      if (cached.mtimeMs >= sourceStat.mtimeMs && cached.size > 0) return { path: target, optimized: true };
    } catch (_) {
      // Build the first thumbnail for this immutable upload name.
    }
    try {
      const skipped = await fs.promises.stat(skipMarker);
      if (skipped.mtimeMs >= sourceStat.mtimeMs) return null;
    } catch (_) {
      // No negative cache yet.
    }
    if (Date.now() < ffmpegUnavailableUntil) return null;

    await fs.promises.mkdir(THUMB_DIR, { recursive: true });
    const temp = `${target}.${process.pid}.${Date.now()}.tmp.jpg`;
    try {
      await runFfmpeg([
        '-nostdin', '-v', 'error', '-y',
        '-i', source,
        '-map_metadata', '-1',
        '-frames:v', '1',
        '-vf', `scale=${normalizeWidth(requestedWidth)}:-2:flags=lanczos`,
        '-q:v', '6',
        '-f', 'image2',
        temp,
      ]);
      const resultStat = await fs.promises.stat(temp);
      if (!resultStat.size || resultStat.size >= sourceStat.size) {
        await fs.promises.rm(temp, { force: true });
        await fs.promises.writeFile(skipMarker, String(sourceStat.mtimeMs));
        return null;
      }
      await fs.promises.rm(skipMarker, { force: true });
      await fs.promises.rename(temp, target);
      return { path: target, optimized: true };
    } catch (error) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      if (error.code !== 'ENOENT') console.warn(`[thumbnail] ${sourceName}: ${error.message}`);
      return null;
    }
  });
  inFlight.set(key, work);
  try {
    return await work;
  } finally {
    inFlight.delete(key);
  }
}

function warmThumbnail(sourceName, width = DEFAULT_WIDTH, sourceType = 'upload') {
  buildThumbnail(sourceName, width, sourceType).catch(() => {});
}

function sendImage(req, res, file, cacheControl = 'public, max-age=604800, immutable') {
  fs.readFile(file, (error, buffer) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const etag = `W/"${buffer.length.toString(16)}-${Math.floor(fs.statSync(file).mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': 'image/jpeg',
      'Content-Length': buffer.length,
      'Cache-Control': cacheControl,
      ETag: etag,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, headers);
    res.end(buffer);
  });
}

async function serveThumbnail(req, res, requestName, sourceType = 'upload') {
  const parsed = parseThumbnailName(requestName);
  if (!parsed) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }
  let output = null;
  try {
    output = await buildThumbnail(parsed.sourceName, parsed.width, sourceType);
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`[thumbnail] ${error.message}`);
  }
  if (output) return sendImage(req, res, output.path);

  const fallback = sourcePath(parsed.sourceName, sourceType);
  if (!fallback) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }
  fs.readFile(fallback, (error, buffer) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const ext = path.extname(fallback).toLowerCase();
    const type = { '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' }[ext] || 'image/jpeg';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': buffer.length,
      'Cache-Control': 'public, max-age=3600',
    });
    res.end(buffer);
  });
}

module.exports = {
  UPLOAD_DIR,
  COURSE_COVER_DIR,
  THUMB_DIR,
  normalizeWidth,
  parseThumbnailName,
  thumbnailPath,
  buildThumbnail,
  warmThumbnail,
  serveThumbnail,
};
