const EXACT = Object.freeze({
  '朱胜国': 'zhulaoshi.jpg',
  '孙振学': 'sunlaoshi.jpg',
  '汪鹏': 'wanglaoshi.jpg',
  '徐一帆': 'xulaoshi.jpg',
  '杨光松': 'yanglaoshi.jpg',
  '沈云龙': 'shenyunlong.jpg',
  '张群': 'zhanglaoshi.jpg',
  '盛栋': 'shengdonglaoshi.jpg',
  '盛卉': 'shenghuilaoshi.jpg',
  '贵云平': 'guilaoshi.jpg',
  '胡亚伟': 'yaweilaoshi.jpg',
  '张庆国': 'qingguolaoshi.jpg',
  '胡中浩': 'zhonghaolaoshi.jpg',
});
const SURNAME = Object.freeze({
  '朱': 'zhulaoshi.jpg',
  '孙': 'sunlaoshi.jpg',
  '汪': 'wanglaoshi.jpg',
  '徐': 'xulaoshi.jpg',
  '杨': 'yanglaoshi.jpg',
  '沈': 'shenyunlong.jpg',
  '张': 'zhanglaoshi.jpg',
  '盛': 'shengdonglaoshi.jpg',
  '贵': 'guilaoshi.jpg',
  '胡': 'zhonghaolaoshi.jpg',
});
const LEGACY_COVER_FILES = Object.freeze({
  'shenlaoshi.jpg': 'shenyunlong.jpg',
});
const COVER_RATIO = 540 / 960;
const PUBLIC_BASE = String(process.env.PUBLIC_BASE_URL || 'https://app.nankaitechschool.com').replace(/\/+$/, '');
const coverUrl = file => `${PUBLIC_BASE}/images/course-cover/${file}`;

function teacherCoverPath(item) {
  const anchors = (Array.isArray(item?.anchors) ? item.anchors : [])
    .map(name => String(name || '').trim())
    .filter(Boolean);
  if (anchors.some(name => name.startsWith('朱')) && /策略会/.test(String(item?.title || ''))) {
    return coverUrl('zhulaoshi-strategy.jpg');
  }
  for (const name of anchors) {
    if (EXACT[name]) return coverUrl(EXACT[name]);
  }
  for (const name of anchors) {
    const surname = ['欧阳', '司马', '上官', '诸葛', '司徒', '夏侯', '皇甫', '尉迟']
      .find(value => name.startsWith(value)) || Array.from(name)[0];
    if (SURNAME[surname]) return coverUrl(SURNAME[surname]);
  }
  return '';
}

function applyTeacherCover(item) {
  const cover = teacherCoverPath(item);
  if (!cover) return false;
  item.cover = cover;
  item.coverRatio = COVER_RATIO;
  return true;
}

function upgradeLegacyTeacherCover(value) {
  return String(value || '').replace(/\/([^/?#]+)(?=([?#]|$))/, (match, filename) => {
    const current = LEGACY_COVER_FILES[filename.toLowerCase()];
    return current ? `/${current}` : match;
  });
}

function applyTeacherCoversToExisting(data) {
  let changed = false;
  for (const note of data?.notes || []) {
    if (note.type !== 'live' && !Array.isArray(note.liveAnchors)) continue;
    const cover = teacherCoverPath({ anchors: note.liveAnchors || [], title: note.title || '' })
      || upgradeLegacyTeacherCover(note.cover || (note.images && note.images[0]));
    if (!cover) continue;
    if (note.cover !== cover || note.coverRatio !== COVER_RATIO
        || !Array.isArray(note.images) || note.images[0] !== cover) {
      note.cover = cover;
      note.images = [cover];
      note.coverRatio = COVER_RATIO;
      changed = true;
    }
  }
  for (const room of Object.values(data?.liveTableRooms || {})) {
    const cover = teacherCoverPath(room) || upgradeLegacyTeacherCover(room.cover);
    if (!cover) continue;
    if (room.cover !== cover || room.coverRatio !== COVER_RATIO) {
      room.cover = cover;
      room.coverRatio = COVER_RATIO;
      changed = true;
    }
  }
  return changed;
}

module.exports = {
  teacherCoverPath,
  applyTeacherCover,
  upgradeLegacyTeacherCover,
  applyTeacherCoversToExisting,
};
