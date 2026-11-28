const num = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const amount = v => num(v) == null ? '—' : Math.abs(v) >= 1e12 ? (v / 1e12).toFixed(2) + '万亿' : (v / 1e8).toFixed(0) + '亿';
const hm = ts => num(ts) != null && Math.abs(Number(ts)) < 8e15 ? new Date(Number(ts) + 8 * 3600000).toISOString().slice(11,16) : '';
function cards(payload) {
  return ['turnover','distribution','trend'].map((key, index) => {
    const entry = payload[key] || {}, d = entry.data || {}, c = d.charts || {}, points = c.point_list || [];
    const card = { key, title: ['市场成交额','涨跌分布','涨跌趋势（日内）'][index], time: c.mtime || d.last_update_time || '', error: entry.error || '', metrics: [], labels: [], series: [], rows: [], bars: false };
    if (key === 'distribution') {
      card.metrics = [['上涨','up'],['下跌','down'],['平盘','flat'],['涨停','limit_up'],['跌停','limit_down']].map(([label,k],i) => ({label, value: num(d[k]) ?? '—', color:['#e96769','#399c80','#b99a3e','#e96769','#399c80'][i]}));
      card.labels = ['<-10%','-10~-7','-7~-5','-5~-3','-3~0','0','0~3','3~5','5~7','7~10','>10%'];
      card.series = [{ name: '家数', values: (d.table || []).map(v => num(v.value)) }]; card.bars = true;
    } else {
      card.labels = points.map((p,i) => (c.x_label_list || [])[i] || hm(p[0]));
      card.series = [1,2].map((column,i) => ({ name: key === 'turnover' ? ['当日成交额','昨日成交额'][i] : ['上涨家数','下跌家数'][i], color: key === 'turnover' ? ['#e6ac32','#7b9ec0'][i] : ['#e96769','#63b69e'][i], dashed: key === 'turnover' && i === 1, values: points.map(p => num(p[column]) == null ? null : Number(p[column]) / (key === 'turnover' ? 1e8 : 1)) }));
      if (key === 'turnover') {
        const last = points.filter(p=>num(p[1])!=null).slice(-1)[0];
        const previous = points.filter(p=>num(p[2])!=null).slice(-1)[0];
        const predict = num((c.header || []).find(v=>v.key==='predict_turnover')?.val);
        card.metrics = [{label:'总成交额',value:amount(last?.[1])},{label:'预测全天',value:amount(predict)},{label:'昨日总成交额',value:amount(previous?.[2])},{label:'预测全天增减',value:amount(predict == null || !previous ? null : predict-previous[2])}];
        card.unit = '亿元';
      } else card.rows = points.slice().reverse().slice(0,60).map(p => ({time:hm(p[0]), up:num(p[1]) ?? '—',down:num(p[2]) ?? '—',limitUp:num(p[3]) ?? '—',limitDown:num(p[4]) ?? '—'}));
    }
    card.empty = !card.series.some(s=>s.values.some(v=>v!=null));
    return card;
  });
}
module.exports = { cards, amount };
