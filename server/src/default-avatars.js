const PUBLIC_BASE = String(process.env.PUBLIC_BASE_URL || 'https://app.nankaitechschool.com').replace(/\/+$/, '');
const DAY_MS = 24 * 3600 * 1000;
const CHINA_OFFSET_MS = 8 * 3600 * 1000;

const DEFAULT_AVATAR_FILES = Object.freeze(
  Array.from({ length: 14 }, (_, index) => `login-day-${String(index + 1).padStart(2, '0')}.jpg`),
);
const DEFAULT_AVATARS = Object.freeze(
  DEFAULT_AVATAR_FILES.map(file => `${PUBLIC_BASE}/assets/avatars/${file}`),
);

function chinaDayNumber(now = Date.now()) {
  const date = new Date(Number(now) + CHINA_OFFSET_MS);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / DAY_MS);
}

function touchLoginAvatar(user, now = Date.now()) {
  if (!user) return false;
  const today = chinaDayNumber(now);
  const lastDay = Number(user.lastLoginDay);
  let streak = Number(user.loginStreak) || 0;
  let changed = false;
  if (lastDay === today) return false;
  streak = lastDay === today - 1 ? Math.min(14, streak + 1) : 1;
  if (user.lastLoginDay !== today) {
    user.lastLoginDay = today;
    changed = true;
  }
  if (user.lastLoginDate !== new Date(today * DAY_MS).toISOString().slice(0, 10)) {
    user.lastLoginDate = new Date(today * DAY_MS).toISOString().slice(0, 10);
    changed = true;
  }
  if (user.loginStreak !== streak) {
    user.loginStreak = streak;
    changed = true;
  }
  if (user.official !== true) {
    const avatar = DEFAULT_AVATARS[streak - 1];
    if (user.avatar !== avatar) {
      user.avatar = avatar;
      changed = true;
    }
  }
  return changed;
}

module.exports = {
  DEFAULT_AVATAR_FILES,
  DEFAULT_AVATARS,
  chinaDayNumber,
  touchLoginAvatar,
};
