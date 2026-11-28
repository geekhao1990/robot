const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROUTE = "  router.get('/api/gold-finger/market', (ctx) => {\n    requireGoldAccess(ctx);\n    return require('../gold-market').read();\n  });\n\n";
function install(app, bundle = path.resolve(__dirname, '..')) {
  const publicFile = path.join(app, 'src/routes/public.js');
  let original = fs.readFileSync(publicFile, 'utf8');
  const hasGoldAccess = /function\s+requireGoldAccess\s*\(|(?:const|let|var)\s+requireGoldAccess\s*=\s*(?:async\s+)?\(\s*ctx\s*\)\s*=>/.test(original);
  if (!hasGoldAccess) throw Error('未找到原有金手指权限校验，停止安装');
  if (!fs.readFileSync(path.join(app, 'src/gold-finger-sync.js'), 'utf8').includes('fetchAuthenticatedJson')) throw Error('原有数据源版本不支持认证请求，停止安装');
  let updated = original;
  const entryFile=path.join(app,'src/index.js');
  let entry=fs.readFileSync(entryFile,'utf8');
  if(!entry.includes("require('./gold-market').start()")){
    if(!entry.includes('goldFingerSync.start();')||!entry.includes('goldFingerSync.stop();'))throw Error('未找到定时任务生命周期，停止安装');
    entry=entry.replace('goldFingerSync.start();',"goldFingerSync.start();\n      require('./gold-market').start();");
    entry=entry.replace('goldFingerSync.stop();',"goldFingerSync.stop();\n  await require('./gold-market').stop();");
  }
  if (!original.includes("'/api/gold-finger/market'")) {
    const anchor = "  router.get('/api/gold-finger/history',";
    if (!original.includes(anchor)) throw Error('未找到金手指历史接口，停止安装');
    updated = original.replace(anchor, ROUTE + anchor);
  }
  const changes = [
    {file:'src/index.js',code:entry},
    {file:'src/routes/public.js', code:updated},
    {file:'src/gold-market.js', code:fs.readFileSync(path.join(bundle,'src/gold-market.js'),'utf8')}
  ].map(item=>{
    new vm.Script(item.code,{filename:item.file});
    const target=path.join(app,item.file);
    return {...item,target,old:fs.existsSync(target)?fs.readFileSync(target,'utf8'):null};
  }).filter(item=>item.code!==item.old);
  if(!changes.length){console.log('独立金手指市场数据接口已是最新版本。');return;}
  const backup=fs.mkdtempSync(path.join(app,'backup-gold-market.'));
  for(const item of changes)if(item.old!==null){const saved=path.join(backup,item.file);fs.mkdirSync(path.dirname(saved),{recursive:true});fs.copyFileSync(item.target,saved);}
  try{for(const item of changes){fs.writeFileSync(item.target,item.code);fs.chmodSync(item.target,0o644);}}
  catch(error){for(const item of changes){if(item.old===null){if(fs.existsSync(item.target))fs.unlinkSync(item.target);}else fs.writeFileSync(item.target,item.old);}throw error;}
  console.log('金手指市场数据接口安装完成。备份：'+backup);
  console.log('保留原有笔记、数据库、授权、.env 及回放队列。当前视频任务结束后重启 robot-api。');
}
module.exports={install};
if(require.main===module)install('/www/wwwroot/app.nankaitechschool.com');
