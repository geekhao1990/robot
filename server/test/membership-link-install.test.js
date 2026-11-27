const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { install, FILES } = require('../scripts/install-membership-link.cjs');
test('membership installer checks syntax, backs up changed files, preserves private data and is idempotent', () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'membership-link-test-'));
  fs.cpSync(path.join(__dirname, '../src'), path.join(app, 'src'), { recursive: true });
  fs.mkdirSync(path.join(app, 'public/admin'), { recursive: true });
  fs.writeFileSync(path.join(app, 'public/admin/index.html'), '<html>old admin</html>');
  fs.writeFileSync(path.join(app, '.env'), 'private');
  fs.mkdirSync(path.join(app, 'data')); fs.writeFileSync(path.join(app, 'data/db.json'), '{"unchanged":true}');
  install(app);
  const backups = () => fs.readdirSync(app).filter(x => x.startsWith('backup-membership-link.'));
  assert.equal(backups().length, 1);
  assert.equal(fs.readFileSync(path.join(app, backups()[0], 'public/admin/index.html'), 'utf8'), '<html>old admin</html>');
  for (const file of FILES) assert.equal(fs.readFileSync(path.join(app, file), 'utf8'), fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  install(app); assert.equal(backups().length, 1);
  assert.equal(fs.readFileSync(path.join(app, '.env'), 'utf8'), 'private');
  assert.equal(fs.readFileSync(path.join(app, 'data/db.json'), 'utf8'), '{"unchanged":true}');
});
