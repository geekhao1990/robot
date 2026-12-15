const fs = require('node:fs');
const path = require('node:path');
const {fork} = require('node:child_process');
const {randomUUID,createHash} = require('node:crypto');
const {HttpError} = require('./router');
const auth = require('./auth');
const db = require('./db');
const {validate} = require('./sentiment-summary');
const {avatar,change} = require('./sentiment-render');
const templates = ['classic','cyber','tabloid','game'];
const folder = path.resolve(__dirname,'../public/uploads/sentiment');
const ttl = 86400000;
const day = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const limit = () => Math.max(1,parseInt(process.env.SENTIMENT_DAILY_LIMIT,10)||3);
const state = () => db.get().sentimentStudio ||= {archive:[],usage:{}};
function current(id) {
  const s = state();
  const p = s.archive.find(v=>v.id===s.active);
  if (!p || id!==p.id) throw new HttpError(409,'数据已更新或撤回，请刷新');
  return p;
}
function merge(p,body) {
  if (!templates.includes(body.template) || !Array.isArray(body.rows) || !body.rows.length ||
      body.rows.length>p.data.rows.length || Object.keys(body).some(k=>!['id','template','rows'].includes(k)))
    throw new HttpError(400,'请选择模板并至少保留一人');
  const changes = [];
  let last = -1;
  const rows = body.rows.map(item=>{
    const i = item?.id;
    if (!Number.isInteger(i) || i<=last || !p.data.rows[i] || Object.keys(item).some(k=>!['id','comment'].includes(k)))
      throw new HttpError(400,'只能删除整行或修改吐槽');
    last = i;
    const row = p.data.rows[i];
    if (item.comment===undefined || item.comment===row.mentalState) return row;
    if (typeof item.comment!=='string' || item.comment.length>30 || /[\x00-\x1f]/.test(item.comment))
      throw new HttpError(400,'吐槽限30字，不能换行');
    const mentalState = item.comment.trim();
    if (mentalState) changes.push(mentalState);
    return {...row,mentalState};
  });
  return {data:{...p.data,rows},changes};
}
let token, pending;
async function wechat(url,body) {
  try {
    const res = await fetch('https://api.weixin.qq.com/'+url,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)
    });
    if (res.ok) return await res.json();
  } catch {}
  throw new HttpError(503,'微信审核暂不可用，请稍后重试');
}
async function moderate(user,changes) {
  if (!changes.length) return;
  const {WECHAT_APP_ID:appid,WECHAT_APP_SECRET:secret} = process.env;
  if (!user.wxOpenId || !appid || !secret) throw new HttpError(503,'修改吐槽需要微信登录及内容审核服务');
  if (!token || token.until<Date.now()) {
    pending ||= wechat('cgi-bin/stable_token',{grant_type:'client_credential',appid,secret})
      .finally(()=>{pending=null;});
    const t = await pending;
    if (!t.access_token) throw new HttpError(503,'微信审核授权失败');
    token = {value:t.access_token,until:Date.now()+(t.expires_in-120)*1000};
  }
  const result = await wechat('wxa/msg_sec_check?access_token='+encodeURIComponent(token.value),
    {openid:user.wxOpenId,scene:3,version:2,content:changes.join('\n')});
  if (result.errcode || !result.result?.suggest) {
    token = null;
    throw new HttpError(503,'微信审核未完成，请重新登录后重试');
  }
  if (result.result.suggest!=='pass') throw new HttpError(400,'吐槽未通过审核，请修改后重试');
}

const jobs = new Map(), cache = new Map(), busy = new Set();
let queue = Promise.resolve();
function cleanup() {
  const cutoff = Date.now()-ttl;
  for (const [id,j] of jobs) if (j.created<cutoff) jobs.delete(id);
  for (const [key,c] of cache) if (c.created<cutoff) cache.delete(key);
  fs.readdir(folder,(err,files)=>{
    if (err) return;
    for (const name of files) if (/^[a-f0-9-]{36}\.png$/.test(name)) {
      const file = path.join(folder,name);
      fs.stat(file,(e,s)=>{ if (!e && s.mtimeMs<cutoff) fs.unlink(file,()=>{}); });
    }
  });
}
function draw(data,template,file) {
  return new Promise((resolve,reject)=>{
    const child = fork(require.resolve('./sentiment-render'),[],{execArgv:[]});
    const timer = setTimeout(()=>child.kill(),30000);
    child.on('error',reject);
    child.once('close',code=>{
      clearTimeout(timer);
      if (code===0 && fs.existsSync(file)) resolve();
      else reject(Error('绘图失败'));
    });
    child.send({data,template,file});
  });
}
function revoke(id) {
  if (!id) return;
  for (const [key,c] of cache) if (c.id===id) {
    cache.delete(key);
    fs.unlink(c.file,()=>{});
  }
}
async function processJob(job,data,key,template) {
  try {
    current(job.id);
    const c = cache.get(key);
    if (c && c.created>Date.now()-ttl && fs.existsSync(c.file)) job.url = c.url;
    else {
      fs.mkdirSync(folder,{recursive:true});
      const name = randomUUID()+'.png';
      const file = path.join(folder,name);
      try {
        await draw(data,template,file);
        current(job.id);
      } catch(e) { fs.unlink(file,()=>{}); throw e; }
      job.url = '/uploads/sentiment/'+name;
      cache.set(key,{id:job.id,created:Date.now(),file,url:job.url});
    }
    const s = state();
    if (s.date!==day()) { s.date=day(); s.usage={}; }
    s.usage[job.uid]=(s.usage[job.uid]||0)+1;
    await db.save();
    job.status='ready';
  } catch(e) {
    job.status='failed';
    console.error('情绪榜生成失败',e.message);
  } finally { busy.delete(job.uid); }
}
function account(ctx) {
  const uid = auth.userIdFor(ctx.headers.authorization);
  const u = uid && db.get().users.find(item=>item.id===uid);
  if (!u) throw new HttpError(401,'请先登录');
  return u;
}
function register(router, {maintenance=true}={}) {
  function check(ctx) {
    if (!auth.isAdmin(ctx.headers.authorization)) throw new HttpError(401,'请先登录管理后台');
  }
  if (maintenance) {
    cleanup();
    setInterval(cleanup,600000).unref();
  }
  const admin='/api/admin/ladder/sentiment/';
  router.get(admin+'history',ctx=>{
    check(ctx);
    const s=state();
    return {active:s.active,draft:!!s.draft,list:s.archive.map(p=>({id:p.id,date:p.data.date,version:p.version}))};
  });
  router.get(admin+'load',ctx=>{
    check(ctx);
    const s=state();
    const data=ctx.query.id==='draft'?s.draft:s.archive.find(p=>p.id===ctx.query.id)?.data;
    if (!data) throw new HttpError(404,'记录不存在');
    return {data};
  });
  router.post(admin+'draft',async ctx=>{
    check(ctx);
    state().draft=require('./sentiment-summary').normalize(ctx.body.data);
    await db.save();
    return {ok:true};
  });
  router.post(admin+'publish',async ctx=>{
    check(ctx);
    const data=validate(ctx.body.data);
    if (data.rows.some(r=>r.avatar && !/^data:image\/(jpeg|png);base64,/.test(r.avatar)))
      throw new HttpError(400,'仅支持本地上传的头像');
    data.rows.sort((a,b)=>change(b.change).value-change(a.change).value);
    data.warnings=[];
    const s=state(), id=randomUUID();
    const version=1+s.archive.filter(p=>p.data.date===data.date).length;
    revoke(s.active);
    s.archive.unshift({id,version,data});
    s.active=id;
    await db.save();
    return {id,version};
  });
  router.post(admin+'withdraw',async ctx=>{
    check(ctx);
    current(ctx.body.id);
    revoke(state().active);
    state().active=null;
    await db.save();
    return {ok:true};
  });
  router.get('/api/sentiment/latest',()=>{
    const s=state();
    if (!s.active) return {published:false};
    const p=current(s.active);
    return {published:true,id:p.id,version:p.version,date:p.data.date,limit:limit(),
      rows:p.data.rows.map((r,id)=>({...r,id,avatar:avatar(r)}))};
  });
  router.post('/api/sentiment/generate',async ctx=>{
    const u=account(ctx), uid=u.id, s=state(), body=ctx.body;
    const p=current(body.id);
    const {data,changes}=merge(p,body);
    if (busy.has(uid) || busy.size>=20) throw new HttpError(429,'正在排队，请稍后再试');
    if (s.date===day() && s.usage[uid]>=limit()) throw new HttpError(429,'今日生成次数已用完');
    busy.add(uid);
    try {
      await moderate(u,changes);
      current(p.id);
      const task=randomUUID();
      const job={uid,id:p.id,status:'queued',created:Date.now()};
      jobs.set(task,job);
      const key=createHash('sha256').update(JSON.stringify([p.id,body.template,data.rows])).digest('hex');
      queue=queue.then(()=>processJob(job,data,key,body.template));
      return {task};
    } catch(e) {busy.delete(uid); throw e;}
  });
  router.get('/api/sentiment/task/:id',ctx=>{
    const u=account(ctx), job=jobs.get(ctx.params.id);
    if (!job || job.uid!==u.id || job.created<Date.now()-ttl) throw new HttpError(404,'任务已失效');
    current(job.id);
    return {status:job.status,url:job.status==='ready'?job.url:undefined};
  });
}
module.exports={register,merge};
