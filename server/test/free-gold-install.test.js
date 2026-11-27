const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {install,FILES}=require('../scripts/install-free-gold-service.cjs');
test('free gold bundle validates all changed code and preserves private server files',()=>{
 const app=fs.mkdtempSync(path.join(os.tmpdir(),'free-gold-install-'));
 fs.cpSync(path.join(__dirname,'../src'),path.join(app,'src'),{recursive:true});
 fs.cpSync(path.join(__dirname,'../public'),path.join(app,'public'),{recursive:true});
 fs.writeFileSync(path.join(app,'public/admin/index.html'),'<html>before</html>');
 fs.writeFileSync(path.join(app,'.env'),'unchanged');
 install(app);
 for(const file of FILES)assert.equal(fs.readFileSync(path.join(app,file),'utf8'),fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
 const count=()=>fs.readdirSync(app).filter(x=>x.startsWith('backup-membership-link.')).length;
 assert.equal(count(),1);install(app);assert.equal(count(),1);assert.equal(fs.readFileSync(path.join(app,'.env'),'utf8'),'unchanged');
});
