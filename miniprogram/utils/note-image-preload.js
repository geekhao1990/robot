const cache = new Map();
const pending = new Set();
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_LIMIT = 24;
const MAX_ACTIVE = 3;

function usesNoteImagePreload(note) {
  return !!note && (['gold', 'dark'].includes(note.type)
    || ['金手指', '暗盘', '同花暗盘', '资金流向'].includes(note.category)
    || String(note.id || '').startsWith('dark_')
    || (Array.isArray(note.tags) && note.tags.includes('暗盘资金')));
}

function cachedNoteImage(url) {
  const item = cache.get(url);
  if (!item) return url;
  if (item.expiresAt > Date.now()) return item.path;
  cache.delete(url);
  return url;
}

function forgetNoteImage(url) {
  cache.delete(url);
}

function preloadNoteImages(note) {
  if (!usesNoteImagePreload(note) || typeof wx === 'undefined' || typeof wx.getImageInfo !== 'function') return;
  const urls = Array.isArray(note.images) ? note.images.filter(Boolean).slice(0, 2) : [];
  for (const url of urls) {
    if (pending.size >= MAX_ACTIVE) return;
    if (!/^https?:\/\//i.test(url) || cachedNoteImage(url) !== url || pending.has(url)) continue;
    pending.add(url);
    wx.getImageInfo({
      src: url,
      success({ path }) {
        if (!path || path === url) return;
        cache.set(url, { path, expiresAt: Date.now() + CACHE_TTL_MS });
        if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      },
      complete() { pending.delete(url); },
    });
  }
}

module.exports = { usesNoteImagePreload, preloadNoteImages, cachedNoteImage, forgetNoteImage };
