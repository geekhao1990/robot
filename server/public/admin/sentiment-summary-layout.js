const SENTIMENT_HEADERS = ['头像', '昵称', '现有实力', '今日表现', '今日波动', '近期状态', '今日精神状态'];
const SENTIMENT_AVATAR_FILES = {
  '大胡子': 'dahuzi.jpg',
  '大慧慧': 'dahuihui.jpg',
  '韭菜夏姐': 'jiucaixiajie.jpg',
  '王小雨-U': 'wangxiaoyu-u.jpg',
  '孙大鑫': 'sundaxin.jpg',
  '全职小海': 'fulltime-xiaohai.jpg',
  '老徐': 'laoxu.jpg',
  'G界本尊': 'gjie-benzon.jpg',
  '米多宋': 'miduosong.jpg',
  '小张吃饭用缸': 'xiaozhang-chifanyonggang.jpg',
  '接盘哥': 'jiepan-ge.jpg',
  '羊弟': 'yangdi.jpg',
  '牛弟': 'niudi.jpg',
  '野人哥': 'yeren-ge.jpg',
  '小热芭': 'xiaoreba.jpg',
  '秃哥': 'tuge.jpg',
  '土豆哥': 'tudouge.jpg',
  '*大曾子': 'dacengzi.jpg',
  '大曾子': 'dacengzi.jpg',
};

const SENTIMENT_LAYOUT = Object.freeze({
  width: 1080,
  height: 1412,
  padding: 10,
  titleHeight: 58,
  disclaimerHeight: 46,
  marketHeight: 54,
  headerHeight: 54,
  footerHeight: 44,
  bodyHeight: 1134,
  columns: Object.freeze([
    Object.freeze({ key: 'avatar', title: '头像', width: 62 }),
    Object.freeze({ key: 'name', title: '昵称', width: 170 }),
    Object.freeze({ key: 'strength', title: '现有实力', width: 130 }),
    Object.freeze({ key: 'performance', title: '今日表现', width: 136 }),
    Object.freeze({ key: 'change', title: '今日波动', width: 112 }),
    Object.freeze({ key: 'recentState', title: '近期状态', width: 130 }),
    Object.freeze({ key: 'mentalState', title: '今日精神状态', width: 320 }),
  ]),
});

function sentimentLayout(data) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  if (!rows.length) throw new Error('数据表至少需要1行');
  if (rows.length > 40) throw new Error('数据表最多支持40行');
  return {
    ...SENTIMENT_LAYOUT,
    rows,
    rowHeight: SENTIMENT_LAYOUT.bodyHeight / rows.length,
    left: SENTIMENT_LAYOUT.padding,
    top: SENTIMENT_LAYOUT.padding,
    tableWidth: SENTIMENT_LAYOUT.width - SENTIMENT_LAYOUT.padding * 2,
  };
}

function sentimentAvatarUrl(row) {
  const custom = String(row?.avatar || '').trim();
  if (custom) return custom;
  const nickname = String(row?.name || '').trim();
  const filename = SENTIMENT_AVATAR_FILES[nickname];
  return filename ? `/admin/assets/emotion-avatars/${filename}` : '';
}

function sentimentFont(size, weight = '400') {
  return `${weight} ${Math.max(8, size)}px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif`;
}

function sentimentFillBorder(ctx, x, y, width, height, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, 1);
  ctx.fillRect(x, y + height - 1, width, 1);
  ctx.fillRect(x, y, 1, height);
  ctx.fillRect(x + width - 1, y, 1, height);
}

function sentimentWrapLines(ctx, value, maxWidth) {
  const text = String(value ?? '').replace(/\r/g, '');
  if (!text) return [''];
  const lines = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const character of Array.from(paragraph)) {
      const next = line + character;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = character;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines : [''];
}

function sentimentFittedLines(ctx, value, maxWidth, maxHeight, startSize, minSize, weight = '400') {
  for (let size = startSize; size >= minSize; size--) {
    ctx.font = sentimentFont(size, weight);
    const lineHeight = size * 1.16;
    const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight));
    const lines = sentimentWrapLines(ctx, value, maxWidth);
    if (lines.length <= maxLines) return { size, lineHeight, lines };
  }
  ctx.font = sentimentFont(minSize, weight);
  const lineHeight = minSize * 1.16;
  const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight));
  const all = sentimentWrapLines(ctx, value, maxWidth);
  const lines = all.slice(0, maxLines);
  if (all.length > maxLines) {
    let last = lines[maxLines - 1] || '';
    while (last && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return { size: minSize, lineHeight, lines };
}

function sentimentDrawCenteredText(ctx, value, x, y, width, height, options = {}) {
  const text = String(value ?? '');
  if (!text) return;
  const startSize = options.size || 23;
  const fitted = sentimentFittedLines(
    ctx,
    text,
    Math.max(8, width - 6),
    Math.max(10, height - 6),
    startSize,
    options.minSize || Math.min(startSize, 12),
    options.weight || '400',
  );
  ctx.fillStyle = options.color || '#111';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const totalHeight = fitted.lines.length * fitted.lineHeight;
  let lineY = y + height / 2 - totalHeight / 2 + fitted.lineHeight / 2;
  for (const line of fitted.lines) {
    ctx.fillText(line, x + width / 2, lineY);
    lineY += fitted.lineHeight;
  }
}

function sentimentDrawLeftText(ctx, value, x, y, width, height, options = {}) {
  const text = String(value ?? '');
  if (!text) return;
  const startSize = options.size || 21;
  const fitted = sentimentFittedLines(
    ctx,
    text,
    Math.max(8, width - 8),
    Math.max(10, height - 6),
    startSize,
    options.minSize || 10,
    options.weight || '400',
  );
  ctx.fillStyle = options.color || '#111';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const totalHeight = fitted.lines.length * fitted.lineHeight;
  let lineY = y + height / 2 - totalHeight / 2 + fitted.lineHeight / 2;
  for (const line of fitted.lines) {
    ctx.fillText(line, x + 5, lineY);
    lineY += fitted.lineHeight;
  }
}

function sentimentDrawAvatar(ctx, image, x, y, width, height) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.fillStyle = '#d8e8f5';
  ctx.fillRect(x, y, width, height);
  if (image && image.width && image.height) {
    // Cover instead of stretch: grow the image until the full cell is occupied.
    const scale = Math.max(width / image.width, height / image.height);
    const sourceWidth = width / scale;
    const sourceHeight = height / scale;
    const sourceX = Math.max(0, (image.width - sourceWidth) / 2);
    const sourceY = Math.max(0, (image.height - sourceHeight) * 0.31);
    ctx.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height);
  } else {
    const radius = Math.min(width, height) * 0.17;
    ctx.fillStyle = '#416784';
    ctx.beginPath();
    ctx.arc(x + width / 2, y + height * 0.62, Math.min(width, height) * 0.27, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#efd0b8';
    ctx.beginPath();
    ctx.arc(x + width / 2, y + height * 0.38, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function loadSentimentImage(src) {
  return new Promise((resolve, reject) => {
    if (!src || typeof Image !== 'function') return reject(new Error('没有可用头像'));
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('头像加载失败'));
    image.src = src;
  });
}

async function sentimentLoadAvatars(rows, imageLoader) {
  const sources = new Map();
  const unique = Array.from(new Set(rows.map(sentimentAvatarUrl).filter(Boolean)));
  await Promise.all(unique.map(async src => {
    try {
      sources.set(src, await imageLoader(src));
    } catch (_) {
      sources.set(src, null);
    }
  }));
  return rows.map(row => sources.get(sentimentAvatarUrl(row)) || null);
}

async function drawSentimentSummary(data, watermark = '', imageLoader = loadSentimentImage) {
  const layout = sentimentLayout(data);
  const avatarImages = await sentimentLoadAvatars(layout.rows, imageLoader);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  const { width, height, padding: left, top, tableWidth } = layout;
  const right = width - left;
  const titleY = top;
  const disclaimerY = titleY + layout.titleHeight;
  const marketY = disclaimerY + layout.disclaimerHeight;
  const headerY = marketY + layout.marketHeight;
  const bodyY = headerY + layout.headerHeight;
  const footerY = bodyY + layout.bodyHeight;

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);

  // Title
  ctx.fillStyle = '#d31f26';
  ctx.fillRect(left, titleY, tableWidth, layout.titleHeight);
  sentimentFillBorder(ctx, left, titleY, tableWidth, layout.titleHeight, '#a90008');
  sentimentDrawCenteredText(
    ctx,
    `${String(data?.date || '').trim()} 情绪汇总`.trim(),
    left,
    titleY,
    tableWidth,
    layout.titleHeight,
    { size: 44, minSize: 24, weight: '800', color: '#fff' },
  );

  // Disclaimer
  ctx.fillStyle = '#fff';
  ctx.fillRect(left, disclaimerY, tableWidth, layout.disclaimerHeight);
  sentimentFillBorder(ctx, left, disclaimerY, tableWidth, layout.disclaimerHeight, '#c7c7c7');
  ctx.fillStyle = '#9d9d9d';
  ctx.fillRect(left, disclaimerY + layout.disclaimerHeight - 1, tableWidth, 1);
  sentimentDrawCenteredText(
    ctx,
    '本内容为公开数据收集整理，纯属娱乐复盘，不构成任何建议！',
    left,
    disclaimerY,
    tableWidth,
    layout.disclaimerHeight,
    { size: 28, minSize: 18, weight: '800' },
  );

  // Market bar
  const market = data?.market || {};
  const marketItems = [
    ['沪', market.shanghai],
    ['深', market.shenzhen],
    ['创', market.chinext],
    ['科创', market.star],
    ['中位数', market.median],
  ];
  const weights = [1, 1, 1, 1.15, 1.2];
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(left, marketY, tableWidth, layout.marketHeight);
  let marketX = left;
  marketItems.forEach(([label, value], index) => {
    const cellWidth = tableWidth * weights[index] / weightTotal;
    const labelText = `${label}：`;
    ctx.font = sentimentFont(25, '700');
    const labelWidth = ctx.measureText(labelText).width;
    ctx.font = sentimentFont(28, '800');
    const valueText = String(value || '—');
    const valueWidth = Math.min(cellWidth - labelWidth - 10, ctx.measureText(valueText).width);
    const totalWidth = labelWidth + valueWidth;
    const contentX = marketX + (cellWidth - totalWidth) / 2;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#111';
    ctx.font = sentimentFont(25, '700');
    ctx.fillText(labelText, contentX, marketY + layout.marketHeight / 2);
    ctx.fillStyle = '#d01d2b';
    ctx.font = sentimentFont(28, '800');
    if (ctx.measureText(valueText).width <= cellWidth - labelWidth - 10) {
      ctx.fillText(valueText, contentX + labelWidth, marketY + layout.marketHeight / 2);
    } else {
      sentimentDrawCenteredText(ctx, valueText, marketX, marketY, cellWidth, layout.marketHeight, {
        size: 28, minSize: 15, weight: '800', color: '#d01d2b',
      });
    }
    if (index < marketItems.length - 1) {
      ctx.fillStyle = '#c7c7c7';
      ctx.fillRect(marketX + cellWidth - 1, marketY, 1, layout.marketHeight);
    }
    marketX += cellWidth;
  });
  sentimentFillBorder(ctx, left, marketY, tableWidth, layout.marketHeight, '#c7c7c7');
  ctx.fillStyle = '#9d9d9d';
  ctx.fillRect(left, marketY + layout.marketHeight - 1, tableWidth, 1);

  // Table header
  ctx.fillStyle = '#cfe4f9';
  ctx.fillRect(left, headerY, tableWidth, layout.headerHeight);
  let columnX = left;
  layout.columns.forEach(column => {
    sentimentDrawCenteredText(ctx, column.title, columnX, headerY, column.width, layout.headerHeight, {
      size: 23, minSize: 17, weight: '800', color: '#111',
    });
    columnX += column.width;
  });
  sentimentFillBorder(ctx, left, headerY, tableWidth, layout.headerHeight, '#9a9a9a');

  // Rows fill the complete remaining area, regardless of recognized row count.
  const bodyScale = Math.min(1, Math.max(0.64, layout.rowHeight / 63));
  layout.rows.forEach((row, rowIndex) => {
    const rowY = bodyY + rowIndex * layout.rowHeight;
    const change = String(row.change || '').replace(/[−－]/g, '-').replace(/[＋]/g, '+');
    const numericChange = Number((change.match(/[+-]?\d+(?:\.\d+)?/) || [])[0]);
    const negative = Number.isFinite(numericChange) && numericChange < 0;
    ctx.fillStyle = negative ? '#b8ec9b' : '#f6b3bb';
    ctx.fillRect(left, rowY, tableWidth, layout.rowHeight);
    ctx.fillStyle = '#fff';
    ctx.fillRect(left, rowY, layout.columns[0].width + layout.columns[1].width, layout.rowHeight);

    columnX = left;
    layout.columns.forEach(column => {
      const x = columnX;
      const y = rowY;
      const width = column.width;
      const height = layout.rowHeight;
      if (column.key === 'avatar') {
        sentimentDrawAvatar(ctx, avatarImages[rowIndex], x, y, width, height);
      } else if (column.key === 'mentalState') {
        sentimentDrawLeftText(ctx, row[column.key], x, y, width, height, {
          size: 21 * bodyScale,
          minSize: 10,
        });
      } else {
        sentimentDrawCenteredText(ctx, row[column.key], x, y, width, height, {
          size: (column.key === 'change' ? 24 : 23) * bodyScale,
          minSize: 10,
          color: column.key === 'name' ? '#153b82' : '#111',
        });
      }
      columnX += width;
    });

    // Shared 1px grid, including the first white columns.
    ctx.fillStyle = '#a7a7a7';
    ctx.fillRect(left, rowY, tableWidth, 1);
    columnX = left;
    for (const column of layout.columns) {
      ctx.fillRect(columnX, rowY, 1, layout.rowHeight);
      columnX += column.width;
    }
    ctx.fillRect(right - 1, rowY, 1, layout.rowHeight);
  });

  // Footer
  ctx.fillStyle = '#fff';
  ctx.fillRect(left, footerY, tableWidth, layout.footerHeight);
  sentimentFillBorder(ctx, left, footerY, tableWidth, layout.footerHeight, '#9d9d9d');
  sentimentDrawCenteredText(
    ctx,
    '备注：以上数据来自各博主每日更新或反推，数据可能存在一定差异，仅供娱乐！',
    left,
    footerY,
    tableWidth,
    layout.footerHeight,
    { size: 28, minSize: 18, weight: '800' },
  );

  if (String(watermark || '').trim()) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-25 * Math.PI / 180);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(80,85,85,.085)';
    const label = String(watermark).trim();
    const fontSize = Math.min(92, 760 / Math.max(1, Array.from(label).length));
    ctx.font = sentimentFont(fontSize, '800');
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  return canvas;
}
