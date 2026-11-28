// Local layout QA using test fixtures; never a production data source.
const fs=require('fs');
const path=require('path');
const os=require('os');
const {cards}=require('../../miniprogram/utils/gold-market');
async function main(){
  const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
  const root=path.resolve(__dirname,'../..');
  const css=fs.readFileSync(path.join(root,'miniprogram/components/market-chart/index.wxss'),'utf8');
  const code=fs.readFileSync(path.join(root,'miniprogram/components/market-chart/paint.js'),'utf8');
  const ts=Date.parse('2026-11-13T01:30:00Z');
  const data=cards({turnover:{data:{charts:{mtime:'11-13 16:59',point_list:Array.from({length:241},(_,i)=>[ts+i*60000,1.67e12*i/240,1.94e12*i/240]),header:[{key:'predict_turnover',val:1.67e12}]}}},distribution:{data:{last_update_time:'11-13 16:59',up:765,down:4748,flat:58,limit_up:38,limit_down:34,table:[51,213,307,1019,3158,58,598,73,33,40,21].map(value=>({value}))}},trend:{data:{charts:{mtime:'11-13 16:59',point_list:Array.from({length:241},(_,i)=>[ts+i*60000,2800-i*8+100*Math.sin(i/12),1800+i*12+100*Math.sin(i/14),38,34])}}}});
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH,headless:true});
  try{for(const width of [320,390,430]){
    const page=await browser.newPage({viewport:{width,height:900},deviceScaleFactor:2});
    const scaled=css.replace(/([\d.]+)rpx/g,(_,n)=>Number(n)*width/750+'px').replace(/>view/g,'>div');
    const html=data.map((c,i)=>`<section class="card"><div class="head"><span>${c.title}</span><span class="time">${c.time}</span></div><div style="${c.metrics.length?'':'display:none'}" class="metrics ${c.bars?'five-metrics':''}">${c.metrics.map(m=>`<div><span class="label">${m.label}</span><span class="value" style="color:${m.color||'#293340'}">${m.value}</span></div>`).join('')}</div><div class="legend" style="${c.bars?'display:none':''}">${c.series.map(s=>`<span style="color:${s.color||'#777'}">━ ${s.name}</span>`).join('')}<span>${c.unit||''}</span></div><div class="plot-frame"><canvas class="plot" id="plot${i}"></canvas></div>${c.rows.length?'<div class="tr"><span>时间</span><span>上涨</span><span>下跌</span><span>涨停</span><span>跌停</span></div>':''}</section>`).join('');
    await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;padding:16px 12px;background:#f6f7f9;font-family:Arial,"Microsoft YaHei",sans-serif}h1{font-size:18px;text-align:center;font-weight:600}.history-title{font-weight:600} ${scaled}.tr span{flex:1;text-align:center}</style><h1>金手指阴阳谱</h1><section class="card"><div class="head"><span>点金历史 ⓘ</span></div></section>${html}`);
    await page.evaluate(({code,data})=>{
      const module={exports:{}};eval(code);const draw=module.exports.paintChart;
      data.forEach((chart,i)=>{
        const canvas=document.getElementById('plot'+i),r=canvas.getBoundingClientRect();canvas.width=r.width*2;canvas.height=r.height*2;const context=canvas.getContext('2d');context.scale(2,2);
        draw(context,chart,r.width,r.height);
      });
    },{code,data});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
    const checks=await page.evaluate(()=>[...document.querySelectorAll('canvas')].map(canvas=>{
      const r=canvas.getBoundingClientRect(),p=canvas.closest('.card').getBoundingClientRect();
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let colored=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]&&Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])>30)colored++;
      return {inside:r.top>=p.top&&r.bottom<=p.bottom&&r.left>=p.left&&r.right<=p.right,colored};
    }));
    if(checks.some(c=>!c.inside||c.colored<100))throw Error('Chart bounds/pixels failed: '+JSON.stringify(checks));
    console.log(JSON.stringify({width,checks}));
    if(overflow)throw Error('horizontal overflow at '+width);
    const output=path.join(root,`dist/gold-market-preview-${width}.png`);await page.screenshot({path:output,fullPage:true});console.log(output);
    await page.evaluate(()=>{
      const main=document.createElement('main');main.style.cssText='position:fixed;top:60px;bottom:76px;left:0;right:0;overflow:auto;padding:0 12px 16px;background:#f6f7f9';
      document.querySelectorAll('.card').forEach(card=>main.appendChild(card));document.body.appendChild(main);
      const tab=document.createElement('nav');tab.id='test-tabbar';tab.textContent='首页　 怎么用　 ＋　 消息　 我';
      tab.style.cssText='position:fixed;bottom:0;left:0;right:0;height:76px;background:#fff;z-index:1000;display:flex;align-items:center;justify-content:center;border-top:1px solid #eee';document.body.appendChild(tab);
      main.scrollTop=main.scrollHeight;
    });
    const scrollOK=await page.evaluate(()=>document.elementFromPoint(10,innerHeight-20).id==='test-tabbar'&&[...document.querySelectorAll('canvas')].every(c=>{const r=c.getBoundingClientRect(),p=c.closest('.card').getBoundingClientRect();return r.top>=p.top&&r.bottom<=p.bottom;}));
    if(!scrollOK)throw Error('Scrolled chart/tabbar layering failed');
    await page.screenshot({path:path.join(root,'dist/gold-market-scroll-'+width+'.png')});console.log('scroll/tabbar OK '+width);
    await page.close();
  }}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
