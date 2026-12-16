// Read the live chart's layout in a single query so the PNG follows the device width and fonts.
const layers = {
  menu: '.one-day-menu', menuText: '.one-day-menu-item', indicator: '.one-day-menu-indicator',
  title: '.one-day-title-text', mark: '.one-day-title-mark', triangle: '.one-day-title-arrow',
  info: '.one-day-info-glyph', dot: '.one-day-info-dot', stem: '.one-day-info-stem',
  link: '.one-day-hk-text', chevron: '.one-day-hk-arrow', summary: '.one-day-summary',
  summaryText: '.one-day-summary-label', total: '.one-day-total', zero: '.one-day-zero',
  bar: '.one-day-bar', amount: '.one-day-value', name: '.one-day-name',
};
const digits = '0123456789+-.';
const labels = '主力净流入散户明暗盘';
const advances = [.4875,.325,.4625,.5,.5,.4875,.5,.425,.5125,.5,.5125,.3875,.2];

function canvasPixelRatio(wxApi) {
  let pixelRatio = 1;
  try {
    const info = typeof wxApi.getWindowInfo === 'function' ? wxApi.getWindowInfo() : wxApi.getSystemInfoSync();
    pixelRatio = Math.max(1, Math.min(4, Number(info && info.pixelRatio) || 1));
  } catch (error) {}
  return pixelRatio;
}

function paint(canvas, atlas, bounds, nodes, flow, options = {}) {
  const pixelRatio = canvasPixelRatio(wx);
  canvas.width = Math.round(bounds.width * pixelRatio);
  canvas.height = Math.round(bounds.height * pixelRatio);
  const ctx = canvas.getContext('2d');
  ctx.scale(pixelRatio, pixelRatio);
  ctx.fillStyle = options.dark ? '#000' : '#fff';
  ctx.fillRect(0, 0, bounds.width, bounds.height);
  ctx.translate(-bounds.left, -bounds.top);
  function box(n, color, radius = 0) {
    const r = Math.min(radius, n.width / 2, n.height / 2);
    ctx.fillStyle = color;
    if (!r) return ctx.fillRect(n.left, n.top, n.width, n.height);
    const x = n.left, y = n.top, right = x + n.width, bottom = y + n.height;
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.arcTo(right,y,right,bottom,r); ctx.arcTo(right,bottom,x,bottom,r);
    ctx.arcTo(x,bottom,x,y,r); ctx.arcTo(x,y,right,y,r); ctx.closePath(); ctx.fill();
  }
  function write(n, value, face, row, offset = 0) {
    const size = parseFloat(n.fontSize);
    const mid = n.top + n.height / 2 + offset;
    ctx.font = (n.fontWeight || '400') + ' ' + size + 'px ' + (n.fontFamily || 'sans-serif');
    ctx.fillStyle = n.color;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (!face || options.dark) return ctx.fillText(value, n.left + n.width/2, mid, n.width);
    // Atlas cells use the original OFL font subsets, including their narrow numeric glyphs.
    const widths = Array.from(value, char => {
      const i = face.indexOf(char);
      return i < 0 ? ctx.measureText(char).width : size * (face === digits ? advances[i] : 1);
    });
    const tracking = parseFloat(n.letterSpacing) || 0;
    const total = widths.reduce((sum,w)=>sum+w,0) + Math.max(0,widths.length-1)*tracking;
    const fit = total > 0 ? n.width/total : 1;
    let x = n.left;
    Array.from(value).forEach((char,i) => {
      const index = face.indexOf(char), center = x + widths[i]*fit/2;
      if (index < 0) ctx.fillText(char, center, mid);
      else {
        const h = size*96/80;
        ctx.drawImage(atlas,index*96,row*96,96,96,center-h*fit/2,mid-h/2,h*fit,h);
      }
      x += (widths[i]+tracking)*fit;
    });
  }
  const menu = nodes.menu[0];
  box({ ...menu, top: menu.bottom-parseFloat(menu.borderBottomWidth || 1), height: parseFloat(menu.borderBottomWidth || 1) }, options.dark ? '#242424' : '#d5d5d5');
  nodes.menuText.forEach((n,i)=>write(n,['看点','资讯','盘口','资金','社区','简况(F10)'][i],null,0,-(parseFloat(n.paddingBottom)||0)/2));
  for (const key of ['indicator','mark','summary','zero','bar','dot','stem']) {
    nodes[key].forEach(n=>box(n,n.backgroundColor,parseFloat(n.borderRadius)||0));
  }
  write(nodes.title[0], '主力流向('+flow.unitLabel+')');
  write(nodes.link[0], '查看港资动向');
  const t=nodes.triangle[0];
  ctx.fillStyle=options.dark ? '#8d9298' : '#666'; ctx.beginPath(); ctx.moveTo(t.left,t.top); ctx.lineTo(t.right,t.top);
  ctx.lineTo(t.left+t.width/2,t.bottom); ctx.closePath(); ctx.fill();
  const icon=nodes.info[0];
  ctx.strokeStyle=icon.borderTopColor; ctx.lineWidth=parseFloat(icon.borderTopWidth)||1;
  ctx.beginPath(); ctx.arc(icon.left+icon.width/2,icon.top+icon.height/2,(icon.width-ctx.lineWidth)/2,0,Math.PI*2); ctx.stroke();
  const arrow=nodes.chevron[0];
  ctx.strokeStyle=arrow.borderTopColor; ctx.lineWidth=parseFloat(arrow.borderTopWidth)||1;
  ctx.beginPath(); ctx.moveTo(arrow.left+arrow.width/2,arrow.top); ctx.lineTo(arrow.right,arrow.top+arrow.height/2);
  ctx.lineTo(arrow.left+arrow.width/2,arrow.bottom); ctx.stroke();
  flow.summary.forEach((item,i)=>{
    write(nodes.summaryText[i],item.label,labels,2);
    write(nodes.total[i],item.text,digits,item.positive?0:1);
  });
  flow.dayBars.forEach((item,i)=>{
    write(nodes.amount[i],item.text,digits,item.positive?0:1);
    write(nodes.name[i],item.label,labels,3);
  });
}

function exportPeriodFlow(page, flow, view, options = {}) {
  return new Promise((resolve,reject)=>{
    const query=wx.createSelectorQuery().in(page);
    query.select('.one-day-flow').fields({rect:true,size:true,dataset:true});
    query.select('#periodFlowCanvas').fields({node:true});
    const styles=['fontFamily','fontWeight','fontSize','color','backgroundColor','letterSpacing','paddingBottom',
      'borderTopWidth','borderBottomWidth','borderTopColor','borderRadius'];
    Object.values(layers).forEach(selector=>query.selectAll(selector).fields({rect:true,size:true,computedStyle:styles}));
    query.exec(async rows=>{
      try {
        const bounds=rows[0];
        if (!bounds || bounds.dataset.view!==view) return resolve('');
        const canvas=rows[1].node;
        const atlas=canvas.createImage();
        await new Promise((loaded,failed)=>{
          atlas.onload=loaded; atlas.onerror=failed; atlas.src='/images/period-flow-glyphs.png';
        });
        const nodes=Object.fromEntries(Object.keys(layers).map((key,i)=>[key,rows[i+2]]));
        paint(canvas,atlas,bounds,nodes,flow,options);
        wx.canvasToTempFilePath({canvas,fileType:'png',destWidth:canvas.width,destHeight:canvas.height,
          success:file=>resolve({ path:file.tempFilePath, width:bounds.width, height:bounds.height }),fail:reject},page);
      } catch(error) { reject(error); }
    });
  });
}
module.exports = { exportPeriodFlow, canvasPixelRatio };
