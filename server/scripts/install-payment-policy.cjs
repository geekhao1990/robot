const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const FILES=[
 'src/course-policy.js','src/new-user-gold.js','src/dark-fund-trial.js','src/membership.js',
 'src/payment-orders.js','src/util.js','src/profile-signature.js','src/web-wechat-login.js','src/gold-market.js',
 'src/routes/public.js','src/routes/app.js','src/routes/dark-fund-payment.js','src/routes/admin.js',
 'public/admin/index.html','public/admin/tutorials.js','public/web/app.js','public/web/dark-funds.js'
];
function install(app,bundle=path.resolve(__dirname,'..')){
 app=fs.realpathSync(app);
 if(!fs.existsSync(path.join(app,'src/index.js')))throw Error('未找到服务目录，未修改文件');
 const entries=FILES.map(file=>{
  const code=fs.readFileSync(path.join(bundle,file),'utf8'),target=path.join(app,file);
  if(fs.existsSync(target)&&fs.lstatSync(target).isSymbolicLink())throw Error('目标文件为软链接，停止：'+file);
  const parent=fs.realpathSync(path.dirname(target));
  if(!parent.startsWith(app+path.sep))throw Error('目标目录越界：'+file);
  if(file.endsWith('.js')){
   new vm.Script(code,{filename:file});
   for(const match of code.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)){
    const relative=path.relative(bundle,path.resolve(bundle,path.dirname(file),match[1]));
    if(![relative,relative+'.js',path.join(relative,'index.js')].some(p=>FILES.includes(p.replaceAll('\\','/'))||fs.existsSync(path.join(app,p))))throw Error('缺少依赖：'+relative);
   }
  }
  if(file.endsWith('.html'))for(const match of code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(match[1].trim())new vm.Script(match[1],{filename:file});
  return {file,target,code,old:fs.existsSync(target)?fs.readFileSync(target):null};
 });
 if(!fs.readFileSync(path.join(app,'src/gold-finger-sync.js'),'utf8').includes('fetchAuthenticatedJson'))throw Error('金手指数据源版本过旧，停止安装');
 const changed=entries.filter(e=>!e.old||e.old.toString('utf8')!==e.code);
 if(!changed.length){console.log('付费规则代码已是最新版本');return;}
 const backup=fs.mkdtempSync(path.join(app,'backup-payment-policy.'));
 for(const e of changed)if(e.old){const dst=path.join(backup,e.file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,e.old);}
 try{for(const e of changed){fs.writeFileSync(e.target,e.code);fs.chmodSync(e.target,0o644);}}
 catch(error){for(const e of changed){if(e.old)fs.writeFileSync(e.target,e.old);else if(fs.existsSync(e.target))fs.unlinkSync(e.target);}throw error;}
 console.log('付费规则安装完成；备份：'+backup);
 console.log('数据库、.env、授权、上传记录未修改。请在视频任务空闲时重启 robot-api，并同步发布新版小程序。');
}
module.exports={install,FILES};
if(require.main===module)install('/www/wwwroot/app.nankaitechschool.com');
