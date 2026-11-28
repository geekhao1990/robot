const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {install}=require('../scripts/install-course-free-rotation.cjs');
function fixture(){
 const app=fs.mkdtempSync(path.join(os.tmpdir(),'course-rotation-test-'));
 for(const folder of ['src/routes','public/admin'])fs.mkdirSync(path.join(app,folder),{recursive:true});
 fs.writeFileSync(path.join(app,'src/index.js'),'// keep production\nliveTableSync.start();\nfunction shutdown(){liveTableSync.stop();}');
 fs.writeFileSync(path.join(app,'src/course-policy.js'),'module.exports={old:true};');
 for(const f of ['db.js','trading-date.js','live-course.js'])fs.writeFileSync(path.join(app,'src',f),'module.exports={};');
 fs.writeFileSync(path.join(app,'src/routes/admin.js'),'// dailyFreeTeacher ensureRotation');
 fs.writeFileSync(path.join(app,'public/admin/index.html'),"<p>每日轮换 · 今日${esc(n.dailyFreeTeacher || '待确定')}</p><p>keep</p>");
 return app;
}
test('targeted install preserves production edits and is idempotent',()=>{
 const app=fixture();install(app);install(app);
 const entry=fs.readFileSync(path.join(app,'src/index.js'),'utf8'),admin=fs.readFileSync(path.join(app,'public/admin/index.html'),'utf8');
 assert.match(entry,/keep production/);assert.equal(entry.split("require('./course-policy').start();").length,2);
 assert.equal(entry.split("require('./course-policy').stop();").length,2);
 assert.doesNotMatch(admin,/待确定/);assert.match(admin,/<p>keep<\/p>/);
 assert.equal(fs.readdirSync(app).filter(v=>v.startsWith('backup-')).length,1);
});
test('unsupported deployment stops before writing any code',()=>{
 const app=fixture(),file=path.join(app,'src/index.js'),before=fs.readFileSync(file,'utf8');
 fs.writeFileSync(path.join(app,'public/admin/index.html'),'unknown version');
 assert.throws(()=>install(app),/显示位置/);assert.equal(fs.readFileSync(file,'utf8'),before);
 assert.equal(fs.readdirSync(app).filter(v=>v.startsWith('backup-')).length,0);
});
