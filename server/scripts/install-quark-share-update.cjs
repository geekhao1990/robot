const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const app = '/www/wwwroot/app.nankaitechschool.com';
const bundle = path.resolve(__dirname, '..');
const python = '/opt/live-replay-quarkpan-test/venv/bin/python';
const files = ['src/live-replay.js', 'src/replay-filename.js', 'src/replay-schedule.js', 'scripts/quarkpan-replay.py'];
for (const file of ['src/replay-quark.js', 'src/replay-media.js', 'scripts/quarkpan_resume.py', 'scripts/quarkpan_hash.py']) {
  if (!fs.existsSync(path.join(app, file))) throw new Error('缺少现有模块：' + file + '；未安装');
}
for (const file of files) {
  const source = fs.readFileSync(path.join(bundle, file), 'utf8');
  if (file.endsWith('.js')) new vm.Script(source, { filename: file });
  else execFileSync(python, ['-c', 'import ast,sys; ast.parse(open(sys.argv[1],encoding="utf-8").read())', path.join(bundle, file)]);
}
const backup = fs.mkdtempSync(path.join(app, 'backup-quark-share-update.'));
const original = new Map();
for (const file of files) {
  const target = path.join(app, file);
  if (fs.existsSync(target)) {
    original.set(file, fs.readFileSync(target));
    const saved = path.join(backup, file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(target, saved);
  }
}
try {
  for (const file of files) {
    const target = path.join(app, file);
    fs.writeFileSync(target, fs.readFileSync(path.join(bundle, file)), { mode: 0o644 });
    fs.chmodSync(target, 0o644);
  }
} catch (error) {
  for (const [file, bytes] of original) fs.writeFileSync(path.join(app, file), bytes);
  throw error;
}
console.log('中文文件名与分享字段检查已安装。备份：' + backup);
console.log('未修改笔记、授权、上传记录，未重启。请等待当前上传完成再重启 robot-api。');
console.log('口令仍待核实上游返回，本次没有伪造或生成任何口令。');
