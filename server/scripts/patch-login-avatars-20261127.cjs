const fs = require('fs');
const path = require('path');

const app = process.env.APP;
if (!app) throw new Error('缺少 APP');

function read(relative) {
  const file = path.join(app, relative);
  const source = fs.readFileSync(file, 'utf8');
  return {
    file,
    eol: source.includes('\r\n') ? '\r\n' : '\n',
    source: source.replace(/\r\n/g, '\n'),
  };
}

function write(entry, source) {
  if (source === entry.source) return false;
  fs.writeFileSync(entry.file, entry.eol === '\r\n' ? source.replace(/\n/g, '\r\n') : source);
  return true;
}

function replaceOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(`${label} 匹配数量为 ${count}`);
  return source.replace(before, () => after);
}

function patchRoutesApp() {
  const entry = read('src/routes/app.js');
  if (entry.source.includes('touchLoginAvatar')) {
    write(entry, entry.source);
    return;
  }
  let source = replaceOnce(
    entry.source,
    "const { setPassword, verifyPassword } = require('../user-password');\n",
    "const { setPassword, verifyPassword } = require('../user-password');\nconst { touchLoginAvatar } = require('../default-avatars');\n",
    'app 头像模块引用',
  );
  source = replaceOnce(
    source,
    "        name: b.name || '微信用户',\n        avatar: b.avatar || 'https://app.nankaitechschool.com/assets/avatars/author-68.jpg',\n",
    "        name: '微信用户',\n        avatar: '',\n",
    '新用户昵称头像',
  );
  source = replaceOnce(
    source,
    "      };\n      grantNewUserGold(user);\n",
    "      };\n      touchLoginAvatar(user);\n      grantNewUserGold(user);\n",
    '新用户登录天数',
  );
  source = replaceOnce(
    source,
    "      // 同步昵称头像\n      if (b.name) user.name = b.name;\n      if (b.avatar) user.avatar = b.avatar;\n",
    "      touchLoginAvatar(user);\n",
    '老用户昵称头像',
  );
  source = replaceOnce(
    source,
    "    if (ensureProfileSignature(u)) db.save();\n",
    "    const avatarChanged = touchLoginAvatar(u);\n    if (ensureProfileSignature(u) || avatarChanged) db.save();\n",
    '当前用户登录天数',
  );
  source = replaceOnce(
    source,
    "    const name = String(body.name || '').trim();\n    const avatar = String(body.avatar || '').trim();\n",
    '',
    '资料修改声明',
  );
  source = replaceOnce(
    source,
    "    if (!name) throw new HttpError(400, '昵称不能为空');\n    if (name.length > 24) throw new HttpError(400, '昵称最多24个字符');\n    if (!avatar) throw new HttpError(400, '请先选择头像');\n",
    '',
    '资料修改校验',
  );
  source = replaceOnce(
    source,
    "    user.name = name;\n    user.avatar = avatar;\n",
    '',
    '资料修改写入',
  );
  write(entry, source);
}

function patchWebWechat() {
  const entry = read('src/web-wechat-login.js');
  if (entry.source.includes('touchLoginAvatar')) {
    write(entry, entry.source);
    return;
  }
  let source = replaceOnce(
    entry.source,
    "const { ensureProfileSignature } = require('./profile-signature');\n",
    "const { ensureProfileSignature } = require('./profile-signature');\nconst { touchLoginAvatar } = require('./default-avatars');\n",
    'Web 头像模块引用',
  );
  source = replaceOnce(
    source,
    "    name: profile.nickname || '微信用户',\n    avatar: profile.headimgurl || 'https://app.nankaitechschool.com/assets/avatars/author-68.jpg',\n",
    "    name: '微信用户',\n    avatar: '',\n",
    'Web 新用户昵称头像',
  );
  source = replaceOnce(
    source,
    "  };\n  require('./new-user-gold').grantNewUserGold(user);\n",
    "  };\n  touchLoginAvatar(user);\n  require('./new-user-gold').grantNewUserGold(user);\n",
    'Web 新用户登录天数',
  );
  source = replaceOnce(
    source,
    "    if (profile.nickname) user.name = profile.nickname;\n    if (profile.headimgurl) user.avatar = profile.headimgurl;\n",
    "    touchLoginAvatar(user);\n",
    'Web 老用户昵称头像',
  );
  write(entry, source);
}

function patchUtil() {
  const entry = read('src/util.js');
  if (entry.source.includes('lastLoginDay, lastLoginDate, loginStreak')) return;
  const source = replaceOnce(
    entry.source,
    '    desc, profileDescCustomized, fans,\n',
    '    desc, profileDescCustomized, fans, lastLoginDay, lastLoginDate, loginStreak,\n',
    '公开用户字段',
  );
  write(entry, source);
}

function patchAdmin() {
  const entry = read('public/admin/index.html');
  if (entry.source.includes('onPickUserAvatar')) return;
  let source = replaceOnce(
    entry.source,
    'function editUser(id) {\n',
    "let _userAvatarDraft = '';\nfunction editUser(id) {\n",
    '后台头像状态',
  );
  source = replaceOnce(
    source,
    "  const u = id ? _users.find((x) => x.id === id) : {};\n  openModal(`${id ? '编辑' : '新增'}用户`, `\n    <div class=\"field\"><label>昵称</label><input id=\"u_name\" value=\"${esc(u.name)}\" /></div>\n",
    "  const u = id ? _users.find((x) => x.id === id) : {};\n  _userAvatarDraft = String(u.avatar || '');\n  openModal(`${id ? '编辑' : '新增'}用户`, `\n    <div class=\"field\"><label>昵称</label><input id=\"u_name\" value=\"${esc(u.name)}\" /></div>\n    <div class=\"field\"><label>头像</label><div class=\"avatar-picker\">\n      <img id=\"u_avatar_preview\" class=\"avatar-preview\" src=\"${esc(_userAvatarDraft)}\" />\n      <label class=\"avatar-upload-btn\">上传头像<input type=\"file\" accept=\"image/*\" style=\"display:none\" onchange=\"onPickUserAvatar(event)\" /></label>\n    </div></div>\n",
    '后台头像字段',
  );
  source = replaceOnce(
    source,
    "    const body = {\n      name: document.getElementById('u_name').value,\n      desc: document.getElementById('u_desc').value,\n",
    "    const body = {\n      name: document.getElementById('u_name').value,\n      avatar: _userAvatarDraft,\n      desc: document.getElementById('u_desc').value,\n",
    '后台头像保存',
  );
  source = replaceOnce(
    source,
    'function temporaryPasswordHtml(password) {\n',
    "async function onPickUserAvatar(event) {\n  const file = event.target.files && event.target.files[0];\n  if (!file) return;\n  try {\n    _userAvatarDraft = await uploadAdminImage(file);\n    const preview = document.getElementById('u_avatar_preview');\n    if (preview) preview.src = _userAvatarDraft;\n  } catch (error) {\n    showAdminToast(error.message || '头像上传失败', 'error');\n  } finally {\n    event.target.value = '';\n  }\n}\n\nfunction temporaryPasswordHtml(password) {\n",
    '后台头像上传处理',
  );
  write(entry, source);
}

function patchWebFallbacks() {
  for (const relative of ['public/web/app.js', 'public/saas/app.js']) {
    const entry = read(relative);
    const source = entry.source.replaceAll(
      '/assets/avatars/author-68.jpg',
      '/assets/avatars/login-day-01.jpg',
    );
    write(entry, source);
  }
}

function patchRetiredAvatarMigration() {
  const entry = read('src/db.js');
  if (entry.source.includes('hostedAuthorAvatarsV2')) return;
  let source = replaceOnce(
    entry.source,
    "const HOSTED_AVATAR_IDS = new Set(['1', '5', '11', '12', '15', '20', '33', '68']);\n\nfunction hostedAvatarUrl(value) {\n  const match = String(value || '').match(/^https:\\/\\/i\\.pravatar\\.cc\\/150\\?img=(\\d+)$/i);\n  if (!match || !HOSTED_AVATAR_IDS.has(match[1])) return String(value || '');\n  return `https://app.nankaitechschool.com/assets/avatars/author-${match[1]}.jpg`;\n}\n",
    "const HOSTED_AVATAR_IDS = new Set(['1', '5', '11', '12', '15', '20', '33']);\nconst RETIRED_AVATAR_PATTERN = /(?:\\/assets\\/avatars\\/author-68\\.jpg|https:\\/\\/i\\.pravatar\\.cc\\/150\\?img=68)$/i;\n\nfunction hostedAvatarUrl(value) {\n  const source = String(value || '');\n  if (RETIRED_AVATAR_PATTERN.test(source)) {\n    return 'https://app.nankaitechschool.com/assets/avatars/login-day-01.jpg';\n  }\n  const match = source.match(/^https:\\/\\/i\\.pravatar\\.cc\\/150\\?img=(\\d+)$/i);\n  if (!match || !HOSTED_AVATAR_IDS.has(match[1])) return source;\n  return `https://app.nankaitechschool.com/assets/avatars/author-${match[1]}.jpg`;\n}\n",
    '旧 AI 占位头像迁移',
  );
  source = replaceOnce(
    source,
    '  if (db.contentMigrations.hostedAuthorAvatarsV1 === true) return false;\n',
    '  if (db.contentMigrations.hostedAuthorAvatarsV2 === true) return false;\n',
    '头像迁移版本',
  );
  source = replaceOnce(
    source,
    '  db.contentMigrations.hostedAuthorAvatarsV1 = true;\n',
    '  db.contentMigrations.hostedAuthorAvatarsV1 = true;\n  db.contentMigrations.hostedAuthorAvatarsV2 = true;\n',
    '头像迁移完成标记',
  );
  write(entry, source);
}

patchRoutesApp();
patchWebWechat();
patchUtil();
patchAdmin();
patchWebFallbacks();
patchRetiredAvatarMigration();
console.log('登录头像代码补丁完成');
