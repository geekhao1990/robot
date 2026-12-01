const test=require('node:test');
const assert=require('node:assert/strict');
const {loginCloseService}=require('../src/dark-fund-close');
const config={base:'https://fundflow.test',username:'test-user',password:'test-password',key:'test-config'};
const login='<title>登录 - 资金</title><meta name="csrf-token" content="login-csrf"><form action="/login"><input type="password"></form>';
const app='<title>资金查询</title><meta name="csrf-token" content="app-csrf">';
const page=(html,headers={})=>new Response(html,{status:200,headers});
const redirect=(location,cookie,status=303)=>new Response(null,{status,headers:{location,...(cookie?{'set-cookie':cookie}:{})}});

test('login supplies browser origin/referer and preserves rotated cookies across each redirect',async()=>{
 const calls=[];
 const session=await loginCloseService(config,async(url,options)=>{
  calls.push({url,options});assert.equal(options.redirect,'manual');
  switch(calls.length){
   case 1:assert.equal(url,config.base+'/login');return page(login,{'set-cookie':'csrf=login-csrf; Path=/'});
   case 2:
    assert.equal(options.headers.Origin,config.base);assert.equal(options.headers.Referer,config.base+'/login');
    assert.match(options.headers.Cookie,/csrf=login-csrf/);
    assert.equal(new URLSearchParams(options.body).get('password'),config.password);
    return redirect('/welcome','portal_session=first; Path=/');
   case 3:assert.equal(url,config.base+'/welcome');assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.match(options.headers.Cookie,/portal_session=first/);return redirect('/dashboard','portal_session=rotated; Path=/');
   case 4:assert.match(options.headers.Cookie,/portal_session=rotated/);return page(app);
   default:throw Error('unexpected request');
  }
 });
 assert.equal(calls.length,4);assert.equal(session.cookies.get('portal_session'),'rotated');assert.equal(session.csrf,'app-csrf');
});

test('login rejection preserves useful error and redacts credentials',async()=>{
 let n=0;
 await assert.rejects(loginCloseService(config,async()=>++n===1?page(login):page(login+'<div class="alert error">账号状态异常 test-user test-password</div>')),e=>{
  assert.match(e.message,/账号状态异常/);assert.doesNotMatch(e.message,/test-user|test-password/);assert.equal(e.upstreamStatus,200);return true;
 });
 assert.equal(n,2);
});

test('cross-origin redirect never receives credentials or cookies',async()=>{
 let calls=0;
 await assert.rejects(loginCloseService(config,async()=>++calls===1?page(login):redirect('https://evil.test/login','session=secret',307)),/其他站点/);
 assert.equal(calls,2);
});

test('login rate limit is propagated without retrying',async()=>{
 let calls=0;
 await assert.rejects(loginCloseService(config,async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'10'}});}),e=>e.status===429&&e.retryAfterMs===10000);
 assert.equal(calls,1);
});

test('session rejection after redirects is not mistaken for success and deleted cookies are removed',async()=>{
 let n=0;
 await assert.rejects(loginCloseService(config,async(url,options)=>{
  n++;
  if(n===1)return page(login,{'set-cookie':'csrf=token; Path=/'});
  if(n===2)return redirect('/','portal_session=invalid; Path=/');
  if(n===3)return redirect('/login','portal_session=; Max-Age=0; Path=/');
  assert.doesNotMatch(options.headers.Cookie,/portal_session/);return page(login);
 }),/未建立有效登录会话/);
 assert.equal(n,4);
});

test('empty successful response is followed by a single authenticated page check',async()=>{
 let n=0;
 const result=await loginCloseService(config,async()=>{n++;return n===1?page(login):n===2?page('',{'set-cookie':'portal_session=ok; Path=/'}):page(app);});
 assert.equal(n,3);assert.equal(result.csrf,'app-csrf');
});
