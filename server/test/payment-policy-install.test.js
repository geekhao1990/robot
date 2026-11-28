const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {install,FILES}=require('../scripts/install-payment-policy.cjs');
test('payment installer validates and is idempotent without touching data or env',()=>{
 const app=fs.mkdtempSync(path.join(os.tmpdir(),'payment-policy-test-'));
 fs.cpSync(path.join(__dirname,'../src'),path.join(app,'src'),{recursive:true});
 fs.mkdirSync(path.join(app,'public/admin'),{recursive:true});fs.mkdirSync(path.join(app,'public/web'),{recursive:true});
 fs.writeFileSync(path.join(app,'.env'),'test-private');fs.mkdirSync(path.join(app,'data'));fs.writeFileSync(path.join(app,'data/keep'),'untouched');
 install(app);assert(FILES.every(f=>fs.existsSync(path.join(app,f))));
 const count=()=>fs.readdirSync(app).filter(f=>f.startsWith('backup-payment')).length;
 assert.equal(count(),1);install(app);assert.equal(count(),1);
 assert.equal(fs.readFileSync(path.join(app,'.env'),'utf8'),'test-private');assert.equal(fs.readFileSync(path.join(app,'data/keep'),'utf8'),'untouched');
});
