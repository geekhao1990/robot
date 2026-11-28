// Standard Canvas 2D shared by the mini-program and browser layout checks.
function paintChart(ctx, chart, width, height) {
  const { series = [], labels = [], bars = false } = chart;
  const values = series.flatMap(s => s.values || []).filter(v => v != null && Number.isFinite(v));
  const maximum = Math.max(1, ...values), count = labels.length;
  const left = bars ? 4 : 42, right = 10, top = 24, bottom = bars ? 42 : 30;
  const plotWidth = Math.max(1, width - left - right), plotHeight = Math.max(1, height - top - bottom);
  ctx.clearRect(0, 0, width, height);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
  ctx.font = '10px sans-serif'; ctx.fillStyle = '#8c96a5';
  if (bars) {
    const step = plotWidth / Math.max(1, count);
    (series[0]?.values || []).forEach((value, i) => {
      if (!Number.isFinite(value)) return;
      const barHeight = plotHeight * value / maximum, x = left + i * step;
      ctx.fillStyle = i < 5 ? '#63b69e' : i === 5 ? '#d8bd63' : '#e96769';
      ctx.fillRect(x + 2, top + plotHeight - barHeight, Math.max(1, step - 4), barHeight);
      ctx.fillStyle = '#657080'; ctx.textAlign = 'center'; ctx.font = '9px sans-serif';
      ctx.fillText(String(value), x + step / 2, top + plotHeight - barHeight - 5);
      ctx.save(); ctx.translate(x + step / 2, height - 22); ctx.rotate(-0.5);
      ctx.fillText(labels[i] || '', 0, 0); ctx.restore();
    });
  } else {
    for (let i = 0; i <= 4; i++) {
      const y = top + plotHeight * i / 4;
      ctx.beginPath(); ctx.strokeStyle = '#eef0f4'; ctx.lineWidth = 1;
      ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(String(Math.round(maximum * (1 - i / 4))), left - 6, y + 3);
    }
    series.forEach(s => {
      ctx.beginPath(); ctx.strokeStyle = s.color; ctx.lineWidth = 1.8;
      ctx.setLineDash(s.dashed ? [4, 3] : []);
      let started = false;
      (s.values || []).forEach((value, i) => {
        if (!Number.isFinite(value)) { started = false; return; }
        const x = left + plotWidth * i / Math.max(1, count - 1), y = top + plotHeight * (1 - value / maximum);
        if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        started = true;
      }); ctx.stroke();
    });
    ctx.setLineDash([]); ctx.fillStyle = '#8c96a5'; ctx.font = '10px sans-serif';
    [...new Set([0, Math.floor((count - 1) / 3), Math.floor(2 * (count - 1) / 3), count - 1])].forEach(i => {
      ctx.textAlign = i === 0 ? 'left' : i === count - 1 ? 'right' : 'center';
      ctx.fillText(labels[i] || '', left + plotWidth * i / Math.max(1, count - 1), height - 8);
    });
  }
  ctx.restore();
}
module.exports = { paintChart };
