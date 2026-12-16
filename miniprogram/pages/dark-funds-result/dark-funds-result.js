const api = require('../../utils/api');
const config = require('../../utils/config');
const store = require('../../utils/store');
const { darkFundError } = require('../../utils/dark-fund-error');
const { rollingHistory, snapshotLabel, sessionLabel, snapshotDataTime, historyChart, historySummary, historyFor } = require('../../utils/dark-fund-history');
const { exportPeriodFlow } = require('../../utils/period-flow-image');
const { exactAmount, posterMetrics } = require('../../utils/dark-fund-poster');
const { showRewardedPreview } = require('../../utils/rewarded-preview');
const { decorateGoldRecord } = require('../../utils/gold-finger-record');
const {
  KLINE_WINDOWS,
  buildKlineModel,
  formatMoney,
  formatPercent,
  formatVolume,
  priceText,
  toneClass,
} = require('../../utils/dark-fund-kline');

const YELLOW = '#ffe50a';
const TREND_AREA_RED = '#ff3833';
const TREND_AREA_GREEN = '#00b65b';
const KLINE_SCALE = 1.5;
const KLINE_BASE_HEIGHT = 244;
const KLINE_HEIGHT = KLINE_BASE_HEIGHT * KLINE_SCALE;
const KLINE_FORMER_PAGE_INSET = 40;
const KLINE_COLORS = {
  background: '#000000',
  text: '#d9dce0',
  axisText: '#7f858d',
  grid: '#1b1e22',
  border: '#2b2f34',
  crosshair: '#ffffff',
  crosshairLabel: '#2f78d6',
  up: '#ff3833',
  down: '#00b65b',
  volumeUp: 'rgba(255, 56, 51, 0.86)',
  volumeDown: 'rgba(0, 182, 91, 0.86)',
  volumePurple: 'rgba(177, 92, 255, 0.86)',
  neutral: 'rgba(125, 133, 143, 0.42)',
  amber: '#ffae00',
  amberLine: 'rgba(255, 174, 0, 0.82)',
  ema10: '#d56eff',
  ema20: '#ffae00',
  ema50: '#38d878',
  ema200: '#7d8590',
  ma5: '#ffae00',
  ma10: '#2ea9ff',
  ma20: '#d56eff',
  sky: '#39b9ef',
  stop: '#ff7b32',
};

function klineScale(value) {
  return Math.round(value * KLINE_SCALE);
}

function klineGeometry(width) {
  const axisWidth = Math.min(58, Math.max(46, Math.round(Math.max(0, width - KLINE_FORMER_PAGE_INSET) * 0.16)));
  const plotLeft = 6;
  const plotRight = Math.max(plotLeft + 40, width - axisWidth);
  return {
    plotLeft,
    plotRight,
    plotWidth: plotRight - plotLeft,
    axisWidth,
    mainTop: 0,
    mainBottom: klineScale(126),
    chartTop: klineScale(40),
    chartBottom: klineScale(120),
    volumeTop: klineScale(126),
    volumeBottom: klineScale(160),
    flowTop: klineScale(160),
    flowBottom: klineScale(194),
    darkTop: klineScale(194),
    darkBottom: klineScale(230),
    timeTop: klineScale(230),
    timeBottom: KLINE_HEIGHT,
  };
}

function drawRoundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function chooseUnit(values) {
  return values.some((value) => Math.abs(Number(value) || 0) >= 100000000)
    ? { divisor: 100000000, label: '亿元', suffix: '亿', digits: 2 }
    : { divisor: 10000, label: '万元', suffix: '万', digits: 1 };
}

function formatByUnit(value, unit, suffix = false) {
  return formatRoundedUnit(roundedUnitValue(value, unit), unit, suffix);
}

function roundedUnitValue(value, unit) {
  const factor = 10 ** unit.digits;
  const number = Number(value) || 0;
  const scaled = Math.abs(number) / unit.divisor * factor;
  const rounded = Math.sign(number) * Math.round(scaled + Number.EPSILON * scaled) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatRoundedUnit(value, unit, suffix = false) {
  const text = value.toFixed(unit.digits).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
  return `${text}${suffix ? unit.suffix : ''}`;
}

function independentMainGroup(row, unit, suffix = false) {
  const main = roundedUnitValue(row.main, unit);
  const listed = roundedUnitValue(row.listed, unit);
  const grey = roundedUnitValue(row.grey, unit);
  return {
    mainValue: main,
    listedValue: listed,
    greyValue: grey,
    mainText: formatRoundedUnit(main, unit, suffix),
    listedText: formatRoundedUnit(listed, unit, suffix),
    greyText: formatRoundedUnit(grey, unit, suffix),
  };
}

function formatGroup(row, keys) {
  const unit = chooseUnit(keys.map((key) => row[key]));
  const output = {};
  keys.forEach((key) => { output[`${key}Text`] = formatByUnit(row[key], unit, true); });
  return output;
}

function withBars(items) {
  const max = Math.max(...items.map((item) => Math.abs(item.value)), 1);
  return items.map((item) => ({
    ...item,
    height: Math.max(12, Math.round(Math.abs(item.value) / max * 120)),
    positive: item.value >= 0,
  }));
}

// The reference has two separate panels: the main-fund pair and retail flow.
// All period tabs use this geometry; historical sheets keep withBars.
function withDayBars(items) {
  const mainMaximum = Math.max(...items.slice(0, 2).map((item) => Math.abs(item.value)), 1);
  const centers = [12.5, 37.5, 75];
  return items.map((item, index) => {
    const maximum = index < 2 ? mainMaximum : Math.max(Math.abs(item.value), 1);
    const height = item.value === 0 ? 0 : Math.max(0.4, Math.abs(item.value) / maximum * 26.4);
    const positive = item.value >= 0;
    return { ...item, positive, height, center: centers[index], labelOffset: (positive ? 53 : 47) + height };
  });
}

function marketStockCode(code) {
  const value = String(code || '').replace(/^(sh|sz)/i, '');
  return `${/^[569]/.test(value) ? 'sh' : 'sz'}${value}`;
}

function periodFlow(result, size) {
  const end = result.days[result.days.length - 1].tradeDate;
  const rows = historyFor(result).filter(row => row.tradeDate <= end).slice(-size);
  const fields = ['main', 'listed', 'grey'];
  if (rows.length !== size || rows.some(row => fields.some(key => row[key] == null || !Number.isFinite(Number(row[key]))))) {
    return { flowHasData: false, unitLabel: '', summary: [], dayBars: [] };
  }
  // Sum source precision first. Never reconstruct main from the two components.
  const totals = Object.fromEntries(fields.map(key => [key, rows.reduce((sum, row) => sum + Number(row[key]), 0)]));
  const unit = chooseUnit(Object.values(totals));
  return {
    flowHasData: true, unitLabel: unit.label,
    summary: [{ label: `${size > 1 ? size + '日' : ''}主力净流入`, value: totals.main }, { label: `${size > 1 ? size + '日' : ''}散户流入`, value: -totals.main }]
      .map(item => ({ ...item, text: formatByUnit(item.value, unit), positive: item.value >= 0 })),
    dayBars: withDayBars([{ label: '主力明盘', value: totals.listed }, { label: '主力暗盘', value: totals.grey }, { label: '散户流入', value: -totals.main }]
      .map(item => ({ ...item, text: formatByUnit(item.value, unit) }))),
  };
}

function hybridStockName(name, initials) {
  const stockName = String(name || '').trim();
  const letters = String(initials || '').replace(/[^a-z]/gi, '').toUpperCase();
  if (!stockName) return letters;
  if (stockName.length <= 2 || !letters) return stockName;
  return `${stockName.slice(0, 2)}${letters.slice(2) || stockName.slice(2)}`;
}

function klineVolumeTag(row) {
  if (row.volColor === 'BLUE') return { label: '放量涨', tone: 'up' };
  if (row.volColor === 'RED') return { label: '放量跌', tone: 'down' };
  if (row.volColor === 'PURPLE') return { label: '地量', tone: 'purple' };
  return null;
}

function klineSignalTag(row) {
  if (row.signal === 'BUY') return { label: '趋势突破', tone: 'up' };
  if (row.signal === 'TRIM') return { label: `乖离减仓${row.trimTier ? ` T${row.trimTier}` : ''}`, tone: 'amber' };
  if (row.signal === 'SELL') return { label: '趋势走弱', tone: 'down' };
  return null;
}

function klineLegend(model, row, showExtended) {
  if (model.hasQuant) {
    return [
      { key: 'ema10', label: 'EMA10', value: priceText(row.ema10, model.priceDecimals), color: KLINE_COLORS.ema10 },
      { key: 'ema20', label: 'EMA20', value: priceText(row.ema20, model.priceDecimals), color: KLINE_COLORS.ema20 },
      { key: 'ema50', label: 'EMA50', value: priceText(row.ema50, model.priceDecimals), color: KLINE_COLORS.ema50 },
    ];
  }
  return [
    { key: 'ma5', label: 'MA5', value: priceText(row.ma5, model.priceDecimals), color: KLINE_COLORS.ma5 },
    { key: 'ma10', label: 'MA10', value: priceText(row.ma10, model.priceDecimals), color: KLINE_COLORS.ma10 },
    { key: 'ma20', label: 'MA20', value: priceText(row.ma20, model.priceDecimals), color: KLINE_COLORS.ma20 },
  ];
}

function klineLevelItems(model, showExtended) {
  const ladder = model.srLadder;
  if (!ladder || !(Number(ladder.s1) > 0)) return [];
  const decimals = model.priceDecimals;
  const price = value => priceText(value, decimals);
  const items = [];
  if (Array.isArray(ladder.huntZone) && ladder.huntZone.length >= 2) {
    items.push({ key: 'hunt', label: '回踩低吸区', text: `[${price(ladder.huntZone[0])}, ${price(ladder.huntZone[1])}]`, tone: 'sky' });
  }
  if (ladder.r1 > 0) items.push({ key: 'r1', label: '短压', text: price(ladder.r1), tone: 'amber' });
  items.push({ key: 's1', label: '支撑', text: price(ladder.s1), tone: 'sky' });
  if (ladder.sl > 0) items.push({ key: 'sl', label: '止损', text: price(ladder.sl), tone: 'stop' });
  if (showExtended) {
    if (ladder.r2 > 0) items.push({ key: 'r2', label: '强压', text: price(ladder.r2), tone: 'muted' });
    if (ladder.poc > 0) items.push({ key: 'poc', label: '中枢', text: price(ladder.poc), tone: 'muted' });
    if (ladder.s2 > 0) items.push({ key: 's2', label: '强撑', text: price(ladder.s2), tone: 'muted' });
  }
  return items;
}

function buildKlineView(result, model, row, options) {
  if (!row) return null;
  const decimals = model.priceDecimals;
  const volumeTag = klineVolumeTag(row);
  const signalTag = klineSignalTag(row);
  return {
    date: row.date,
    openText: priceText(row.open, decimals),
    highText: priceText(row.high, decimals),
    lowText: priceText(row.low, decimals),
    closeText: priceText(row.close, decimals),
    changeText: formatPercent(row.changePct),
    changeTone: toneClass(row.changePct),
    gsLabel: row.gsMeta.label,
    gsTone: row.gsMeta.tone,
    gsTrigger: row.gsMeta.trigger,
    gsIntraday: row.gsIntraday,
    hasGs: row.gs >= 1 && row.gs <= 4,
    amountText: formatVolume(row.dollarVol),
    hasAmount: row.dollarVol !== null,
    volRatioText: row.volRatio > 0 ? `(${Math.round(row.volRatio)}%)` : '',
    volumeTag,
    pocketPivot: row.pocketPivot,
    signalTag,
    riskVolDump: row.riskVolDump || (model.signalRisk && row.date === result.tradeDate),
    darkText: formatMoney(row.grey),
    darkTone: toneClass(row.grey),
    hasDark: row.grey !== null,
    mainText: formatMoney(row.main),
    mainTone: toneClass(row.main),
    hasMain: row.main !== null,
    listedText: formatMoney(row.listed),
    listedTone: toneClass(row.listed),
    hasListed: row.listed !== null,
    legend: klineLegend(model, row, options.showExtended),
    levelItems: klineLevelItems(model, options.showExtended),
    adjustLabel: model.adjustLabel,
    isIntradayEstimate: model.isIntradayEstimate,
  };
}

function klinePaneTitle(context, x, y, segments, maxWidth = 0) {
  const visible = segments.filter(segment => segment && (segment.text || segment.arrow));
  if (!visible.length) return;
  const boxWidth = maxWidth > 0 ? maxWidth : 300;
  const innerWidth = Math.max(30, boxWidth - 10);
  const boxHeight = 18;
  const centerY = y + 9;
  const groupGap = 8;
  let fontSize = 10.5;
  let metrics = [];
  const measure = () => {
    let total = 0;
    metrics = visible.map((segment, index) => {
      context.font = `${segment.fontWeight || 400} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      const candidates = Array.isArray(segment.reserve) ? segment.reserve : [segment.text || ''];
      const textWidth = Math.max(0, ...candidates.map(text => context.measureText(String(text == null ? '' : text)).width));
      const gap = index === 0 ? 0 : Math.max(0, Number.isFinite(segment.gap) ? segment.gap : groupGap);
      const arrowWidth = segment.arrow || segment.reserveArrow ? 9 : 0;
      total += gap + textWidth + arrowWidth;
      return { gap, textWidth, arrowWidth };
    });
    return total;
  };
  let totalWidth = measure();
  while (totalWidth > innerWidth && fontSize > 8.5) {
    fontSize = Math.max(8.5, Math.round((fontSize - 0.25) * 100) / 100);
    totalWidth = measure();
  }
  context.save();
  if (maxWidth) {
    context.beginPath();
    context.rect(x, y, maxWidth, boxHeight + 1);
    context.clip();
  }
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  let cursor = x + 5;
  visible.forEach((segment, index) => {
    const item = metrics[index];
    cursor += item.gap;
    const textX = cursor;
    let renderedWidth = 0;
    if (segment.text) {
      context.font = `${segment.fontWeight || 400} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      context.fillStyle = segment.color || KLINE_COLORS.text;
      context.fillText(segment.text, textX, centerY);
      renderedWidth = context.measureText(segment.text).width;
    }
    if (segment.arrow) {
      const arrowX = textX + renderedWidth + 3;
      drawPaneArrow(context, arrowX, centerY, segment.arrow === 'up',
        segment.arrow === 'up' ? KLINE_COLORS.up : KLINE_COLORS.down);
    }
    cursor = textX + item.textWidth + item.arrowWidth;
  });
  context.restore();
}

function drawKlineSeries(context, rows, xAt, yAt, key, color, width = 1, dash = []) {
  context.save();
  context.beginPath();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(dash);
  let started = false;
  for (let index = 0; index < rows.length; index += 1) {
    const value = rows[index][key];
    if (!Number.isFinite(value)) {
      started = false;
      continue;
    }
    const x = xAt(index);
    const y = yAt(value);
    if (!started) {
      context.moveTo(x, y);
      started = true;
    } else {
      context.lineTo(x, y);
    }
  }
  context.stroke();
  context.restore();
}

function klineToneColor(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.000001) return '#767c84';
  return number > 0 ? KLINE_COLORS.up : KLINE_COLORS.down;
}

function drawPaneArrow(context, x, centerY, up, color) {
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 1.4;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(x + 3, centerY + 4);
  context.lineTo(x + 3, centerY - 4);
  context.stroke();
  context.beginPath();
  if (up) {
    context.moveTo(x, centerY - 1);
    context.lineTo(x + 3, centerY - 4.5);
    context.lineTo(x + 6, centerY - 1);
  } else {
    context.moveTo(x, centerY + 1);
    context.lineTo(x + 3, centerY + 4.5);
    context.lineTo(x + 6, centerY + 1);
  }
  context.stroke();
  context.restore();
}

function paneArrowTone(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return '';
  return current > previous ? 'up' : 'down';
}

function drawGsWaterdrop(context, cx, top, isG) {
  const width = 16;
  const height = 19;
  const sx = width / 52;
  const sy = height / 62;
  context.save();
  context.translate(cx - 26 * sx, top);
  if (isG) {
    context.scale(sx, sy);
  } else {
    context.translate(0, 61 * sy);
    context.scale(sx, -sy);
  }
  context.beginPath();
  context.moveTo(26, 3);
  context.bezierCurveTo(22.6, 9, 6, 22.7, 6, 37);
  context.bezierCurveTo(6, 48.7, 14.9, 58, 26, 58);
  context.bezierCurveTo(37.1, 58, 46, 48.7, 46, 37);
  context.bezierCurveTo(46, 22.7, 29.4, 9, 26, 3);
  context.closePath();
  context.fillStyle = isG ? '#ffff00' : '#00f100';
  context.fill();
  context.restore();
  context.save();
  context.fillStyle = isG ? '#ff5a2b' : '#003c00';
  context.font = '800 10px "Arial Black", "Bahnschrift", "PingFang SC", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(isG ? 'G' : 'S', cx, top + height * (isG ? 0.60 : 0.39));
  context.restore();
}

function drawKlineAxisLabel(context, x, y, width, text, background, textColor = '#ffffff') {
  context.save();
  context.font = '600 10px "Bahnschrift", "PingFang SC", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  drawRoundRect(context, x, y - 9, width, 18, 4);
  context.fillStyle = background;
  context.fill();
  context.fillStyle = textColor;
  context.fillText(text, x + width / 2, y);
  context.restore();
}

function drawKlineSlotText(context, text, x, y, width, font, color, align = 'left') {
  if (width <= 0) return;
  context.save();
  context.beginPath();
  context.rect(x, y - 11.25, width, 22.5);
  context.clip();
  context.font = font;
  context.fillStyle = color;
  context.textAlign = align;
  context.textBaseline = 'middle';
  context.fillText(text, align === 'right' ? x + width : x, y);
  context.restore();
}

function drawKlineHeaderOverlay(context, geometry, model, selected, showMa) {
  const left = geometry.plotLeft + 7.5;
  const innerWidth = Math.max(100, geometry.plotWidth - 15);
  const tone = klineToneColor(selected.changePct);
  const quoteY = 17.5;
  const currentWidth = innerWidth * 0.46;
  const quoteWidth = (innerWidth - currentWidth) / 3;
  const labelWidth = 16;
  const priceWidth = Math.max(60, Math.round(currentWidth * 0.49));
  const changeWidth = Math.max(0, currentWidth - labelWidth - priceWidth);
  drawKlineSlotText(context, '现', left, quoteY, labelWidth,
    '600 11.25px -apple-system, "PingFang SC", sans-serif', '#8b9096');
  drawKlineSlotText(context, priceText(selected.close, model.priceDecimals), left + labelWidth, quoteY, priceWidth,
    '800 20px "Bahnschrift", "PingFang SC", sans-serif', tone);
  drawKlineSlotText(context, formatPercent(selected.changePct), left + labelWidth + priceWidth, quoteY, changeWidth,
    '600 11.875px "Bahnschrift", "PingFang SC", sans-serif', tone);
  let cursor = left + currentWidth;
  [
    ['开', priceText(selected.open, model.priceDecimals)],
    ['高', priceText(selected.high, model.priceDecimals)],
    ['低', priceText(selected.low, model.priceDecimals)],
  ].forEach(([label, value]) => {
    drawKlineSlotText(context, label, cursor, quoteY, 14,
      '600 11.25px -apple-system, "PingFang SC", sans-serif', '#8b9096');
    drawKlineSlotText(context, value, cursor + 14, quoteY, Math.max(0, quoteWidth - 15),
      '600 11.875px "Bahnschrift", "PingFang SC", sans-serif', '#d4d7db');
    cursor += quoteWidth;
  });
  if (!showMa) return;
  const legend = klineLegend(model, selected, false);
  const legendWidth = innerWidth / Math.max(1, legend.length);
  const legendY = 38.75;
  legend.forEach((item, index) => {
    drawKlineSlotText(context, `${item.label} ${item.value}`, left + index * legendWidth, legendY, legendWidth - 2.5,
      '600 11.25px "Bahnschrift", "PingFang SC", sans-serif', item.color);
  });
}

function renderTripleKlineChart(context, width, options) {
  const model = options.model;
  const rows = model.rows;
  if (!rows.length) return;
  const geometry = klineGeometry(width);
  const plotLeft = geometry.plotLeft;
  const plotRight = geometry.plotRight;
  const plotWidth = geometry.plotWidth;
  const step = plotWidth / rows.length;
  const bodyWidth = Math.max(1.4, Math.min(13, step * 0.62));
  const xAt = index => plotLeft + (index + 0.5) * step;
  const foundSelectedIndex = rows.findIndex(row => row.date === options.selectedDate);
  const selectedIndex = foundSelectedIndex >= 0 ? foundSelectedIndex : rows.length - 1;
  const decimals = model.priceDecimals;
  context.clearRect(0, 0, width, KLINE_HEIGHT);
  context.fillStyle = KLINE_COLORS.background;
  context.fillRect(0, 0, width, KLINE_HEIGHT);
  context.textBaseline = 'middle';

  const mainValues = [];
  for (const row of rows) {
    mainValues.push(row.low, row.high);
    if (options.showMa) {
      const keys = model.hasQuant
        ? ['ema10', 'ema20', 'ema50', ...(options.showExtended ? ['ema200'] : [])]
        : ['ma5', 'ma10', 'ma20'];
      keys.forEach(key => {
        if (Number.isFinite(row[key])) mainValues.push(row[key]);
      });
    }
  }
  let mainMin = Math.min(...mainValues);
  let mainMax = Math.max(...mainValues);
  if (!Number.isFinite(mainMin) || !Number.isFinite(mainMax)) {
    mainMin = 0;
    mainMax = 1;
  }
  const mainSpan = Math.max(mainMax - mainMin, Math.abs(mainMax) * 0.01, 0.01);
  mainMin -= mainSpan * 0.10;
  mainMax += mainSpan * 0.08;
  const mainTopInner = geometry.chartTop;
  const mainBottomInner = geometry.chartBottom;
  const mainY = value => mainTopInner + (mainMax - value) / (mainMax - mainMin) * (mainBottomInner - mainTopInner);

  const listedValuesVisible = rows.map(row => row.listed).filter(Number.isFinite);
  const listedMaximum = Math.max(1, ...listedValuesVisible.map(value => Math.abs(value)));
  const flowHeight = geometry.flowBottom - geometry.flowTop;
  const flowZero = geometry.flowTop + flowHeight * 0.72;
  const flowAmplitude = flowHeight * 0.24;
  const flowY = value => flowZero - value / listedMaximum * flowAmplitude;

  const volumeMaximum = Math.max(1, ...rows.flatMap(row => [row.dollarVol, row.avgDvol20d]).filter(Number.isFinite));
  const volumeHeight = geometry.volumeBottom - geometry.volumeTop;
  const volumeBase = geometry.volumeBottom - 2.5;
  const volumeAmplitude = Math.max(5, volumeBase - geometry.volumeTop - 20);
  const volumeY = value => volumeBase - Math.max(0, Number(value) || 0) / volumeMaximum * volumeAmplitude;

  const darkValues = rows.map(row => row.grey).filter(Number.isFinite);
  const darkMaximum = Math.max(1, ...darkValues.map(value => Math.abs(value)));
  const darkHeight = geometry.darkBottom - geometry.darkTop;
  const darkZero = geometry.darkTop + darkHeight * 0.72;
  const darkAmplitude = darkHeight * 0.24;
  const darkY = value => darkZero - value / darkMaximum * darkAmplitude;

  const cumulativeValues = rows.map(row => row.cumulativeGrey).filter(Number.isFinite);
  let cumulativeMin = cumulativeValues.length ? Math.min(...cumulativeValues) : 0;
  let cumulativeMax = cumulativeValues.length ? Math.max(...cumulativeValues) : 1;
  if (cumulativeMax === cumulativeMin) {
    cumulativeMax += Math.max(Math.abs(cumulativeMax) * 0.05, 1);
    cumulativeMin -= Math.max(Math.abs(cumulativeMin) * 0.05, 1);
  }
  const cumulativeTop = geometry.darkTop + 20;
  const cumulativeBottom = geometry.darkBottom - 2.5;
  const cumulativeY = value => cumulativeTop + (cumulativeMax - value) / (cumulativeMax - cumulativeMin) * (cumulativeBottom - cumulativeTop);

  const tickIndexes = [...new Set([0, Math.round((rows.length - 1) * 0.25), Math.round((rows.length - 1) * 0.5),
    Math.round((rows.length - 1) * 0.75), rows.length - 1])].filter(index => index >= 0 && index < rows.length);
  const selected = rows[selectedIndex];
  const selectedX = xAt(selectedIndex);

  context.save();
  context.strokeStyle = KLINE_COLORS.grid;
  context.lineWidth = 1;
  tickIndexes.forEach(index => {
    const x = xAt(index);
    context.beginPath();
    context.moveTo(x, geometry.chartTop);
    context.lineTo(x, geometry.darkBottom);
    context.stroke();
  });
  [0, 1, 2, 3, 4].forEach(part => {
    const y = geometry.chartTop + (geometry.mainBottom - geometry.chartTop) * part / 4;
    context.beginPath();
    context.moveTo(plotLeft, y);
    context.lineTo(plotRight, y);
    context.stroke();
  });
  [
    volumeBase,
    geometry.volumeBottom,
    flowZero,
    geometry.flowBottom,
    darkZero,
    geometry.darkBottom,
  ].forEach(y => {
    context.beginPath();
    context.moveTo(plotLeft, y);
    context.lineTo(plotRight, y);
    context.stroke();
  });
  context.restore();

  context.save();
  context.strokeStyle = KLINE_COLORS.border;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(plotRight + 0.5, 0);
  context.lineTo(plotRight + 0.5, geometry.darkBottom);
  context.moveTo(0, geometry.mainBottom + 0.5);
  context.lineTo(width, geometry.mainBottom + 0.5);
  context.moveTo(0, geometry.volumeBottom + 0.5);
  context.lineTo(width, geometry.volumeBottom + 0.5);
  context.moveTo(0, geometry.flowBottom + 0.5);
  context.lineTo(width, geometry.flowBottom + 0.5);
  context.moveTo(0, geometry.darkBottom + 0.5);
  context.lineTo(width, geometry.darkBottom + 0.5);
  context.stroke();
  context.restore();

  const supportLines = [];
  const ladder = model.srLadder;
  if (options.showSr && ladder && Number(ladder.s1) > 0) {
    const startX = xAt(Math.max(0, rows.length - 24)) - step * 0.5;
    if (Array.isArray(ladder.huntZone) && ladder.huntZone.length >= 2
      && Number(ladder.huntZone[0]) > 0 && Number(ladder.huntZone[1]) > Number(ladder.huntZone[0])) {
      const top = mainY(ladder.huntZone[1]);
      const bottom = mainY(ladder.huntZone[0]);
      context.save();
      context.fillStyle = 'rgba(14, 165, 233, 0.13)';
      context.fillRect(startX, top, plotRight - startX, Math.max(1.5, bottom - top));
      context.strokeStyle = 'rgba(2, 132, 199, 0.65)';
      context.strokeRect(startX + 0.5, top + 0.5, Math.max(1, plotRight - startX - 1), Math.max(1, bottom - top - 1));
      context.restore();
    }
    supportLines.push(
      { price: ladder.r1, title: '压力', color: KLINE_COLORS.amber, dash: [4, 3] },
      { price: ladder.s1, title: '支撑', color: KLINE_COLORS.sky, dash: [] },
      { price: ladder.sl, title: '止损', color: KLINE_COLORS.stop, dash: [1.5, 3] }
    );
    if (options.showExtended) {
      supportLines.push(
        { price: ladder.r2, title: '强压', color: 'rgba(180, 83, 9, 0.56)', dash: [4, 3] },
        { price: ladder.poc, title: '中枢', color: 'rgba(180, 83, 9, 0.56)', dash: [1.5, 3] },
        { price: ladder.s2, title: '强撑', color: 'rgba(2, 132, 199, 0.56)', dash: [1.5, 3] }
      );
    }
  }

  context.save();
  context.beginPath();
  context.rect(plotLeft, geometry.chartTop, plotWidth, geometry.mainBottom - geometry.chartTop);
  context.clip();
  rows.forEach((row, index) => {
    const x = xAt(index);
    const up = row.close >= row.open;
    const color = up ? KLINE_COLORS.up : KLINE_COLORS.down;
    const highY = mainY(row.high);
    const lowY = mainY(row.low);
    const openY = mainY(row.open);
    const closeY = mainY(row.close);
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, highY);
    context.lineTo(x, lowY);
    context.stroke();
    context.fillStyle = color;
    context.fillRect(x - bodyWidth / 2, Math.min(openY, closeY), bodyWidth, Math.max(1, Math.abs(openY - closeY)));
  });
  if (options.showMa) {
    if (model.hasQuant) {
      drawKlineSeries(context, rows, xAt, mainY, 'ema10', KLINE_COLORS.ema10);
      drawKlineSeries(context, rows, xAt, mainY, 'ema20', KLINE_COLORS.ema20);
      drawKlineSeries(context, rows, xAt, mainY, 'ema50', KLINE_COLORS.ema50);
      if (options.showExtended) drawKlineSeries(context, rows, xAt, mainY, 'ema200', KLINE_COLORS.ema200, 1, [3, 3]);
    } else {
      drawKlineSeries(context, rows, xAt, mainY, 'ma5', KLINE_COLORS.ma5);
      drawKlineSeries(context, rows, xAt, mainY, 'ma10', KLINE_COLORS.ma10);
      drawKlineSeries(context, rows, xAt, mainY, 'ma20', KLINE_COLORS.ma20);
    }
  }
  if (supportLines.length) {
    const lineStart = xAt(Math.max(0, rows.length - 24)) - step * 0.5;
    supportLines.forEach(line => {
      if (!(Number(line.price) > 0)) return;
      const y = mainY(line.price);
      if (y < geometry.mainTop || y > geometry.mainBottom) return;
      context.save();
      context.strokeStyle = line.color;
      context.lineWidth = 1;
      context.setLineDash(line.dash);
      context.beginPath();
      context.moveTo(lineStart, y);
      context.lineTo(plotRight, y);
      context.stroke();
      context.restore();
    });
  }
  if (options.showSignals) {
    rows.forEach((row, index) => {
      const event = model.signals.get(row.date);
      if (!event) return;
      const x = xAt(index);
      const highY = mainY(row.high);
      const lowY = mainY(row.low);
      if (event.signal === 'BUY') {
        const y = Math.min(geometry.chartBottom - 17.5, lowY + 11.25);
        context.fillStyle = KLINE_COLORS.up;
        context.beginPath();
        context.moveTo(x, y - 5);
        context.lineTo(x - 5, y + 3.75);
        context.lineTo(x + 5, y + 3.75);
        context.closePath();
        context.fill();
        context.font = '600 11.25px -apple-system, "PingFang SC", sans-serif';
        context.textAlign = 'center';
        context.fillText('突', x, y + 13.75);
      } else if (event.signal === 'SELL') {
        const y = Math.max(geometry.chartTop + 17.5, highY - 11.25);
        context.fillStyle = KLINE_COLORS.down;
        context.beginPath();
        context.moveTo(x, y + 5);
        context.lineTo(x - 5, y - 3.75);
        context.lineTo(x + 5, y - 3.75);
        context.closePath();
        context.fill();
        context.font = '600 11.25px -apple-system, "PingFang SC", sans-serif';
        context.textAlign = 'center';
        context.fillText('弱', x, y - 13.75);
      } else if (event.signal === 'TRIM') {
        const y = Math.max(geometry.chartTop + 12.5, highY - 15);
        const label = event.trimTier ? `减${event.trimTier}` : '减';
        context.fillStyle = KLINE_COLORS.amber;
        context.beginPath();
        context.arc(x, y, 7.5, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = '#ffffff';
        context.font = '600 10px -apple-system, "PingFang SC", sans-serif';
        context.textAlign = 'center';
        context.fillText(label, x, y + 0.6);
      }
    });
  }
  if (options.showGs) {
    rows.forEach((row, index) => {
      if (!row.gsMeta || !row.gsMeta.marker) return;
      const x = xAt(index);
      const isG = row.gs === 3;
      const top = isG
        ? Math.min(geometry.chartBottom - 19, mainY(row.low) + 4)
        : Math.max(geometry.chartTop + 1, mainY(row.high) - 18);
      drawGsWaterdrop(context, x, top, isG);
    });
  }
  context.restore();

  context.save();
  context.beginPath();
  context.rect(plotLeft, geometry.volumeTop, plotWidth, volumeHeight);
  context.clip();
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.dollarVol) || row.dollarVol <= 0) return;
    const x = xAt(index);
    const y = volumeY(row.dollarVol);
    let color = KLINE_COLORS.neutral;
    if (row.volColor === 'BLUE') color = KLINE_COLORS.volumeUp;
    else if (row.volColor === 'RED') color = KLINE_COLORS.volumeDown;
    else if (row.volColor === 'PURPLE') color = KLINE_COLORS.volumePurple;
    context.fillStyle = color;
    context.fillRect(x - Math.max(1, step * 0.34), y, Math.max(2, step * 0.68), Math.max(1, volumeBase - y));
  });
  if (model.hasQuant) {
    drawKlineSeries(context, rows, xAt, volumeY, 'avgDvol20d', KLINE_COLORS.amberLine, 1, [2, 3]);
  }
  context.restore();

  context.save();
  context.beginPath();
  context.rect(plotLeft, geometry.flowTop, plotWidth, flowHeight);
  context.clip();
  context.save();
  context.strokeStyle = KLINE_COLORS.border;
  context.setLineDash([4, 4]);
  context.beginPath();
  context.moveTo(plotLeft, flowZero);
  context.lineTo(plotRight, flowZero);
  context.stroke();
  context.restore();
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.listed)) return;
    const x = xAt(index);
    const y = flowY(row.listed);
    const top = Math.min(flowZero, y);
    const height = Math.max(1, Math.abs(flowZero - y));
    context.fillStyle = row.listed > 0 ? KLINE_COLORS.volumeUp
      : row.listed < 0 ? KLINE_COLORS.volumeDown : KLINE_COLORS.neutral;
    context.fillRect(x - Math.max(1, step * 0.34), top, Math.max(2, step * 0.68), height);
  });
  context.restore();

  context.save();
  context.beginPath();
  context.rect(plotLeft, geometry.darkTop, plotWidth, darkHeight);
  context.clip();
  context.save();
  context.strokeStyle = KLINE_COLORS.border;
  context.setLineDash([4, 4]);
  context.beginPath();
  context.moveTo(plotLeft, darkZero);
  context.lineTo(plotRight, darkZero);
  context.stroke();
  context.restore();
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.grey)) return;
    const x = xAt(index);
    const y = darkY(row.grey);
    const top = Math.min(darkZero, y);
    const height = Math.max(1, Math.abs(darkZero - y));
    context.fillStyle = row.grey > 0 ? KLINE_COLORS.up
      : row.grey < 0 ? KLINE_COLORS.down : KLINE_COLORS.neutral;
    context.fillRect(x - Math.max(1, step * 0.34), top, Math.max(2, step * 0.68), height);
  });
  drawKlineSeries(context, rows, xAt, cumulativeY, 'cumulativeGrey', KLINE_COLORS.amber, 2);
  context.restore();

  const supportLabelRows = supportLines
    .filter(line => Number(line.price) > 0)
    .map(line => ({ ...line, y: mainY(line.price) }))
    .filter(line => line.y >= geometry.chartTop + 7.5 && line.y <= geometry.chartBottom - 7.5)
    .sort((a, b) => a.y - b.y);
  let supportLabelCursor = geometry.chartTop + 8.75;
  const supportLabelRowsPlaced = supportLabelRows.map((line) => {
    const y = Math.min(geometry.chartBottom - 8.75, Math.max(line.y, supportLabelCursor));
    supportLabelCursor = y + 18.75;
    return { ...line, y };
  });

  context.save();
  context.fillStyle = KLINE_COLORS.axisText;
  context.font = '10px "Bahnschrift", "PingFang SC", sans-serif';
  context.textAlign = 'right';
  const axisTextRight = width - 3;
  for (let part = 0; part <= 4; part += 1) {
    const value = mainMax - (mainMax - mainMin) * part / 4;
    const y = Math.min(geometry.chartBottom, Math.max(geometry.chartTop + 6.25,
      geometry.chartTop + (geometry.chartBottom - geometry.chartTop) * part / 4));
    if (supportLabelRowsPlaced.some(label => Math.abs(label.y - y) < 15)) continue;
    context.fillText(priceText(value, decimals), axisTextRight, y);
  }
  context.fillText(formatVolume(volumeMaximum), axisTextRight, geometry.volumeTop + 20);
  context.fillText('0', axisTextRight, geometry.volumeBottom - 3.75);
  context.fillText(formatMoney(listedMaximum), axisTextRight, geometry.flowTop + 15);
  context.fillText('0', axisTextRight, flowZero);
  context.fillText(formatMoney(-listedMaximum), axisTextRight, geometry.flowBottom - 3.75);
  context.fillText(formatMoney(darkMaximum), axisTextRight, geometry.darkTop + 15);
  context.fillText('0', axisTextRight, darkZero);
  context.fillText(formatMoney(-darkMaximum), axisTextRight, geometry.darkBottom - 3.75);
  context.restore();

  supportLabelRowsPlaced.forEach(line => {
    const labelText = line.color === KLINE_COLORS.amber || line.color === KLINE_COLORS.sky ? '#080a0c' : '#ffffff';
    drawKlineAxisLabel(context, plotRight + 1, line.y, geometry.axisWidth - 2,
      `${line.title} ${priceText(line.price, decimals)}`, line.color, labelText);
  });

  const volumeRatio = selected.volRatio > 0 ? `${Math.round(selected.volRatio)}%` : '--';
  const previousRow = selectedIndex > 0 ? rows[selectedIndex - 1] : null;
  const listedArrow = previousRow ? paneArrowTone(selected.listed, previousRow.listed) : '';
  const darkArrow = previousRow ? paneArrowTone(selected.grey, previousRow.grey) : '';
  const cumulativeStart = rows[0] && rows[0].date ? rows[0].date.slice(5) : selected.date.slice(5);
  const volumeLabels = rows.map(row => formatVolume(row.dollarVol));
  const averageVolumeLabels = rows.map(row => formatVolume(row.avgDvol20d));
  const volumeRatioLabels = rows.map(row => row.volRatio > 0 ? `${Math.round(row.volRatio)}%` : '--');
  const listedLabels = rows.map(row => formatMoney(row.listed));
  const darkAmountLabels = rows.map(row => formatMoney(row.grey));
  const cumulativeAmountLabels = rows.map(row => formatMoney(row.cumulativeGrey));
  klinePaneTitle(context, plotLeft + 5, geometry.volumeTop + 2.5, [
    { text: '成交额：', color: '#8f959d', fontWeight: 400 },
    { text: formatVolume(selected.dollarVol), reserve: volumeLabels, color: '#e5e7ea', fontWeight: 400, gap: 0 },
    { text: '20日均：', color: '#8f959d', fontWeight: 400 },
    { text: formatVolume(selected.avgDvol20d), reserve: averageVolumeLabels, color: KLINE_COLORS.amber, fontWeight: 400, gap: 0 },
    { text: '成交量/50日均量：', color: '#8f959d', fontWeight: 400 },
    { text: volumeRatio, reserve: volumeRatioLabels, color: '#d7d9dd', fontWeight: 400, gap: 0 },
  ], plotWidth - 10);

  klinePaneTitle(context, plotLeft + 5, geometry.flowTop + 2.5, [
    { text: '大单金额：', color: '#8f959d', fontWeight: 400 },
    { text: formatMoney(selected.listed), reserve: listedLabels, color: klineToneColor(selected.listed), fontWeight: 400, arrow: listedArrow, reserveArrow: true, gap: 0 },
  ], plotWidth - 10);

  klinePaneTitle(context, plotLeft + 5, geometry.darkTop + 2.5, [
    { text: '主力暗盘1日：', color: '#8f959d', fontWeight: 400 },
    { text: formatMoney(selected.grey), reserve: darkAmountLabels, color: klineToneColor(selected.grey), fontWeight: 400, arrow: darkArrow, reserveArrow: true, gap: 0 },
    { text: `${cumulativeStart} 起累计：`, color: '#8f959d', fontWeight: 400 },
    { text: formatMoney(selected.cumulativeGrey), reserve: cumulativeAmountLabels, color: klineToneColor(selected.cumulativeGrey), fontWeight: 400, gap: 0 },
  ], plotWidth - 10);
  drawKlineHeaderOverlay(context, geometry, model, selected, options.showMa);
  const volumeTag = klineVolumeTag(selected);
  if (volumeTag) {
    const tone = volumeTag.tone === 'up' ? KLINE_COLORS.up
      : volumeTag.tone === 'down' ? KLINE_COLORS.down
        : volumeTag.tone === 'purple' ? '#7c3aed' : '#64748b';
    drawKlineAxisLabel(context, plotLeft + 5, geometry.timeTop + 8.75, 35, volumeTag.label, tone);
  }
  const showCrosshair = Number.isFinite(options.touchY) && options.touchY >= 0 && options.touchY <= geometry.darkBottom;
  if (showCrosshair) {
    const inMainChart = options.touchY >= geometry.chartTop && options.touchY <= geometry.chartBottom;
    const crosshairPriceY = inMainChart ? options.touchY : mainY(selected.close);
    const crosshairPrice = inMainChart
      ? mainMax - (options.touchY - geometry.chartTop) / (geometry.chartBottom - geometry.chartTop) * (mainMax - mainMin)
      : selected.close;
    context.save();
    context.strokeStyle = KLINE_COLORS.crosshair;
    context.lineWidth = 1;
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(selectedX, geometry.chartTop);
    context.lineTo(selectedX, geometry.darkBottom);
    context.moveTo(plotLeft, crosshairPriceY);
    context.lineTo(plotRight, crosshairPriceY);
    context.stroke();
    context.restore();
    const priceLabelY = Math.max(geometry.chartTop + 9, Math.min(geometry.chartBottom - 9, crosshairPriceY));
    drawKlineAxisLabel(context, plotRight + 1, priceLabelY, geometry.axisWidth - 2,
      priceText(crosshairPrice, decimals), KLINE_COLORS.crosshairLabel);
  }

  context.save();
  context.fillStyle = KLINE_COLORS.axisText;
  context.font = '10px "Bahnschrift", "PingFang SC", sans-serif';
  context.textAlign = 'center';
  const dateTicks = [];
  tickIndexes.forEach((index, position) => {
    const x = Math.min(plotRight - 20, Math.max(plotLeft + (volumeTag ? 65 : 20), xAt(index)));
    if (!dateTicks.length || x - dateTicks[dateTicks.length - 1].x >= 32) {
      dateTicks.push({ index, x });
    } else if (position === tickIndexes.length - 1) {
      dateTicks[dateTicks.length - 1] = { index, x };
    }
  });
  dateTicks.forEach(({ index, x }) => {
    context.fillText(rows[index].date.slice(5), x, geometry.timeTop + 8.75);
  });
  context.restore();
  if (showCrosshair) {
    const dateWidth = 66;
    const dateX = Math.min(plotRight - dateWidth, Math.max(plotLeft, selectedX - dateWidth / 2));
    drawKlineAxisLabel(context, dateX, geometry.timeTop + 8.75, dateWidth,
      selected.date.replace(/-/g, '/'), KLINE_COLORS.crosshairLabel);
  }
}

Page({
  data: {
    loading: true,
    error: '',
    result: null,
    unitLabel: '',
    summary: [],
    dayBars: [],
    flowHasData: false,
    flowImages: {},
    flowPreview: null,
    trendPanels: [],
    trendView: 3,
    rows: [],
    historyBars: [],
    historySelected: null,
    historyModal: false,
    goldPreviewLoading: false,
    watchlistSaved: false,
    watchlistSaving: false,
    goldPreviewModal: false,
    goldPreviewRecords: [],
    goldPreviewIsToday: false,
    historyScroll: 0,
    historyEarlierVisible: false,
    historyTodayVisible: false,
    klineWindow: 30,
    klineWindows: KLINE_WINDOWS,
    klineHasData: false,
    klineHasQuant: false,
    klineHasFlow: false,
    klineHasDark: false,
    klineHasGs: false,
    klineShowMa: true,
    klineShowSr: true,
    klineShowSignals: true,
    klineShowExtended: false,
    klineShowGs: true,
    klineSubMode: 'flow',
    klineLayersOpen: false,
    klineView: null,
    klineInfoModal: false,
    klineLoading: false,
    klineError: '',
    detailPage: 1,
    detailPages: 1,
    detailTotal: 0,
    fundView: 'main',
    detailView: 'core',
    posterGenerating: false,
    posterPath: '',
    isOfficial: false,
    skeletonRows: [1, 2, 3, 4, 5],
  },
  onLoad(options) {
    this._unloaded = false;
    this.skipResultAd = String(options && options.skipAd || '') === '1';
    const currentUser = store.getUser();
    const isOfficial = !!(currentUser && currentUser.official === true);
    const requestedPoster = String(options && options.poster || '');
    this.autoPosterWithoutQr = isOfficial && requestedPoster === 'noqr';
    this.autoPosterWithQr = requestedPoster === 'qr';
    this.setData({ isOfficial });
    this.loadCloseAds();
    const watchedCode = String(options?.watch || '');
    if (/^\d{6}$/.test(watchedCode)) {
      api.getWatchedStock(watchedCode)
        .then(({ result, orderId, rankingDate }) => {
          if (this._unloaded) return;
          this.watchlistSource = { orderId, rankingDate };
          this.setData({ watchlistSaved: true });
          this.applyResult(result);
        })
        .catch(error => this.setData({ loading: false, error: darkFundError(error, '自选股加载失败') }));
      return;
    }
    const rankingStockCode = String(options && options.ranking || '').replace(/\D/g, '').slice(0, 6);
    if (rankingStockCode) {
      api.getDarkFundRankingResult(rankingStockCode)
        .then((payload) => {
          const result = payload && payload.result;
          if (!result || result.type !== 'close_snapshot' || !Array.isArray(result.days) || !result.days.length) throw new Error('榜单数据不存在');
          this.watchlistSource = { rankingDate: result.tradeDate };
          this.applyResult(result);
          this.loadWatchlistState(result.stockCode);
        })
        .catch((error) => this.setData({ loading: false, error: darkFundError(error, '加载失败，接口未返回错误详情') }));
      return;
    }
    this.orderId = String(options && options.id || '');
    if (!this.orderId) return this.setData({ loading: false, error: '查询结果不存在' });
    api.getDarkFundOrder(this.orderId)
      .then((order) => {
        const result = order && order.snapshot && order.snapshot.result;
        if (!result || result.type !== 'close_snapshot' || !Array.isArray(result.days) || !result.days.length) throw new Error('查询结果不存在');
        this.watchlistSource = { orderId: this.orderId };
        this.applyResult(result);
        this.loadWatchlistState(result.stockCode);
      })
      .catch((error) => this.setData({ loading: false, error: darkFundError(error, '加载失败，接口未返回错误详情') }));
  },
  loadWatchlistState(code) {
    if (!store.isLogin()) return;
    this.setData({ watchlistSaving: true });
    api.getStockWatchlist().then(({ list }) => {
      if (!this._unloaded) this.setData({ watchlistSaved: list.some(item => item.stockCode === code) });
    }).catch(() => {}).finally(() => {
      if (!this._unloaded) this.setData({ watchlistSaving: false });
    });
  },
  toggleWatchlist() {
    const code = this.data.result?.stockCode;
    if (!code || this.data.watchlistSaving) return;
    if (!store.isLogin()) return wx.navigateTo({ url: '/pages/login/login' });
    const save = !this.data.watchlistSaved;
    this.setData({ watchlistSaving: true });
    api.setWatchedStock(code, save, save ? this.watchlistSource : undefined).then(({ saved }) => {
      if (this._unloaded) return;
      this.setData({ watchlistSaved: saved });
      wx.showToast({ title: saved ? '已加入自选' : '已移出自选', icon: 'none' });
    }).catch(error => {
      if (!this._unloaded) wx.showToast({ title: darkFundError(error, '操作失败，请稍后再试'), icon: 'none' });
    }).finally(() => {
      if (!this._unloaded) this.setData({ watchlistSaving: false });
    });
  },
  loadCloseAds() {
    api.getAppSettings().then((settings) => {
      if (this._unloaded) return;
      const interstitialId = String((settings && settings.darkFundsCloseInterstitialAdUnitId) || config.darkFundsCloseInterstitialAdUnitId || '');
      if (!this.skipResultAd) this.showCloseInterstitial(interstitialId);
    }).catch(() => {});
  },
  showCloseInterstitial(adUnitId) {
    if (this._unloaded || this.closeInterstitialAd) return;
    if (!/^adunit-/i.test(String(adUnitId || '')) || typeof wx.createInterstitialAd !== 'function') return;
    try {
      const ad = wx.createInterstitialAd({ adUnitId });
      this.closeInterstitialAd = ad;
      Promise.resolve(ad.show()).catch(() => (typeof ad.load === 'function'
        ? Promise.resolve(ad.load()).then(() => { if (!this._unloaded) return ad.show(); }).catch(() => {})
        : undefined));
    } catch (error) {}
  },
  onUnload() {
    this._unloaded = true;
    this.clearKlineTouchTimer();
    if (this.goldPreviewAd) this.goldPreviewAd.cancel();
    this.goldPreviewAd = null;
    if (this.closeInterstitialAd && typeof this.closeInterstitialAd.destroy === 'function') this.closeInterstitialAd.destroy();
    this.closeInterstitialAd = null;
  },
  async openGoldPreview() {
    if (this._unloaded || this.data.goldPreviewLoading || this.data.goldPreviewModal) return;
    this.setData({ goldPreviewLoading: true });
    try {
      const settings = await api.getAppSettings();
      if (this._unloaded) return;
      if (settings.reviewModeEnabled === true || settings.goldFingerEntryEnabled === false) {
        wx.showToast({ title: '金手指入口暂未开放', icon: 'none' });
        return;
      }
      if (!await require('../../utils/paid-access').ensureAccess('gold') || this._unloaded) return;
      const adUnitId = typeof settings.goldRewardedVideoAdUnitId === 'string'
        ? settings.goldRewardedVideoAdUnitId : config.goldRewardedVideoAdUnitId;
      const user = await store.syncMe();
      if (this._unloaded) return;
      const exempt = require('../../utils/access-policy').rewardedAdExempt(user);
      const rewardedRequired = !exempt && /^adunit-/i.test(String(adUnitId || ''));
      this.goldPreviewAd = rewardedRequired ? showRewardedPreview(wx, adUnitId) : null;
      const status = rewardedRequired ? await this.goldPreviewAd.promise : 'completed';
      this.goldPreviewAd = null;
      if (this._unloaded || status === 'cancelled') return;
      if (status === 'skipped') {
        wx.showToast({ title: '完整观看广告后可查看', icon: 'none' });
        return;
      }
      // completed 和 unavailable 都继续查看；没有激励广告时直接放行。
      if (status !== 'completed' && status !== 'unavailable') return;
      const payload = await api.getGoldFingerPreview();
      if (this._unloaded) return;
      const record = payload && payload.record;
      if (!record) {
        wx.showToast({ title: '金手指数据正在更新', icon: 'none' });
        return;
      }
      this.setData({
        goldPreviewModal: true,
        goldPreviewIsToday: payload.isToday === true,
        goldPreviewRecords: [decorateGoldRecord(record)],
      });
    } catch (error) {
      if (!this._unloaded) wx.showToast({ title: error && error.statusCode === 401 ? '请先登录后查看' : '金手指加载失败，请稍后重试', icon: 'none' });
    } finally {
      if (!this._unloaded) this.setData({ goldPreviewLoading: false });
    }
  },
  closeGoldPreview() {
    this.setData({ goldPreviewModal: false });
  },
  applyResult(result) {
    const days = result.days.slice().sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    result.days = days;
    result.dataTimeLabel = snapshotLabel(result).replace('快照时间未知', '时间未知');
    result.displayDataTime = snapshotDataTime(result);
    result.sessionLabel = sessionLabel(result);
    this.flowImageJobs = new Map();
    this.periodFlows = { main: periodFlow(result, 1), trend3: periodFlow(result, 3), trend5: periodFlow(result, 5) };
    const historyBars = historyChart(result).map(row => {
      const unit = chooseUnit([row.main, row.listed, row.grey]);
      const amounts = independentMainGroup(row, unit);
      return { ...row, unitLabel: unit.label,
        flowSummary: [{label:'主力净流入',value:row.main},{label:'散户流入',value:-row.main}].map(item=>({...item,text:formatByUnit(item.value,unit),positive:item.value>=0})),
        flowBars: withBars([{label:'主力明盘',value:row.listed,text:amounts.listedText},{label:'主力暗盘',value:row.grey,text:amounts.greyText},{label:'散户流入',value:-row.main,text:formatByUnit(-row.main,unit)}]),
        tierMetrics: row.metrics.slice(3),
      };
    });
    const detailRows = historyBars.slice().reverse().map((row) => {
      const mainUnit = chooseUnit([row.main, row.grey, row.listed]);
      return {
        ...row,
        displayDate: row.tradeDate.slice(5),
        ...independentMainGroup(row, mainUnit, true),
        ...formatGroup(row, ['super_large', 'large', 'middle', 'small']),
      };
    });
    result.displayName = hybridStockName(result.stockName, result.stockInitials);
    this.detailRows = detailRows;
    const rows = detailRows.slice(0, 7);
    this.setData({ detailPage: 1, detailPages: Math.max(1, Math.ceil(detailRows.length / 7)), detailTotal: detailRows.length });
    result.displayCode = marketStockCode(result.stockCode);
    this.trends = { trend3: rollingHistory(result, 3), trend5: rollingHistory(result, 5) };
    const trendPanels = [3, 5].map(size => {
      const series = this.trends[`trend${size}`];
      const latest = series[series.length - 1];
      const hasData = !!latest && latest.value !== null;
      const unit = chooseUnit([hasData ? latest.value : 0]);
      return { size, id: `trendCanvas${size}`, unit, hasData, positive: !hasData || latest.value >= 0,
        text: hasData ? formatByUnit(latest.value, unit, true) : '—' };
    });
    const klineWindow = KLINE_WINDOWS.includes(Number(this.data.klineWindow)) ? Number(this.data.klineWindow) : 30;
    const klineModel = buildKlineModel(result, klineWindow);
    const selectedKlineRow = klineModel.rows[klineModel.rows.length - 1] || null;
    const klineOptions = { showExtended: false };
    const klineView = buildKlineView(result, klineModel, selectedKlineRow, klineOptions);
    const klineSubMode = klineModel.hasFlow ? 'flow' : 'volume';
    const klineLoading = klineModel.rows.length === 0;
    this.klineModel = klineModel;
    this.klineSelectedDate = selectedKlineRow ? selectedKlineRow.date : '';
    this.klineLoadingCode = '';
    this.clearKlineTouchTimer();
    this.klineTouchY = null;
    this._klineCanvas = null;
    this.setData({ historySummary: historySummary(result) });
    this.setData({
      historyBars,
      historySelected: historyBars[historyBars.length - 1],
      historyScroll: Math.max(0, historyBars.length * 36),
      historyModal: false,
      loading: false,
      result,
      flowImages: {},
      fundView: 'main',
      trendView: 3,
      ...this.periodFlows.main,
      trendPanels,
      rows,
      klineWindow,
      klineHasData: klineModel.rows.length > 0,
      klineHasQuant: klineModel.hasQuant,
      klineHasFlow: klineModel.hasFlow,
      klineHasDark: klineModel.hasDark,
      klineHasGs: klineModel.hasGs,
      klineShowMa: true,
      klineShowSr: true,
      klineShowSignals: true,
      klineShowExtended: false,
      klineShowGs: true,
      klineSubMode,
      klineLayersOpen: false,
      klineView,
      klineInfoModal: false,
      klineLoading,
      klineError: '',
    }, () => {
      wx.nextTick(() => this.prepareFlowImage('main').catch(() => {}));
      wx.nextTick(() => this.measureHistory());
      wx.nextTick(() => this.drawTrends());
      wx.nextTick(() => this.drawTripleKline());
      if (klineLoading) wx.nextTick(() => this.loadMissingKline(result));
      if (this.autoPosterWithoutQr) {
        this.autoPosterWithoutQr = false;
        wx.nextTick(() => this.generateSharePoster({ currentTarget: { dataset: { noQr: 'true' } } }));
      } else if (this.autoPosterWithQr) {
        this.autoPosterWithQr = false;
        wx.nextTick(() => this.generateSharePoster({ currentTarget: { dataset: {} } }));
      }
    });
  },
  showDayFlowInfo() {
    wx.showModal({
      title: '主力流向',
      content: '主力净流入使用接口原值，散户流入取其相反数。各项独立四舍五入，显示金额相加可能有尾差。3日、5日按最近相应交易日的原始金额累计后取舍。红色表示流入，绿色表示流出。左侧两柱共用刻度，右侧散户柱单独缩放，跨区请以标注金额比较。金额单位见标题。',
      showCancel: false,
      confirmText: '知道了',
    });
  },
  switchFundView(event) {
    const fundView = String(event.currentTarget.dataset.view || 'main');
    if (!['main', 'trend3', 'trend5'].includes(fundView) || fundView === this.data.fundView) return;
    this.setData({ fundView, ...this.periodFlows[fundView] }, () => this.prepareFlowImage(fundView).catch(() => {}));
  },
  prepareFlowImage(view) {
    const flow = this.periodFlows[view];
    if (this._unloaded || !flow.flowHasData) return Promise.resolve('');
    if (this.data.flowImages[view]) return Promise.resolve(this.data.flowImages[view]);
    const jobs = this.flowImageJobs;
    if (jobs.has(view)) return jobs.get(view);
    // Finish exporting one bitmap before repainting the same canvas for another period.
    const job = (this.flowExportQueue || Promise.resolve()).then(async () => {
      if (this._unloaded || jobs !== this.flowImageJobs) return '';
      const file = await exportPeriodFlow(this, flow, view, { dark: true });
      if (!file || this._unloaded || jobs !== this.flowImageJobs) return '';
      this.setData({ flowImages: { ...this.data.flowImages, [view]: file } });
      return file;
    }).finally(() => jobs.delete(view));
    this.flowExportQueue = job.catch(() => {});
    jobs.set(view, job);
    return job;
  },
  async previewPeriodFlow() {
    const view = this.data.fundView;
    if (this.flowPreviewPending) return;
    this.flowPreviewPending = true;
    try {
      const file = await this.prepareFlowImage(view);
      if (file && !this._unloaded && this.data.fundView === view) {
        this.setData({ flowPreview: file });
      }
    } catch (error) {
      if (!this._unloaded) wx.showToast({ title: '图片暂未打开，请重试', icon: 'none' });
    } finally {
      this.flowPreviewPending = false;
    }
  },
  closeFlowPreview() {
    if (this.data.flowPreview) this.setData({ flowPreview: null });
  },
  switchDetailView(event) {
    this.setData({ detailView: event.currentTarget.dataset.view === 'orders' ? 'orders' : 'core' });
  },
  switchTrendView(event) {
    const trendView = Number(event.currentTarget.dataset.size);
    if (![3, 5].includes(trendView) || trendView === this.data.trendView) return;
    this.setData({ trendView }, () => wx.nextTick(() => this.drawTrends()));
  },
  changeDetailPage(event) {
    const page = this.data.detailPage + Number(event.currentTarget.dataset.step);
    if (page < 1 || page > this.data.detailPages) return;
    this.setData({ detailPage: page, rows: this.detailRows.slice((page - 1) * 7, page * 7) });
  },
  openHistoryDay(event) {
    const index = Number(event.currentTarget.dataset.index);
    const row = this.data.historyBars[index];
    if (row) this.setData({ historySelected: row, historyModal: true });
  },
  stepHistoryDay(event) {
    const index = this.data.historySelected.index + Number(event.currentTarget.dataset.step);
    if (this.data.historyBars[index]) this.setData({ historySelected: this.data.historyBars[index], historyScroll: Math.max(0, (index - 4) * 36) });
  },
  closeHistoryDay() { this.setData({ historyModal: false }); },
  onHistoryScroll(event) {
    this._historyScrollLeft = Number(event.detail.scrollLeft) || 0;
    this.updateHistoryEdges();
  },
  updateHistoryEdges() {
    if (!this._historyWidth) return;
    const total = this.data.historyBars.length * 36;
    const left = Math.min(Math.max(0, this._historyScrollLeft || 0), Math.max(0, total - this._historyWidth));
    this.setData({ historyEarlierVisible: left >= 36, historyTodayVisible: left + this._historyWidth <= total - 36 });
  },
  measureHistory() {
    wx.createSelectorQuery().in(this).select('.history-scroll').boundingClientRect().exec(rects => {
      if (!rects || !rects[0]) return;
      this._historyWidth = rects[0].width;
      if (this._historyScrollLeft == null) this._historyScrollLeft = this.data.historyScroll;
      this.updateHistoryEdges();
    });
  },
  navigateHistory(event) {
    const target = event.currentTarget.dataset.edge === 'earlier' ? 0 : this.data.historyBars.length * 36;
    this.setData({ historyScroll: this._historyScrollLeft || 0 }, () => this.setData({ historyScroll: target }));
  },
  stopHistoryTap() {},
  setKlineSelected(date, forceView = false) {
    const model = this.klineModel;
    if (!model || !model.rows.length) return null;
    const row = model.rows.find(item => item.date === date) || model.rows[model.rows.length - 1];
    if (!row) return null;
    const changed = this.klineSelectedDate !== row.date;
    this.klineSelectedDate = row.date;
    if (changed || forceView) {
      const klineView = buildKlineView(this.data.result, model, row, { showExtended: this.data.klineShowExtended });
      this.setData({ klineView });
    }
    this.drawTripleKline();
    return row;
  },
  toggleKlineOption(event) {
    const field = {
      ma: 'klineShowMa',
      sr: 'klineShowSr',
      signals: 'klineShowSignals',
      extended: 'klineShowExtended',
      gs: 'klineShowGs',
    }[event.currentTarget.dataset.option];
    if (!field || !this.klineModel) return;
    const next = !this.data[field];
    this.setData({ [field]: next }, () => {
      if (field === 'klineShowExtended') {
        const row = this.klineModel.rows.find(item => item.date === this.klineSelectedDate)
          || this.klineModel.rows[this.klineModel.rows.length - 1];
        if (row) this.setData({ klineView: buildKlineView(this.data.result, this.klineModel, row, { showExtended: next }) });
      }
      this.drawTripleKline();
    });
  },
  toggleKlineLayers() {
    this.setData({ klineLayersOpen: !this.data.klineLayersOpen });
  },
  switchKlineWindow(event) {
    const days = Number(event.currentTarget.dataset.days);
    if (!KLINE_WINDOWS.includes(days) || days === this.data.klineWindow || !this.data.result) return;
    this.clearKlineTouchTimer();
    const model = buildKlineModel(this.data.result, days);
    this.klineModel = model;
    const selectedRow = model.rows.find(row => row.date === this.klineSelectedDate) || model.rows[model.rows.length - 1] || null;
    this.klineSelectedDate = selectedRow ? selectedRow.date : '';
    this.klineTouchY = null;
    const subMode = model.hasFlow ? 'flow' : 'volume';
    this.setData({
      klineWindow: days,
      klineHasData: model.rows.length > 0,
      klineHasQuant: model.hasQuant,
      klineHasFlow: model.hasFlow,
      klineHasDark: model.hasDark,
      klineHasGs: model.hasGs,
      klineSubMode: subMode,
      klineLayersOpen: false,
      klineView: buildKlineView(this.data.result, model, selectedRow, { showExtended: this.data.klineShowExtended }),
    }, () => this.drawTripleKline());
  },
  toggleKlineSubMode(event) {
    if (!this.data.klineHasQuant || !this.data.klineHasFlow) return;
    const mode = event.currentTarget.dataset.mode === 'volume' ? 'volume' : 'flow';
    if (mode === this.data.klineSubMode) return;
    this.setData({ klineSubMode: mode }, () => this.drawTripleKline());
  },
  showKlineInfo() {
    this.setData({ klineInfoModal: true, klineLayersOpen: false });
  },
  closeKlineInfo() {
    this.setData({ klineInfoModal: false });
  },
  clearKlineTouchTimer() {
    if (this._klineTouchResetTimer != null) {
      clearTimeout(this._klineTouchResetTimer);
      this._klineTouchResetTimer = null;
    }
  },
  scheduleKlineTouchReset() {
    this.clearKlineTouchTimer();
    this._klineTouchResetTimer = setTimeout(() => {
      this._klineTouchResetTimer = null;
      if (this._unloaded || !this.klineModel || !this.klineModel.rows.length) return;
      this.klineTouchY = null;
      this.setKlineSelected(this.klineModel.rows[this.klineModel.rows.length - 1].date);
    }, 3000);
  },
  onKlineTouch(event) {
    const model = this.klineModel;
    const canvas = this._klineCanvas;
    const touch = event && event.touches && event.touches[0];
    if (!model || !model.rows.length || !canvas || !touch) return;
    this.clearKlineTouchTimer();
    const rawX = Number(touch.clientX ?? touch.pageX ?? touch.x);
    const rawY = Number(touch.clientY ?? touch.pageY ?? touch.y);
    if (this.data.klineLayersOpen) this.setData({ klineLayersOpen: false });
    const localX = Number.isFinite(rawX) && Number.isFinite(canvas.left) ? rawX - canvas.left : Number(touch.x) || 0;
    const localY = Number.isFinite(rawY) && Number.isFinite(canvas.top) ? rawY - canvas.top : Number(touch.y) || 0;
    const geometry = klineGeometry(canvas.width);
    const step = geometry.plotWidth / model.rows.length;
    const index = Math.max(0, Math.min(model.rows.length - 1, Math.floor((localX - geometry.plotLeft) / step)));
    this.klineTouchY = Math.max(0, Math.min(geometry.darkBottom, localY));
    this.setKlineSelected(model.rows[index].date);
  },
  onKlineTouchEnd() {
    if (this.klineTouchY == null || !this.klineModel || !this.klineModel.rows.length) return;
    this.scheduleKlineTouchReset();
  },
  loadMissingKline(result, force = false) {
    const source = result || this.data.result;
    const code = String(source && source.stockCode || '').replace(/\D/g, '').slice(0, 6);
    if (!source || !/^\d{6}$/.test(code) || this.klineLoadingCode === code) return;
    if (!force && this.klineModel && this.klineModel.rows.length) return;
    this.klineLoadingCode = code;
    this.setData({ klineLoading: true, klineError: '' });
    return api.getDarkFundKline(code).then((payload) => {
      if (this._unloaded || !this.data.result || String(this.data.result.stockCode || '').replace(/\D/g, '').slice(0, 6) !== code) return;
      const kline = payload && payload.kline;
      if (!kline || !Array.isArray(kline.bars) || !kline.bars.length) throw new Error('暂无 K 线数据');
      const nextResult = { ...this.data.result, resultVersion: 3, kline };
      const klineModel = buildKlineModel(nextResult, this.data.klineWindow);
      const selectedRow = klineModel.rows.find(row => row.date === this.klineSelectedDate)
        || klineModel.rows[klineModel.rows.length - 1] || null;
      this.klineModel = klineModel;
      this.klineSelectedDate = selectedRow ? selectedRow.date : '';
      const subMode = klineModel.hasFlow ? this.data.klineSubMode : 'volume';
      this.setData({
        result: nextResult,
        klineHasData: klineModel.rows.length > 0,
        klineHasQuant: klineModel.hasQuant,
        klineHasFlow: klineModel.hasFlow,
        klineHasDark: klineModel.hasDark,
        klineHasGs: klineModel.hasGs,
        klineSubMode: subMode,
        klineLoading: false,
        klineError: '',
        klineView: buildKlineView(nextResult, klineModel, selectedRow, { showExtended: this.data.klineShowExtended }),
      }, () => wx.nextTick(() => this.drawTripleKline()));
    }).catch((error) => {
      if (!this._unloaded) {
        this.setData({
          klineLoading: false,
          klineError: darkFundError(error, 'K 线加载失败'),
        });
      }
    }).finally(() => {
      if (this.klineLoadingCode === code) this.klineLoadingCode = '';
    });
  },
  retryKline() {
    this.loadMissingKline(this.data.result, true);
  },
  drawTripleKline() {
    if (!this.klineModel || !this.klineModel.rows.length) return;
    wx.createSelectorQuery().in(this).select('#tripleKlineCanvas').fields({ node: true, size: true, rect: true }).exec((result) => {
      const target = result && result[0];
      if (!target || !target.node || !target.width || !target.height) return;
      const canvas = target.node;
      const context = canvas.getContext('2d');
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const ratio = Math.min(3, Math.max(1, Number(info.pixelRatio) || 1));
      canvas.width = Math.round(target.width * ratio);
      canvas.height = Math.round(target.height * ratio);
      context.scale(ratio, ratio);
      this._klineCanvas = {
        canvas,
        context,
        width: target.width,
        height: target.height,
        left: target.left,
        top: target.top,
      };
      renderTripleKlineChart(context, target.width, {
        model: this.klineModel,
        selectedDate: this.klineSelectedDate,
        touchY: this.klineTouchY,
        showMa: this.data.klineShowMa,
        showSr: this.data.klineShowSr,
        showSignals: this.data.klineShowSignals,
        showExtended: this.data.klineShowExtended,
        showGs: this.data.klineShowGs,
        subMode: this.data.klineSubMode,
      });
    });
  },
  onResize() {
    if (this.periodFlows) {
      this.flowImageJobs = new Map();
      this.setData({ flowImages: {}, flowPreview: null }, () => wx.nextTick(() => this.prepareFlowImage(this.data.fundView).catch(() => {})));
    }
    this.measureHistory();
    wx.nextTick(() => this.drawTrends());
    wx.nextTick(() => this.drawTripleKline());
  },
  drawTrends() {
    for (const panel of this.data.trendPanels) {
      if (panel.hasData && panel.size === this.data.trendView) this.drawTrend(this.trends[`trend${panel.size}`], panel.id, panel.unit);
    }
  },
  drawTrend(series, canvasId, unit) {
    wx.createSelectorQuery().in(this).select(`#${canvasId}`).fields({ node: true, size: true }).exec((result) => {
      const target = result && result[0];
      if (!target || !target.node || !target.width || !target.height) return;
      const canvas = target.node;
      const context = canvas.getContext('2d');
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const ratio = Number(info.pixelRatio) || 1;
      canvas.width = target.width * ratio;
      canvas.height = target.height * ratio;
      context.scale(ratio, ratio);
      const width = target.width;
      const height = target.height;
      const padding = { left: 62, right: 12, top: 18, bottom: 30 };
      const plotWidth = width - padding.left - padding.right;
      const plotHeight = height - padding.top - padding.bottom;
      const valid = series.map((item, index) => item.value === null ? null : ({ ...item, index })).filter(Boolean);
      if (!valid.length) return;
      const values = valid.map((item) => item.value);
      let min = Math.min(0, ...values);
      let max = Math.max(0, ...values);
      const span = Math.max(max - min, Math.abs(max), Math.abs(min), 1);
      min -= span * 0.12;
      max += span * 0.12;
      const xAt = (index) => padding.left + (series.length <= 1 ? plotWidth / 2 : index / (series.length - 1) * plotWidth);
      const yAt = (value) => padding.top + (max - value) / (max - min) * plotHeight;
      const zeroY = yAt(0);
      context.clearRect(0, 0, width, height);
      context.font = '10px "Bahnschrift", "DarkFlowDigits", "PingFang SC", sans-serif';
      context.textBaseline = 'middle';
      for (let step = 0; step <= 4; step += 1) {
        const value = max - (max - min) * step / 4;
        const y = yAt(value);
        context.beginPath();
        context.setLineDash(step === 0 || step === 4 ? [] : [4, 4]);
        context.strokeStyle = Math.abs(value) < span / 20 ? '#9da3aa' : '#eceff2';
        context.lineWidth = Math.abs(value) < span / 20 ? 1.2 : 1;
        context.moveTo(padding.left, y);
        context.lineTo(width - padding.right, y);
        context.stroke();
        context.fillStyle = '#777';
        context.textAlign = 'right';
        context.fillText(formatByUnit(value, unit, true), padding.left - 6, y);
      }
      context.setLineDash([]);
      context.beginPath();
      context.strokeStyle = '#9da3aa';
      context.lineWidth = 1.2;
      context.moveTo(padding.left, zeroY);
      context.lineTo(width - padding.right, zeroY);
      context.stroke();
      const areaPath = () => {
        context.beginPath();
        context.moveTo(xAt(valid[0].index), zeroY);
        valid.forEach((item) => context.lineTo(xAt(item.index), yAt(item.value)));
        context.lineTo(xAt(valid[valid.length - 1].index), zeroY);
        context.closePath();
      };
      context.save();
      context.beginPath();
      context.rect(padding.left, padding.top, plotWidth, Math.max(0, zeroY - padding.top));
      context.clip();
      areaPath();
      context.fillStyle = TREND_AREA_RED;
      context.fill();
      context.restore();
      context.save();
      context.beginPath();
      context.rect(padding.left, zeroY, plotWidth, Math.max(0, padding.top + plotHeight - zeroY));
      context.clip();
      areaPath();
      context.fillStyle = TREND_AREA_GREEN;
      context.fill();
      context.restore();
      context.beginPath();
      valid.forEach((item, index) => {
        const x = xAt(item.index);
        const y = yAt(item.value);
        if (!index) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.strokeStyle = YELLOW;
      context.lineWidth = 2.5;
      context.stroke();
      context.fillStyle = '#70757d';
      context.textAlign = 'center';
      series.forEach((item, index) => context.fillText(item.date, xAt(index), height - 12));
    });
  },
  generateSharePoster(event) {
    if (this.data.posterGenerating || !this.data.result) return;
    const withoutQr = String(event && event.currentTarget && event.currentTarget.dataset.noQr || '') === 'true';
    this.setData({ posterGenerating: true });
    wx.showLoading({ title: '正在生成', mask: true });
    wx.createSelectorQuery().in(this).select('#sharePosterCanvas').fields({ node: true, size: true }).exec((queryResult) => {
      const target = queryResult && queryResult[0];
      if (!target || !target.node) return this.finishPosterError('画布初始化失败');
      try {
        const canvas = target.node;
        const width = 750;
        const height = 1334;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        const metrics = posterMetrics(this.data.result, {
          unitLabel: this.periodFlows.main.unitLabel,
          dayBars: this.periodFlows.main.dayBars,
        });
        const qrRequest = withoutQr
          ? Promise.resolve(null)
          : this.loadPosterImage(canvas, ['/images/indicator-warehouse-mini-code.jpg', '../../images/indicator-warehouse-mini-code.jpg'], '小程序码');
        qrRequest.then((qrImage) => {
          this.drawSharePoster(context, metrics, width, height, { qrImage, withoutQr });
          wx.canvasToTempFilePath({
            canvas,
            width,
            height,
            destWidth: width,
            destHeight: height,
            fileType: 'png',
            quality: 1,
            success: ({ tempFilePath }) => {
              wx.hideLoading();
              this.setData({ posterGenerating: false, posterPath: tempFilePath });
              this.openShareImageMenu(tempFilePath);
            },
            fail: () => this.finishPosterError('生成分享图失败'),
          });
        }).catch((error) => this.finishPosterError(error && error.message || '分享图素材加载失败'));
      } catch (error) {
        this.finishPosterError('生成分享图失败');
      }
    });
  },
  loadPosterImage(canvas, sources, label) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (image) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(image);
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`${label}加载失败`));
      };
      const load = (source, index) => {
        const image = canvas.createImage();
        image.onload = () => finish(image);
        image.onerror = () => {
          if (index + 1 < sources.length) return load(sources[index + 1], index + 1);
          wx.getImageInfo({
            src: sources[0],
            success: ({ path }) => {
              const fallbackImage = canvas.createImage();
              fallbackImage.onload = () => finish(fallbackImage);
              fallbackImage.onerror = fail;
              fallbackImage.src = path;
            },
            fail,
          });
        };
        image.src = source;
      };
      const timer = setTimeout(fail, 8000);
      load(sources[0], 0);
    });
  },
  finishPosterError(message) {
    wx.hideLoading();
    this.setData({ posterGenerating: false });
    wx.showToast({ title: message, icon: 'none' });
  },
  openShareImageMenu(path) {
    if (typeof wx.showShareImageMenu !== 'function') {
      wx.previewImage({ current: path, urls: [path] });
      return;
    }
    wx.showShareImageMenu({
      path,
      fail: () => wx.previewImage({ current: path, urls: [path] }),
    });
  },
  previewSharePoster() {
    if (!this.data.posterPath) return this.generateSharePoster();
    wx.previewImage({ current: this.data.posterPath, urls: [this.data.posterPath] });
  },
  saveSharePoster() {
    if (!this.data.posterPath) return this.generateSharePoster();
    wx.saveImageToPhotosAlbum({
      filePath: this.data.posterPath,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (error) => {
        const denied = /auth deny|auth denied/i.test(String(error && error.errMsg || ''));
        if (!denied) return wx.showToast({ title: '保存失败', icon: 'none' });
        wx.showModal({ title: '需要相册权限', content: '请在设置中允许保存图片到相册。', confirmText: '去设置', success: (choice) => { if (choice.confirm) wx.openSetting(); } });
      },
    });
  },
  drawSharePoster(context, metrics, width, height, assets) {
    const roundRect = (x, y, w, h, r) => {
      context.beginPath();
      context.moveTo(x + r, y); context.lineTo(x + w - r, y); context.quadraticCurveTo(x + w, y, x + w, y + r);
      context.lineTo(x + w, y + h - r); context.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      context.lineTo(x + r, y + h); context.quadraticCurveTo(x, y + h, x, y + h - r);
      context.lineTo(x, y + r); context.quadraticCurveTo(x, y, x + r, y); context.closePath();
    };
    const fillText = (text, x, y, size, color = '#fff', weight = '400', align = 'left') => {
      context.font = `${weight} ${size}px "Microsoft YaHei", sans-serif`;
      context.fillStyle = color; context.textAlign = align; context.textBaseline = 'middle'; context.fillText(String(text), x, y);
    };
    const drawArtTitle = () => {
      context.save();
      context.translate(48, 96);
      context.transform(1, 0, -0.13, 1, 0, 0);
      context.textAlign = 'left'; context.textBaseline = 'middle';
      context.font = '900 68px "Microsoft YaHei", "Arial Black", sans-serif';
      context.lineJoin = 'bevel'; context.lineWidth = 3;
      context.shadowColor = 'rgba(0,0,0,.88)'; context.shadowBlur = 9; context.shadowOffsetX = 7; context.shadowOffsetY = 8;
      const whiteMetal = context.createLinearGradient(0, -38, 0, 38);
      whiteMetal.addColorStop(0, '#ffffff'); whiteMetal.addColorStop(.42, '#fdfdfd'); whiteMetal.addColorStop(.53, '#aeb5bd'); whiteMetal.addColorStop(.72, '#ffffff'); whiteMetal.addColorStop(1, '#858d96');
      context.strokeStyle = '#111820'; context.strokeText('暗盘', 0, 0); context.fillStyle = whiteMetal; context.fillText('暗盘', 0, 0);
      const firstWidth = context.measureText('暗盘').width + 4;
      const redMetal = context.createLinearGradient(0, -38, 0, 38);
      redMetal.addColorStop(0, '#ff5a5f'); redMetal.addColorStop(.42, '#ff3339'); redMetal.addColorStop(.55, '#a70d18'); redMetal.addColorStop(.72, '#ff343b'); redMetal.addColorStop(1, '#830812');
      context.strokeStyle = '#3a0509'; context.strokeText('追踪', firstWidth, 0); context.fillStyle = redMetal; context.fillText('追踪', firstWidth, 0);
      context.shadowColor = 'transparent'; context.lineWidth = 1.2; context.strokeStyle = 'rgba(255,255,255,.5)';
      context.beginPath(); context.moveTo(4, -22); context.lineTo(firstWidth - 4, -22); context.stroke();
      context.strokeStyle = 'rgba(255,130,130,.55)'; context.beginPath(); context.moveTo(firstWidth + 4, -22); context.lineTo(firstWidth + context.measureText('追踪').width - 5, -22); context.stroke();
      context.restore();
    };
    const valueColor = (value) => Number(value) >= 0 ? '#ff4148' : '#00e4a8';
    const background = context.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, '#111820');
    background.addColorStop(.48, '#090d12');
    background.addColorStop(1, '#16080b');
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    const redGlow = context.createRadialGradient(620, 70, 8, 620, 70, 430);
    redGlow.addColorStop(0, 'rgba(225,32,43,.34)');
    redGlow.addColorStop(1, 'rgba(225,32,43,0)');
    context.fillStyle = redGlow;
    context.fillRect(0, 0, width, height);
    const greenGlow = context.createRadialGradient(70, 1180, 4, 70, 1180, 360);
    greenGlow.addColorStop(0, 'rgba(0,217,158,.14)');
    greenGlow.addColorStop(1, 'rgba(0,217,158,0)');
    context.fillStyle = greenGlow;
    context.fillRect(0, 0, width, height);
    context.save();
    context.strokeStyle = 'rgba(255,255,255,.035)';
    context.lineWidth = 1;
    for (let x = 46; x < width; x += 74) {
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke();
    }
    for (let y = 42; y < height; y += 74) {
      context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
    }
    context.restore();
    const shade = context.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, 'rgba(0,0,0,.12)'); shade.addColorStop(.42, 'rgba(0,0,0,.28)'); shade.addColorStop(1, 'rgba(0,0,0,.36)');
    context.fillStyle = shade; context.fillRect(0, 0, width, height);
    drawArtTitle();
    fillText('主力资金 · 先人一步', 50, 142, 23, '#d5dbe3', '400');
    context.fillStyle = '#ef343b'; context.fillRect(48, 174, 654, 3);
    roundRect(34, 205, 682, 840, 26); context.fillStyle = 'rgba(5,12,18,.90)'; context.fill(); context.strokeStyle = 'rgba(255,55,62,.55)'; context.lineWidth = 2; context.stroke();
    fillText(metrics.stockName, 62, 266, 46, '#fff', '800');
    fillText(metrics.stockCode, 690, 270, 22, '#b8c2cf', '400', 'right');
    fillText(`${metrics.tradeDate} 资金流向`, 63, 312, 21, '#aab7c6');
    roundRect(52, 350, 418, 246, 20); context.fillStyle = 'rgba(0,64,54,.28)'; context.fill(); context.strokeStyle = 'rgba(0,228,168,.34)'; context.stroke();
    fillText('1日暗盘', 78, 397, 33, '#fff', '700');
    fillText(metrics.day1Text, 78, 476, 70, valueColor(metrics.day1), '800');
    fillText(metrics.day1 >= 0 ? '今日暗盘资金净流入' : '今日暗盘资金净流出', 78, 552, 22, '#b6cbd2');
    [['3日暗盘净流入', metrics.day3Text, metrics.day3], ['5日暗盘净流入', metrics.day5Text, metrics.day5]].forEach((item, index) => {
      const y = 350 + index * 123; roundRect(488, y, 208, 108, 15); context.fillStyle = 'rgba(19,28,35,.92)'; context.fill(); context.strokeStyle = 'rgba(255,255,255,.08)'; context.stroke();
      fillText(item[0], 510, y + 31, 18, '#dce3ea'); fillText(item[1], 510, y + 75, 32, valueColor(item[2]), '700');
    });
    fillText('1日暗盘资金截图', 62, 644, 27, '#fff', '700');
    fillText('(单位：万元)', 62, 680, 17, '#a8b4c1');
    const bars = [
      { label: '主力明盘', value: Number(metrics.latest.listed) || 0 },
      { label: '主力暗盘', value: Number(metrics.latest.grey) || 0 },
      { label: '散户流入', value: -(Number(metrics.latest.main) || 0) },
    ];
    const maximum = Math.max(...bars.map((item) => Math.abs(item.value)), 1), zeroY = 826;
    context.strokeStyle = '#89949f'; context.lineWidth = 1; context.beginPath(); context.moveTo(65, zeroY); context.lineTo(685, zeroY); context.stroke();
    bars.forEach((bar, index) => {
      const x = 145 + index * 215, barHeight = Math.max(18, Math.round(Math.abs(bar.value) / maximum * 125));
      context.fillStyle = valueColor(bar.value); roundRect(x - 24, bar.value >= 0 ? zeroY - barHeight : zeroY, 48, barHeight, 5); context.fill();
      fillText(metrics.barTexts[index] || exactAmount(bar.value), x, bar.value >= 0 ? zeroY - barHeight - 25 : zeroY + barHeight + 25, 20, valueColor(bar.value), '700', 'center');
      fillText(bar.label, x, 1015, 21, '#d7dee6', '400', 'center');
    });
    roundRect(34, 1062, 682, 226, 24); context.fillStyle = 'rgba(13,17,24,.94)'; context.fill(); context.strokeStyle = 'rgba(255,57,64,.42)'; context.stroke();
    context.save();
    const chartGlow = context.createRadialGradient(648, 1084, 4, 648, 1084, 108);
    chartGlow.addColorStop(0, 'rgba(255,35,46,.34)'); chartGlow.addColorStop(1, 'rgba(255,35,46,0)');
    context.fillStyle = chartGlow; context.fillRect(520, 1065, 180, 116);
    context.globalAlpha = .25; context.lineWidth = 1;
    [1082, 1112, 1142, 1172].forEach((y) => {
      context.strokeStyle = '#ad4650'; context.beginPath(); context.moveTo(526, y); context.lineTo(696, y); context.stroke();
    });
    [535, 575, 615, 655, 695].forEach((x) => {
      context.strokeStyle = '#71323a'; context.beginPath(); context.moveTo(x, 1072); context.lineTo(x, 1174); context.stroke();
    });
    context.globalAlpha = .9;
    [
      { x: 540, high: 1127, low: 1160, top: 1138, bottom: 1152, color: '#00d7a0' },
      { x: 565, high: 1118, low: 1151, top: 1127, bottom: 1144, color: '#ff3b43' },
      { x: 590, high: 1125, low: 1155, top: 1133, bottom: 1147, color: '#00d7a0' },
      { x: 615, high: 1099, low: 1140, top: 1109, bottom: 1132, color: '#ff3b43' },
      { x: 640, high: 1084, low: 1125, top: 1094, bottom: 1118, color: '#ff3b43' },
      { x: 665, high: 1071, low: 1109, top: 1080, bottom: 1102, color: '#ff3b43' },
    ].forEach((candle) => {
      context.strokeStyle = candle.color; context.lineWidth = 2; context.beginPath(); context.moveTo(candle.x, candle.high); context.lineTo(candle.x, candle.low); context.stroke();
      context.fillStyle = candle.color; roundRect(candle.x - 6, candle.top, 12, Math.max(5, candle.bottom - candle.top), 2); context.fill();
    });
    context.globalAlpha = 1; context.strokeStyle = '#ff343e'; context.lineWidth = 3;
    context.shadowColor = 'rgba(255,35,46,.9)'; context.shadowBlur = 10;
    context.beginPath(); context.moveTo(532, 1152); context.bezierCurveTo(565, 1138, 580, 1147, 603, 1129); context.bezierCurveTo(626, 1110, 651, 1093, 686, 1074); context.stroke();
    context.shadowColor = 'transparent'; context.fillStyle = '#ff343e'; context.beginPath(); context.moveTo(686, 1074); context.lineTo(671, 1077); context.lineTo(681, 1089); context.closePath(); context.fill();
    context.restore();
    const footerTextX = assets.withoutQr ? 64 : 254;
    if (!assets.withoutQr) {
      roundRect(54, 1090, 148, 148, 16); context.fillStyle = '#fff'; context.fill();
      context.drawImage(assets.qrImage, 60, 1096, 136, 136);
      context.strokeStyle = 'rgba(255,255,255,.24)'; context.lineWidth = 1; context.beginPath(); context.moveTo(226, 1092); context.lineTo(226, 1248); context.stroke();
    }
    fillText('搜索“指标仓库”小程序', footerTextX, 1096, 29, '#fff', '800');
    fillText('查看7天暗盘数据', footerTextX, 1139, 21, '#d0d6dd', '600');
    fillText('实时追踪主力资金动向', footerTextX, 1168, 18, '#9faab6');
    const ctaX = assets.withoutQr ? 62 : 250;
    const ctaWidth = assets.withoutQr ? 630 : 442;
    const callToAction = context.createLinearGradient(ctaX, 1190, ctaX + ctaWidth, 1248);
    callToAction.addColorStop(0, '#ff4b50'); callToAction.addColorStop(.45, '#ff3039'); callToAction.addColorStop(1, '#c91422');
    context.save(); context.shadowColor = 'rgba(255,35,47,.68)'; context.shadowBlur = 16; context.shadowOffsetY = 4;
    roundRect(ctaX, 1188, ctaWidth, 62, 17); context.fillStyle = callToAction; context.fill(); context.restore();
    roundRect(ctaX, 1188, ctaWidth, 62, 17); context.strokeStyle = 'rgba(255,150,154,.8)'; context.lineWidth = 1.5; context.stroke();
    const ctaHighlight = context.createLinearGradient(0, 1189, 0, 1210); ctaHighlight.addColorStop(0, 'rgba(255,255,255,.25)'); ctaHighlight.addColorStop(1, 'rgba(255,255,255,0)');
    roundRect(ctaX + 5, 1193, ctaWidth - 10, 23, 12); context.fillStyle = ctaHighlight; context.fill();
    fillText(assets.withoutQr ? '分享暗盘数据，关注“指标仓库”小程序' : '长按识别小程序码，查看个股暗盘数据', ctaX + 20, 1219, 18, '#fff', '600');
    context.beginPath(); context.arc(ctaX + ctaWidth - 26, 1219, 15, 0, Math.PI * 2); context.fillStyle = 'rgba(90,0,7,.24)'; context.fill();
    fillText('›', ctaX + ctaWidth - 25, 1217, 30, '#fff', '600', 'center');
    fillText('数据来自互联网，仅供参考，不构成投资建议', 375, 1310, 16, '#647180', '400', 'center');
  },
});
