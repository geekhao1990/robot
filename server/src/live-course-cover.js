const EXACT = Object.freeze({
  '朱胜国': 'zhulaoshi.jpg',
  '孙振学': 'sunlaoshi.jpg',
  '汪鹏': 'wanglaoshi.jpg',
  '徐一帆': 'xulaoshi.jpg',
  '杨光松': 'yanglaoshi.jpg',
  '沈云龙': 'shenghuilaoshi.jpg',
  '张群': 'zhanglaoshi.jpg',
  '盛栋': 'shengdonglaoshi.jpg',
  '盛卉': 'shenlaoshi.jpg',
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
  '沈': 'shenghuilaoshi.jpg',
  '张': 'zhanglaoshi.jpg',
  '盛': 'shengdonglaoshi.jpg',
  '贵': 'guilaoshi.jpg',
  '胡': 'zhonghaolaoshi.jpg',
});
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
  item.coverRatio = 540 / 960;
  return true;
}

module.exports = { teacherCoverPath, applyTeacherCover };
