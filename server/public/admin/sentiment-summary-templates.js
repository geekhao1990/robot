const SENTIMENT_TEMPLATE_BASE_COLORS = Object.freeze({
  cyber: Object.freeze({
    background: '#1e1e1e',
    panel: '#262626',
    positive: '#ff4500',
    negative: '#39ff14',
  }),
  tabloid: Object.freeze({
    background: '#de071c',
    panel: '#111111',
    positive: '#ff4a4a',
    negative: '#2cff73',
    marketFlat: '#ffffff',
  }),
  game: Object.freeze({
    background: '#06132b',
    panel: '#0c2148',
    positive: '#ff7168',
    negative: '#39ff14',
  }),
});
const SENTIMENT_GAME_TEMPLATE_VERSION = '20261212-gameavatarfix1';

function sentimentTemplatePalette(template, random = Math.random) {
  const base = SENTIMENT_TEMPLATE_BASE_COLORS[template];
  if (!base) throw new Error(`未知图片模板：${template}`);
  return Object.freeze(Object.fromEntries(
    Object.entries(base).map(([key, color]) => [key, sentimentJitterHex(color, random)]),
  ));
}

function sentimentTemplateRgba(color, alpha) {
  const match = String(color || '').match(/^#([0-9a-f]{6})$/i);
  if (!match) throw new Error('无效的颜色');
  const channels = match[1].match(/.{2}/g).map(channel => parseInt(channel, 16));
  return `rgba(${channels[0]},${channels[1]},${channels[2]},${Math.max(0, Math.min(1, alpha))})`;
}

function sentimentTemplateSeededRandom(seed) {
  let state = 2166136261;
  for (const character of String(seed || '')) {
    state ^= character.codePointAt(0);
    state = Math.imul(state, 16777619);
  }
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sentimentTemplateRoundRect(ctx, x, y, width, height, radius) {
  const safeRadius = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
  ctx.beginPath();
  ctx.moveTo(x + safeRadius, y);
  ctx.lineTo(x + width - safeRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  ctx.lineTo(x + width, y + height - safeRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  ctx.lineTo(x + safeRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  ctx.lineTo(x, y + safeRadius);
  ctx.quadraticCurveTo(x, y, x + safeRadius, y);
  ctx.closePath();
}

function sentimentTemplateFillRoundRect(ctx, x, y, width, height, radius, color) {
  ctx.fillStyle = color;
  sentimentTemplateRoundRect(ctx, x, y, width, height, radius);
  ctx.fill();
}

function sentimentTemplateStrokeRoundRect(ctx, x, y, width, height, radius, color, lineWidth = 2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  sentimentTemplateRoundRect(ctx, x, y, width, height, radius);
  ctx.stroke();
}

function sentimentTemplateSortedRows(data) {
  return (Array.isArray(data?.rows) ? data.rows : [])
    .map((row, index) => ({
      ...row,
      sourceIndex: index,
      parsedChange: sentimentParseChange(row?.change),
    }))
    .sort((left, right) => (
      right.parsedChange.value - left.parsedChange.value
      || left.sourceIndex - right.sourceIndex
    ));
}

function sentimentTemplateSignedChange(row) {
  const parsed = row.parsedChange || sentimentParseChange(row?.change);
  return parsed.numeric
    ? `${parsed.value > 0 ? '+' : ''}${parsed.display}`
    : parsed.display;
}

function sentimentTemplateTone(row) {
  const value = (row.parsedChange || sentimentParseChange(row?.change)).value;
  return value > 0 ? 'positive' : value < 0 ? 'negative' : 'flat';
}

function sentimentTemplateToneColor(row, palette, flat = '#c7c7c7') {
  const tone = sentimentTemplateTone(row);
  return tone === 'positive' ? palette.positive : tone === 'negative' ? palette.negative : flat;
}

function sentimentTemplateDrawWatermark(ctx, width, height, watermark) {
  const label = String(watermark || '').trim();
  if (!label) return;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-25 * Math.PI / 180);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(80,85,85,.085)';
  const fontSize = Math.min(92, 760 / Math.max(1, Array.from(label).length));
  ctx.font = sentimentFont(fontSize, '800');
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

function sentimentTemplateText(ctx, value, x, y, options = {}) {
  const text = String(value ?? '');
  if (!text) return;
  ctx.save();
  ctx.font = options.font || sentimentFont(options.size || 24, options.weight || '900');
  ctx.textAlign = options.align || 'left';
  ctx.textBaseline = options.baseline || 'middle';
  if (options.glowColor) {
    ctx.shadowColor = options.glowColor;
    ctx.shadowBlur = options.glowBlur || 10;
  }
  if (options.shadowOffset) {
    const [offsetX, offsetY] = options.shadowOffset;
    ctx.fillStyle = options.shadowColor || '#111111';
    ctx.fillText(text, x + offsetX, y + offsetY);
  }
  if (options.strokeWidth) {
    ctx.strokeStyle = options.strokeColor || '#111111';
    ctx.lineWidth = options.strokeWidth;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = options.color || '#ffffff';
  if (options.maxWidth) ctx.fillText(text, x, y, options.maxWidth);
  else ctx.fillText(text, x, y);
  ctx.restore();
}

function sentimentTemplateFillTopLabel(ctx, x, y, width, height, color) {
  const radius = Math.min(18, height);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x, y + height);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function sentimentTemplateDrawTabloidAvatar(ctx, image, x, y, width, height, row) {
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(-3 * Math.PI / 180);
  ctx.translate(-centerX, -centerY);
  sentimentTemplateFillRoundRect(ctx, x + 8, y + 8, width, height, 20, 'rgba(0,0,0,.35)');
  sentimentTemplateFillRoundRect(ctx, x, y, width, height, 20, '#ffffff');
  ctx.save();
  sentimentTemplateRoundRect(ctx, x + 6, y + 6, width - 12, height - 12, 14);
  ctx.clip();
  sentimentDrawAvatar(ctx, image, x + 6, y + 6, width - 12, height - 12, row);
  ctx.restore();
  ctx.restore();
}

function sentimentTemplateDrawTabloidMarket(ctx, data, x, y, width, height, palette) {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = '#ffe238';
  ctx.fillRect(x + 9, y + 9, width, height);
  ctx.fillStyle = '#111111';
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 4;
  ctx.strokeRect(x, y, width, height);

  const innerX = x + 4;
  const innerY = y + 4;
  const innerWidth = width - 8;
  const innerHeight = height - 8;
  const cellWidth = innerWidth / 5;
  sentimentTemplateMarketItems(data).forEach(([label, value], index) => {
    const centerX = innerX + cellWidth * index + cellWidth / 2;
    const valueText = String(value || '—');
    const parsed = sentimentParseChange(valueText);
    const valueColor = !parsed.numeric || parsed.value === 0
      ? palette.marketFlat
      : parsed.value > 0
        ? palette.positive
        : palette.negative;
    sentimentTemplateText(ctx, label, centerX, innerY + 23, {
      font: sentimentFont(15, '800'),
      align: 'center',
      color: '#aaaaaa',
    });
    sentimentTemplateText(ctx, valueText, centerX, innerY + 48, {
      font: '900 25px Impact,"Arial Black",Consolas,sans-serif',
      align: 'center',
      color: valueColor,
    });
    if (index < 4) {
      ctx.fillStyle = '#4b4b4b';
      ctx.fillRect(innerX + cellWidth * (index + 1), y + 5, 1, height - 10);
    }
  });
  ctx.restore();
}

function sentimentTemplateFinish(canvas, ctx, data, watermark) {
  sentimentTemplateDrawWatermark(ctx, canvas.width, canvas.height, watermark);
  for (const square of sentimentDailyEdgeSquares(canvas.width, canvas.height, data?.date)) {
    ctx.fillStyle = sentimentEdgeSquareColor(square);
    ctx.fillRect(square.x, square.y, square.size, square.size);
  }
  return canvas;
}

function sentimentTemplateMarketItems(data) {
  const market = data?.market || {};
  return [
    ['沪', market.shanghai],
    ['深', market.shenzhen],
    ['创', market.chinext],
    ['科创', market.star],
    ['中位数', market.median],
  ];
}

function sentimentTemplateDrawMarketStrip(ctx, data, x, y, width, height, colors) {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  const weights = [1, 1, 1, 1.15, 1.2];
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  let contentX = x;
  sentimentTemplateMarketItems(data).forEach(([label, value], index) => {
    const cellWidth = width * weights[index] / weightTotal;
    const valueText = String(value || '—');
    const labelColor = colors.label || '#aaa';
    const valueColor = colors.positive ? (sentimentParseChange(valueText).value < 0 ? colors.negative : colors.positive) : sentimentMarketValueColor(valueText);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = sentimentFont(17, '700');
    ctx.fillStyle = labelColor;
    const labelText = `${label} `;
    const labelWidth = ctx.measureText(labelText).width;
    ctx.fillText(labelText, contentX + 12, y + height / 2);
    ctx.font = sentimentFont(21, '800');
    ctx.fillStyle = valueColor;
    ctx.fillText(valueText, contentX + 12 + labelWidth, y + height / 2);
    if (index < weights.length - 1) {
      ctx.fillStyle = colors.divider || 'rgba(255,255,255,.12)';
      ctx.fillRect(contentX + cellWidth - 1, y, 1, height);
    }
    contentX += cellWidth;
  });
  ctx.restore();
}

async function sentimentDrawCyberTemplate(data, watermark, imageLoader) {
  const rows = sentimentTemplateSortedRows(data);
  const headerHeight = 47;
  const tableY = 210;
  const footerHeight = 54;
  const height = 1440;
  const rowAreaHeight = height - tableY - headerHeight - footerHeight;
  const topRowCount = rows.length > 3 ? 3 : rows.length;
  const topRowHeight = rows.length < 12 ? rowAreaHeight / Math.max(1, rows.length) : 58;
  const lowerRowCount = rows.length - topRowCount;
  const lowerRowHeight = lowerRowCount > 0
    ? (rowAreaHeight - topRowCount * topRowHeight) / lowerRowCount
    : rowAreaHeight / Math.max(1, rows.length);
  let nextRowY = tableY + headerHeight;
  const avatarImages = await sentimentLoadAvatars(rows, imageLoader);
  const palette = sentimentTemplatePalette('cyber');
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255,255,255,.018)';
  for (let x = 0; x < canvas.width; x += 42) ctx.fillRect(x, 0, 1, canvas.height);
  for (let y = 0; y < canvas.height; y += 42) ctx.fillRect(0, y, canvas.width, 1);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = sentimentFont(62, '900');
  ctx.fillText(data.disclaimer ? '今日大V情绪汇总' : '今日大V内幕数据流出', 28, 61);

  sentimentTemplateFillRoundRect(ctx, 820, 31, 230, 58, 12, '#292929');
  sentimentTemplateStrokeRoundRect(ctx, 820, 31, 230, 58, 12, '#464646', 1);
  sentimentDrawCenteredText(ctx, String(data?.date || ''), 820, 31, 230, 58, {
    size: 21, minSize: 15, weight: '800', color: '#f1f1f1',
  });

  sentimentTemplateFillRoundRect(ctx, 26, 120, 1028, 62, 15, '#262626');
  sentimentTemplateStrokeRoundRect(ctx, 26, 120, 1028, 62, 15, '#3c3c3c', 1);
  sentimentTemplateDrawMarketStrip(ctx, data, 26, 120, 1028, 62, {
    label: '#b8b8b8', positive:'#ff7777', negative:'#59e2a0',
    divider: '#3c3c3c',
  });

  const tableX = 26;
  const tableWidth = 1028;
  const columns = [
    ['rank', 44],
    ['avatar', 66],
    ['name', 150],
    ['strength', 95],
    ['performance', 100],
    ['change', 112],
    ['recentState', 110],
    ['mentalState', 351],
  ];
  sentimentTemplateFillRoundRect(ctx, tableX, tableY - 10, tableWidth, 10, 8, '#232323');
  ctx.fillStyle = '#303030';
  ctx.fillRect(tableX, tableY, tableWidth, headerHeight);
  let columnX = tableX;
  const titles = ['#', '头像', '昵称', '现有实力', '今日表现', '今日波动', '近期状态', '今日精神状态'];
  columns.forEach(([, width], index) => {
    sentimentDrawCenteredText(ctx, titles[index], columnX, tableY, width, headerHeight, {
      size: 17, minSize: 13, weight: '800', color: '#b8b8b8',
    });
    columnX += width;
  });

  rows.forEach((row, rowIndex) => {
    const rowHeight = rowIndex < topRowCount ? topRowHeight : lowerRowHeight;
    const rowY = nextRowY;
    nextRowY += rowHeight;
    const tone = sentimentTemplateTone(row);
    ctx.fillStyle = tone === 'positive'
      ? sentimentTemplateRgba(palette.positive, 0.12)
      : tone === 'negative'
        ? sentimentTemplateRgba(palette.negative, 0.09)
        : '#252525';
    ctx.fillRect(tableX, rowY, tableWidth, rowHeight);
    ctx.fillStyle = '#363636';
    ctx.fillRect(tableX, rowY + rowHeight - 1, tableWidth, 1);

    columnX = tableX;
    columns.forEach(([key, width]) => {
      if (key === 'rank') {
        sentimentDrawCenteredText(ctx, String(rowIndex + 1).padStart(2, '0'), columnX, rowY, width, rowHeight, {
          size: 16, minSize: 12, weight: '800', color: '#777777',
        });
      } else if (key === 'avatar') {
        const avatarSize = rowIndex < 3
          ? 50
          : Math.min(58, rowHeight - 3);
        const avatarX = columnX + (width - avatarSize) / 2;
        const avatarY = rowY + (rowHeight - avatarSize) / 2;
        sentimentDrawAvatar(ctx, avatarImages[rowIndex], avatarX, avatarY, avatarSize, avatarSize, row);
        if (rowIndex === 0) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '36px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
          ctx.fillStyle = '#ffd34d';
          ctx.fillText('👑', avatarX + avatarSize / 2, avatarY + 1);
        }
      } else if (key === 'name') {
        sentimentDrawCenteredText(ctx, sentimentDisplayName(row.name), columnX, rowY, width, rowHeight, {
          size: 22, minSize: 14, weight: '800', color: '#ffffff',
        });
      } else if (key === 'change') {
        sentimentDrawCenteredText(ctx, sentimentTemplateSignedChange(row), columnX, rowY, width, rowHeight, {
          size: 21, minSize: 13, weight: '900',
          color: sentimentTemplateToneColor(row, palette),
        });
      } else if (key === 'mentalState') {
        sentimentDrawLeftText(ctx, row.mentalState, columnX, rowY, width, rowHeight, {
          size: 19, minSize: 11, weight: '700', color: '#e2e2e2',
        });
      } else {
        sentimentDrawCenteredText(ctx, row[key], columnX, rowY, width, rowHeight, {
          size: 19, minSize: 11, weight: '700', color: '#e7e7e7',
        });
      }
      columnX += width;
    });
  });

  sentimentDrawCenteredText(
    ctx,
    String(data?.disclaimer || '公开数据收集整理，纯属娱乐复盘，不构成任何建议'),
    32,
    height - 54,
    1016,
    34,
    { size: 22, minSize: 16, weight: '800', color: '#d2d2d2' },
  );

  return sentimentTemplateFinish(canvas, ctx, data, watermark);
}

async function sentimentDrawTabloidTemplate(data, watermark, imageLoader) {
  const rows = sentimentTemplateSortedRows(data);
  const losers = rows.slice().sort((left, right) => left.parsedChange.value - right.parsedChange.value).slice(0, 3);
  const lossesOnly = losers.every(row => row.parsedChange.value < 0);
  const avatarImages = await sentimentLoadAvatars(losers, imageLoader, sentimentCryingAvatarUrl);
  const palette = sentimentTemplatePalette('tabloid');
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const glow = ctx.createRadialGradient(1123, 86, 0, 1123, 86, 238);
  glow.addColorStop(0, 'rgba(255,218,60,.18)');
  glow.addColorStop(1, 'rgba(255,218,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.018)';
  ctx.lineWidth = 2;
  for (let startX = -canvas.height; startX < canvas.width; startX += 14) {
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    ctx.lineTo(startX + canvas.height, canvas.height);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(15.5, 15.5, 1049, 1409);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, 1040, 1400);

  const kickerText = `吃瓜速报 · ${String(data?.date || '')}`;
  ctx.font = sentimentFont(19, '900');
  const kickerWidth = Math.ceil(ctx.measureText(kickerText).width) + 36;
  ctx.save();
  ctx.translate(540, 69);
  ctx.rotate(-2 * Math.PI / 180);
  sentimentTemplateFillRoundRect(ctx, -kickerWidth / 2 + 8, -20 + 8, kickerWidth, 40, 0, '#111111');
  sentimentTemplateFillRoundRect(ctx, -kickerWidth / 2, -20, kickerWidth, 40, 0, '#ffe238');
  sentimentTemplateText(ctx, kickerText, 0, 0, {
    font: sentimentFont(19, '900'),
    align: 'center',
    color: '#111111',
  });
  ctx.restore();

  sentimentTemplateText(ctx, lossesOnly ? '今天，谁亏得最惨？' : '今日波动速报', 540, 153, {
    font: sentimentFont(77, '900'),
    align: 'center',
    color: '#ffffff',
    strokeWidth: 7,
    strokeColor: '#111111',
    shadowOffset: [7, 7],
    shadowColor: '#111111',
  });

  ctx.save();
  ctx.translate(969, 136);
  ctx.rotate(11 * Math.PI / 180);
  ctx.beginPath();
  ctx.arc(9, 9, 66, 0, Math.PI * 2);
  ctx.fillStyle = '#111111';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 66, 0, Math.PI * 2);
  ctx.fillStyle = '#ffe238';
  ctx.fill();
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 6;
  ctx.stroke();
  sentimentTemplateText(ctx, lossesOnly ? '跌幅' : '波动', 0, -15, {
    font: sentimentFont(19, '900'),
    align: 'center',
    color: '#111111',
  });
  sentimentTemplateText(ctx, `TOP ${losers.length}`, 0, 19, {
    font: sentimentFont(29, '900'),
    align: 'center',
    color: '#111111',
  });
  ctx.restore();

  sentimentTemplateDrawTabloidMarket(ctx, data, 40, 221, 1000, 72, palette);

  const labels = lossesOnly ? ['今日最惨', '亏麻了', '集体破防'] : ['今日表现', '今日表现', '今日表现'];
  const cardGradients = [
    ['#0d9d54', '#08713d', -0.7],
    ['#09a45a', '#055d37', 0.65],
    ['#0e8e50', '#06492d', -0.35],
  ];
  losers.forEach((row, index) => {
    const cardX = 40;
    const cardY = 316 + index * 300;
    const cardWidth = 1000;
    const cardHeight = 282;
    const centerX = cardX + cardWidth / 2;
    const centerY = cardY + cardHeight / 2;
    const [gradientStart, gradientEnd, rotation] = cardGradients[index];
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.translate(-centerX, -centerY);

    sentimentTemplateFillRoundRect(ctx, cardX + 11, cardY + 11, cardWidth, cardHeight, 22, '#111111');
    const cardGradient = ctx.createLinearGradient(cardX, cardY, cardX + cardWidth, cardY + cardHeight);
    cardGradient.addColorStop(0, sentimentJitterHex(gradientStart));
    cardGradient.addColorStop(1, sentimentJitterHex(gradientEnd));
    sentimentTemplateRoundRect(ctx, cardX, cardY, cardWidth, cardHeight, 22);
    ctx.fillStyle = cardGradient;
    ctx.fill();

    ctx.save();
    sentimentTemplateRoundRect(ctx, cardX + 6, cardY + 6, cardWidth - 12, cardHeight - 12, 16);
    ctx.clip();

    sentimentTemplateText(ctx, String(index + 1).padStart(2, '0'), cardX + cardWidth - 18, cardY - 55, {
      font: '900 190px Impact,"Arial Black",sans-serif',
      align: 'right',
      baseline: 'top',
      color: 'rgba(255,255,255,.12)',
    });

    const avatarX = cardX + 35;
    const avatarY = cardY + 35;
    sentimentTemplateDrawTabloidAvatar(ctx, avatarImages[index], avatarX, avatarY, 196, 218, row);

    ctx.font = sentimentFont(20, '900');
    const labelWidth = Math.ceil(ctx.measureText(labels[index]).width) + 44;
    sentimentTemplateFillTopLabel(ctx, cardX + 6, cardY + 6, labelWidth, 43, '#ffe238');
    sentimentTemplateText(ctx, labels[index], cardX + 28, cardY + 28, {
      font: sentimentFont(20, '900'),
      color: '#111111',
    });

    const copyX = cardX + 264;
    sentimentTemplateText(ctx, sentimentDisplayName(row.name), copyX, cardY + 42, {
      font: sentimentFont(54, '900'),
      color: '#ffffff',
      shadowOffset: [4, 4],
      shadowColor: '#111111',
    });
    sentimentTemplateText(ctx, sentimentTemplateSignedChange(row), copyX, cardY + 117, {
      font: '900 76px Impact,"Arial Black",Consolas,sans-serif',
      color: '#ffffff',
      shadowOffset: [5, 5],
      shadowColor: '#111111',
    });
    sentimentTemplateText(ctx, row.mentalState, copyX, cardY + 185, { maxWidth: cardWidth - 285,
      font: sentimentFont(27, '900'),
      color: '#ffffff',
    });

    const metaY = cardY + 222;
    const metaOne = `今日表现 ${row.performance || '—'}`;
    const metaTwo = row.recentState || '—';
    ctx.font = sentimentFont(17, '800');
    const oneWidth = Math.min(240, ctx.measureText(metaOne).width + 24);
    const twoWidth = Math.min(130, ctx.measureText(metaTwo).width + 24);
    sentimentTemplateStrokeRoundRect(ctx, copyX, metaY, oneWidth, 32, 6, 'rgba(255,255,255,.65)', 2);
    sentimentTemplateStrokeRoundRect(ctx, copyX + oneWidth + 12, metaY, twoWidth, 32, 6, 'rgba(255,255,255,.65)', 2);
    sentimentTemplateText(ctx, metaOne, copyX + oneWidth / 2, metaY + 16, {
      font: sentimentFont(17, '700'),
      align: 'center',
      color: '#ffffff',
    });
    sentimentTemplateText(ctx, metaTwo, copyX + oneWidth + 12 + twoWidth / 2, metaY + 16, {
      font: sentimentFont(17, '700'),
      align: 'center',
      color: '#ffffff',
    });

    ctx.restore();
    sentimentTemplateStrokeRoundRect(ctx, cardX, cardY, cardWidth, cardHeight, 22, '#ffffff', 6);
    ctx.restore();
  });

  ctx.save();
  ctx.translate(540, 1254);
  ctx.rotate(.5 * Math.PI / 180);
  sentimentTemplateFillRoundRect(ctx, -491, -33, 1000, 82, 0, '#111111');
  sentimentTemplateFillRoundRect(ctx, -500, -41, 1000, 82, 0, '#ffe238');
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(-500, -41, 1000, 82);
  sentimentTemplateText(ctx, '还有谁没上榜？评论区报数！', -473, 0, {
    font: sentimentFont(29, '900'),
    color: '#111111',
  });
  sentimentTemplateText(ctx, '情绪汇总 · 只看今日', 475, 0, {
    font: sentimentFont(20, '900'),
    align: 'right',
    color: '#111111',
  });
  ctx.restore();

  sentimentTemplateText(
    ctx,
    String(data?.disclaimer || '公开数据收集整理，纯属娱乐复盘，不构成任何建议'),
    540,
    1404,
    {
      font: sentimentFont(22, '800'),
      align: 'center',
      color: '#ffffff',
      shadowOffset: [2, 2],
      shadowColor: '#111111',
    },
  );

  return sentimentTemplateFinish(canvas, ctx, data, watermark);
}

function sentimentTemplateStarField(ctx, width, height, seed) {
  const random = sentimentTemplateSeededRandom(seed);
  for (let index = 0; index < 115; index += 1) {
    const x = Math.floor(random() * width);
    const y = Math.floor(random() * height * 0.92);
    const size = index % 13 === 0 ? 2 : 1;
    ctx.fillStyle = index % 9 === 0 ? 'rgba(255,228,161,.8)' : 'rgba(255,255,255,.55)';
    ctx.fillRect(x, y, size, size);
  }
}

function sentimentGameGridMetrics(gridRows, height) {
  const boardY = 504;
  const boardHeaderHeight = 54;
  const boardBottomPadding = 14;
  const rowGap = 8;
  const boardToCalloutGap = 24;
  const calloutY = height - 181;
  const availableBoardHeight = calloutY - boardToCalloutGap - boardY;
  const availableCardHeight = (
    availableBoardHeight - boardHeaderHeight - boardBottomPadding
  ) / Math.max(1, gridRows) - rowGap;
  const cardHeight = Math.max(58, Math.min(96, availableCardHeight));
  const rowStep = cardHeight + rowGap;
  return {
    boardY,
    boardHeaderHeight,
    boardBottomPadding,
    rowGap,
    boardToCalloutGap,
    calloutY,
    cardHeight,
    rowStep,
    boardHeight: boardHeaderHeight + gridRows * rowStep + boardBottomPadding,
  };
}

async function sentimentDrawGameTemplate(data, watermark, imageLoader) {
  const rows = sentimentTemplateSortedRows(data);
  const top = rows.slice(0, 3);
  const rest = rows.slice(3);
  const gridRows = Math.ceil(rest.length / 2);
  const height = 1440 + Math.max(0, gridRows - 8) * 82;
  const grid = sentimentGameGridMetrics(gridRows, height);
  const avatarImages = await sentimentLoadAvatars(rows, imageLoader);
  const palette = sentimentTemplatePalette('game');
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  sentimentTemplateStarField(ctx, canvas.width, canvas.height, `game-stars:${data?.date || ''}`);
  ctx.strokeStyle = '#d7ad4a';
  ctx.lineWidth = 3;
  sentimentTemplateRoundRect(ctx, 16, 16, 1048, height - 32, 28);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,231,159,.35)';
  ctx.lineWidth = 1;
  sentimentTemplateRoundRect(ctx, 25, 25, 1030, height - 50, 22);
  ctx.stroke();

  sentimentTemplateFillRoundRect(ctx, 392, 27, 296, 38, 24, 'rgba(12,37,83,.76)');
  sentimentDrawCenteredText(ctx, `${String(data?.date || '')} · ${rows.length}位博主`, 392, 27, 296, 38, {
    size: 16, minSize: 11, weight: '800', color: '#ffe7a6',
  });
  sentimentDrawCenteredText(ctx, '今日大V波动榜', 175, 72, 730, 82, {
    size: 66, minSize: 42, weight: '900', color: '#fff3c9',
  });

  const loser = rows[rows.length - 1];
  sentimentTemplateFillRoundRect(ctx, 930, 72, 120, 78, 12, 'rgba(9,22,48,.92)');
  sentimentTemplateStrokeRoundRect(ctx, 930, 72, 120, 78, 12, '#7d5b20', 2);
  sentimentDrawCenteredText(ctx, loser?.parsedChange.value < 0 ? '今日跌幅第一' : '今日最低涨幅', 930, 74, 120, 22, {
    size: 13, minSize: 9, weight: '800', color: '#ffe6a1',
  });
  sentimentDrawCenteredText(ctx, loser?.name || '—', 930, 98, 120, 24, {
    size: 19, minSize: 12, weight: '900', color: palette.positive,
  });
  sentimentDrawCenteredText(ctx, loser ? sentimentTemplateSignedChange(loser) : '—', 930, 122, 120, 24, {
    size: 17, minSize: 11, weight: '900', color: palette.negative,
  });

  const heroY = 157;
  const heroGap = 15;
  const heroWidth = (1028 - heroGap * 2) / 3;
  top.forEach((row, index) => {
    const x = 26 + index * (heroWidth + heroGap);
    const tone = sentimentTemplateTone(row);
    sentimentTemplateFillRoundRect(ctx, x, heroY, heroWidth, 328, 19, palette.panel);
    sentimentTemplateStrokeRoundRect(
      ctx,
      x,
      heroY,
      heroWidth,
      328,
      19,
      index === 0 ? '#ffd461' : index === 1 ? '#cbd4df' : '#b87848',
      4,
    );
    if (tone !== 'flat') {
      ctx.fillStyle = sentimentTemplateRgba(
        tone === 'positive' ? palette.positive : palette.negative,
        0.08,
      );
      ctx.fillRect(x + 5, heroY + 5, heroWidth - 10, 318);
    }
    sentimentTemplateFillRoundRect(ctx, x + 12, heroY + 12, 70, 28, 5, index === 0 ? '#ffd461' : '#dce7f7');
    sentimentDrawCenteredText(ctx, `TOP ${index + 1}`, x + 12, heroY + 12, 70, 28, {
      size: 15, minSize: 10, weight: '900', color: '#1a1407',
    });

    const avatarX = x + (heroWidth - 132) / 2;
    const avatarY = heroY + 52;
    sentimentDrawAvatar(ctx, avatarImages[index], avatarX, avatarY, 132, 150, row);
    ctx.beginPath();
    ctx.arc(avatarX + 136, avatarY + 142, 23, 0, Math.PI * 2);
    ctx.fillStyle = index === 0 ? '#f6c64e' : '#dce7f7';
    ctx.fill();
    sentimentDrawCenteredText(ctx, String(index + 1), avatarX + 113, avatarY + 119, 46, 46, {
      size: 29, minSize: 18, weight: '900', color: '#171006',
    });

    sentimentDrawCenteredText(ctx, sentimentDisplayName(row.name), x + 12, heroY + 205, heroWidth - 24, 31, {
      size: 28, minSize: 17, weight: '900', color: '#ffffff',
    });
    sentimentDrawCenteredText(ctx, sentimentTemplateSignedChange(row), x + 12, heroY + 238, heroWidth - 24, 31, {
      size: 28, minSize: 17, weight: '900', color: sentimentTemplateToneColor(row, palette),
    });
    sentimentDrawCenteredText(ctx, `现有实力 ${row.strength || '—'}`, x + 18, heroY + 270, (heroWidth - 45) / 2, 26, {
      size: 17, minSize: 13, weight: '800', color: '#e9f1ff',
    });
    sentimentDrawCenteredText(ctx, `今日表现 ${row.performance || '—'}`, x + heroWidth / 2 + 6, heroY + 270, (heroWidth - 45) / 2, 26, {
      size: 17, minSize: 13, weight: '800', color: '#e9f1ff',
    });
    sentimentDrawLeftText(ctx, `${row.recentState || '—'} · ${row.mentalState || '—'}`, x + 17, heroY + 298, heroWidth - 34, 27, {
      size: 16, minSize: 12, weight: '700', color: '#c7d9f7',
    });
  });

  const boardY = grid.boardY;
  const boardWidth = 988;
  const boardX = 46;
  const boardHeight = grid.boardHeight;
  sentimentTemplateFillRoundRect(ctx, boardX, boardY, boardWidth, boardHeight, 17, 'rgba(10,30,67,.94)');
  sentimentTemplateStrokeRoundRect(ctx, boardX, boardY, boardWidth, boardHeight, 17, '#755922', 2);
  sentimentDrawCenteredText(ctx, '其余博主表现', boardX, boardY + 4, boardWidth, 42, {
    size: 22, minSize: 14, weight: '900', color: '#ffe6a2',
  });
  ctx.fillStyle = 'rgba(255,220,127,.23)';
  ctx.fillRect(boardX + 16, boardY + 45, boardWidth - 32, 1);

  const gap = 12;
  const cardWidth = (boardWidth - 32 - gap) / 2;
  rest.forEach((row, index) => {
    const column = index % 2;
    const line = Math.floor(index / 2);
    const x = boardX + 16 + column * (cardWidth + gap);
    const y = boardY + 55 + line * grid.rowStep;
    const cardHeight = grid.cardHeight;
    const avatarSize = cardHeight;
    const avatarX = x + 43;
    const avatarY = y;
    const copyX = avatarX + avatarSize + 8;
    const changeX = x + cardWidth - 112;
    const copyWidth = changeX - copyX - 100;
    const nameY = y + 3;
    const stateY = nameY;
    const changeY = y + 3;
    const valueY = y + 39;
    const tone = sentimentTemplateTone(row);
    sentimentTemplateFillRoundRect(ctx, x, y, cardWidth, cardHeight, 9, 'rgba(26,52,96,.72)');
    if (tone !== 'flat') {
      ctx.fillStyle = sentimentTemplateRgba(
        tone === 'positive' ? palette.positive : palette.negative,
        0.22,
      );
      ctx.fillRect(x, y, 3, cardHeight);
    }
    sentimentDrawCenteredText(ctx, String(index + 4).padStart(2, '0'), x + 5, y, 38, cardHeight, {
      size: 21, minSize: 14, weight: '900', color: '#7f9cc4',
    });
    sentimentDrawAvatar(ctx, avatarImages[index + 3], avatarX, avatarY, avatarSize, avatarSize, row);
    sentimentDrawLeftText(ctx, sentimentDisplayName(row.name), copyX, nameY, copyWidth, 30, {
      size: 26, minSize: 18, weight: '900', color: '#ffffff',
    });
    sentimentDrawLeftText(ctx, row.recentState || '—', copyX + copyWidth, stateY, 98, 28, {
      size: 20, minSize: 14, weight: '700', color: '#a9c1e4',
    });
    sentimentDrawCenteredText(ctx, sentimentTemplateSignedChange(row), changeX, changeY, 110, 30, {
      size: 26, minSize: 17, weight: '900', color: sentimentTemplateToneColor(row, palette),
    });
    sentimentDrawLeftText(ctx, `现有实力 ${row.strength || '—'} · 今日表现 ${row.performance || '—'}`, copyX, valueY, cardWidth - (copyX - x) - 12, 28, {
      size: 20, minSize: 14, weight: '800', color: sentimentTemplateToneColor(row, palette),
    });
  });

  const calloutY = grid.calloutY;
  sentimentTemplateFillRoundRect(ctx, 50, calloutY, 980, 91, 14, 'rgba(45,38,22,.9)');
  sentimentTemplateStrokeRoundRect(ctx, 50, calloutY, 980, 91, 14, '#a77b2a', 2);
  sentimentTemplateFillRoundRect(ctx, 74, calloutY + 26, 112, 39, 5, '#ffd666');
  sentimentDrawCenteredText(ctx, '评论区投票', 74, calloutY + 26, 112, 39, {
    size: 19, minSize: 12, weight: '900', color: '#1c1506',
  });
  sentimentDrawLeftText(ctx, '明天谁能绝地反弹？', 207, calloutY + 23, 300, 45, {
    size: 23, minSize: 14, weight: '900', color: '#fff1bf',
  });
  sentimentDrawCenteredText(ctx, rows.slice(-2).reverse().map((row,i) => `${i ? 'B' : 'A'}. ${sentimentDisplayName(row.name)}`).join('    ') + '    C. 其他', 500, calloutY + 23, 500, 45, {
    size: 18, minSize: 12, weight: '700', color: '#bbd5ff',
  });

  sentimentDrawCenteredText(
    ctx,
    String(data?.disclaimer || '公开数据收集整理，纯属娱乐复盘，不构成任何建议'),
    44,
    height - 57,
    992,
    34,
    { size: 22, minSize: 15, weight: '800', color: '#a8bcdf' },
  );

  return sentimentTemplateFinish(canvas, ctx, data, watermark);
}

async function drawSentimentTemplate(template, data, watermark = '', imageLoader = loadSentimentImage) {
  if (template === 'cyber') return sentimentDrawCyberTemplate(data, watermark, imageLoader);
  if (template === 'tabloid') return sentimentDrawTabloidTemplate(data, watermark, imageLoader);
  if (template === 'game') return sentimentDrawGameTemplate(data, watermark, imageLoader);
  throw new Error(`未知图片模板：${template}`);
}
