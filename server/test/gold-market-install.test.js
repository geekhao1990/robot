const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {install}=require('../scripts/install-gold-market.cjs');
function entry(app){fs.writeFileSync(path.join(app,'src/index.js'), 'goldFingerSync.start();\nasync function shutdown(){goldFingerSync.stop();}');}
test('targeted installer preserves unrelated production routes and is idempotent',()=>{
  const app=fs.mkdtempSync(path.join(os.tmpdir(),'gold-market-test-'));
  fs.mkdirSync(path.join(app,'src/routes'),{recursive:true});
  entry(app);
  fs.writeFileSync(path.join(app,'src/gold-finger-sync.js'),'exports.fetchAuthenticatedJson = ()=>{};');
  const route="function requireGoldAccess(ctx) {}\n// production-only\nrouter.get('/keep',()=>42);\n  router.get('/api/gold-finger/history',()=>{});";
  fs.writeFileSync(path.join(app,'src/routes/public.js'),route);
  install(app);
  const first=fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8');
  assert.ok(first.includes('// production-only'));assert.ok(first.includes("router.get('/keep',()=>42)"));
  assert.ok(first.includes('requireGoldAccess(ctx);'));install(app);
  assert.equal(fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8'),first);
  assert.equal(fs.readdirSync(app).filter(f=>f.startsWith('backup-')).length,1);
  const lifecycle=fs.readFileSync(path.join(app,'src/index.js'),'utf8');
  assert.equal(lifecycle.split("require('./gold-market').start()").length,2);
  assert.equal(lifecycle.split("require('./gold-market').stop()").length,2);
});

test('accepts actual arrow-function access guard without replacing it',()=>{
  const app=fs.mkdtempSync(path.join(os.tmpdir(),'gold-market-arrow-test-'));
  fs.mkdirSync(path.join(app,'src/routes'),{recursive:true});
  entry(app);
  fs.writeFileSync(path.join(app,'src/gold-finger-sync.js'),'exports.fetchAuthenticatedJson = ()=>{};');
  const guard="const requireGoldAccess = (ctx) => { if (!ctx.user) throw Error('denied'); return ctx.user; };";
  fs.writeFileSync(path.join(app,'src/routes/public.js'),guard+"\n  router.get('/api/gold-finger/history',()=>{});");
  install(app);
  const first=fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8');
  assert(first.startsWith(guard));
  assert.match(first,/router.get\('\/api\/gold-finger\/market', \(ctx\) => \{\s+requireGoldAccess\(ctx\);/);
  install(app);
  assert.equal(fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8'),first);
});

test('current production-shaped route installs idempotently; absent guard stops before any writes',()=>{
  const app=fs.mkdtempSync(path.join(os.tmpdir(),'gold-market-real-test-'));
  fs.mkdirSync(path.join(app,'src/routes'),{recursive:true});
  entry(app);
  fs.writeFileSync(path.join(app,'src/gold-finger-sync.js'),'exports.fetchAuthenticatedJson = ()=>{};');
  const actual=fs.readFileSync(path.join(__dirname,'../src/routes/public.js'),'utf8');
  fs.writeFileSync(path.join(app,'src/routes/public.js'),actual);
  install(app);install(app);
  assert.equal(fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8'),actual);
  const bad="router.get('/api/gold-finger/history',()=>{});";
  fs.writeFileSync(path.join(app,'src/routes/public.js'),bad);
  const before=fs.readdirSync(app),market=fs.readFileSync(path.join(app,'src/gold-market.js'),'utf8');
  assert.throws(()=>install(app),/未找到原有金手指权限校验/);
  assert.equal(fs.readFileSync(path.join(app,'src/routes/public.js'),'utf8'),bad);
  assert.equal(fs.readFileSync(path.join(app,'src/gold-market.js'),'utf8'),market);
  assert.deepEqual(fs.readdirSync(app),before);
});
