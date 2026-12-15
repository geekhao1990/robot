const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mini = path.resolve(__dirname,'../../miniprogram');
const read = file=>fs.readFileSync(path.join(mini,file),'utf8');

test('AI tab has one tool, static previews, local edits and album download',async()=>{
  const tab = JSON.parse(read('app.json')).tabBar.list[1];
  assert.equal(tab.pagePath,'pages/ai-media/index');
  assert.equal(tab.text,'AI自媒体');
  assert.equal(read(tab.pagePath+'.wxml').match(/<navigator/g).length,1);
  const source = read('pages/sentiment/index.js');
  const rows=[0,1,2].map(id=>({id,avatar:'',name:'用户'+id,mentalState:'原文'}));
  let body, page, draft, saved, preview;
  const api={
    sentimentLatest:async()=>({id:'v1',rows,published:true,limit:3}),
    sentimentGenerate:async payload=>{body=payload;return {task:'t'};},
    sentimentTask:async()=>({status:'ready',url:'/uploads/test.png'})
  };
  const wx={
    getStorageSync:()=>draft,setStorageSync:(_,v)=>{draft=v;},
    previewImage:o=>{preview=o.current;},pageScrollTo:()=>{},
    downloadFile:o=>o.success({statusCode:200,tempFilePath:'photo'}),
    saveImageToPhotosAlbum:o=>{saved=o.filePath;}
  };
  vm.runInNewContext(source,{wx,Page:p=>{page=p;},require:id=>({
    '../../utils/api':api,'../../utils/config':{baseUrl:'https://local'},
    '../../utils/store':{getUser:()=>({id:'u'}),getToken:()=>true}
  })[id]});
  page.setData=patch=>{
    for(const [key,v] of Object.entries(patch)){
      const m=key.match(/^rows\[(\d+)\]\.(\w+)$/);
      if(m) page.data.rows[m[1]][m[2]]=v;
      else page.data[key]=v;
    }
  };
  const event=i=>({currentTarget:{dataset:{i}},detail:{value:'新吐槽'}});
  await page.load();
  for(const [i,t] of page.data.templates.entries()){
    page.choose(event(i));
    page.preview(event(i));
    assert.equal(preview,t.url);
    assert.ok(fs.existsSync(path.join(__dirname,'../public',new URL(t.url).pathname)));
  }
  assert.equal(body,undefined);
  page.remove(event(0));
  page.edit(event(1));
  await page.load();
  assert.equal(page.data.count,2);
  await page.generate();
  assert.deepEqual(JSON.parse(JSON.stringify(body)),{id:'v1',template:'game',rows:[{id:1,comment:'新吐槽'},{id:2}]});
  page.save();
  assert.equal(saved,'photo');
  page.restore();
  assert.equal(page.data.count,3);
  assert.equal(page.data.result,'');
});
