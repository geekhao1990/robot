const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIX = 'enc:v1:';
const SECRET_KEYS = [
  'darkFundClosePassword',
  'goldFingerSourcePassword',
  'liveCourseSourcePassword',
];
let cachedKey;

function secretKeyFile() {
  return path.resolve(process.env.APP_SECRET_KEY_FILE || path.join(__dirname, '../data/app-secrets.key'));
}

function encryptionKey() {
  if (cachedKey) return cachedKey;
  const configured = String(process.env.APP_ENCRYPTION_KEY || '').trim();
  if (configured) {
    cachedKey = crypto.createHash('sha256').update(configured).digest();
    return cachedKey;
  }
  const file = secretKeyFile();
  try {
    const saved = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (saved.length !== 32) throw new Error('密钥文件长度不正确');
    cachedKey = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const created = crypto.randomBytes(32);
    fs.writeFileSync(file, created.toString('base64'), { flag: 'wx', mode: 0o600 });
    fs.chmodSync(file, 0o600);
    cachedKey = created;
  }
  return cachedKey;
}

function isEncryptedSecret(value) {
  return String(value || '').startsWith(PREFIX);
}

function encryptSecret(value, context = '') {
  const plain = String(value || '');
  if (!plain || isEncryptedSecret(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(String(context)));
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function decryptSecret(value, context = '') {
  const stored = String(value || '');
  if (!stored || !isEncryptedSecret(stored)) return stored;
  const payload = Buffer.from(stored.slice(PREFIX.length), 'base64');
  if (payload.length < 29) throw new Error('加密密码格式损坏');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAAD(Buffer.from(String(context)));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function migrateSettingsSecrets(data) {
  if (!data || !data.settings || typeof data.settings !== 'object') return false;
  let changed = false;
  for (const key of SECRET_KEYS) {
    const value = data.settings[key];
    if (!value || isEncryptedSecret(value)) continue;
    decryptSecret(value, key);
    data.settings[key] = encryptSecret(value, key);
    changed = true;
  }
  return changed;
}

module.exports = {
  SECRET_KEYS,
  isEncryptedSecret,
  encryptSecret,
  decryptSecret,
  migrateSettingsSecrets,
};
