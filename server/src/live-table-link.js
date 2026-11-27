function parseReplayLink(value, base = 'http://livetable.local') {
  let url;
  try { url = new URL(String(value || ''), base); } catch (_) { return null; }
  if (url.username || url.password || url.hash || url.pathname !== '/livetable/play') return null;
  const entries = [...url.searchParams.entries()];
  if (entries.length !== 1) return null;
  const [key, token] = entries[0];
  if (key === 'rid' && /^[a-f0-9]{16}$/i.test(token)) {
    return { rid: token.toLowerCase(), room: '', play: `/livetable/play?rid=${token.toLowerCase()}`, url };
  }
  if (key === 'room' && /^\d{1,16}$/.test(token)) {
    return { rid: '', room: token, play: `/livetable/play?room=${token}`, url };
  }
  return null;
}

function replayMatches(room) {
  const link = parseReplayLink(room?.play);
  if (!link) return false;
  if (link.rid) return room.rid === link.rid;
  return String(room.roomId || room.room) === link.room;
}

function replayToken(room) {
  return String(room?.rid || parseReplayLink(room?.play)?.rid || room?.room || '');
}

function validPoster(poster, link) {
  if (!poster) return true;
  let url;
  try { url = new URL(String(poster), 'http://livetable.local'); } catch (_) { return false; }
  if (url.username || url.password || url.hash) return false;
  if (link?.rid && url.pathname === '/livetable/poster') {
    const entries = [...url.searchParams.entries()];
    return entries.length === 1 && entries[0][0] === 'rid' && entries[0][1] === link.rid;
  }
  return Boolean(link?.room && /^\/livetable\/posters\/\d+\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname));
}

module.exports = { parseReplayLink, replayMatches, replayToken, validPoster };
