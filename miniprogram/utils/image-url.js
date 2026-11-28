const config = require('./config');

const THUMBNAIL_WIDTH = 480;

function thumbnailUrl(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  if (!input) return input;

  const baseUrl = String(config.baseUrl || '').replace(/\/+$/, '');
  if (input.includes('/uploads/thumbs/') || /-\d{3,4}\.jpg(?:[?#].*)?$/i.test(input)) {
    return baseUrl && input.startsWith('/') ? `${baseUrl}${input}` : input;
  }

  let pathname = input;
  if (baseUrl && pathname.startsWith(baseUrl + '/')) pathname = pathname.slice(baseUrl.length);

  const upload = /^\/uploads\/([^/?#]+\.(?:jpe?g|png|gif|webp))(?:[?#].*)?$/i.exec(pathname);
  if (upload) return `${baseUrl}/uploads/thumbs/${encodeURIComponent(upload[1])}-${THUMBNAIL_WIDTH}.jpg`;

  const courseCover = /^\/images\/course-cover\/([^/?#]+\.(?:jpe?g|png|gif|webp))(?:[?#].*)?$/i.exec(pathname);
  if (courseCover) {
    return `${baseUrl}/images/thumbs/course-cover/${encodeURIComponent(courseCover[1])}-${THUMBNAIL_WIDTH}.jpg`;
  }
  return input;
}

module.exports = { thumbnailUrl, THUMBNAIL_WIDTH };
