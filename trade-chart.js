// BLACK DIAMOND — foto do gráfico real de cada operação VIP.
//
// Desenha um PNG 1200x760 sem dependências (raster próprio + zlib do Node):
// velas verdes/vermelhas REAIS da fonte pública que gerou/acompanhou o
// sinal, etiquetas BUY (verde, abaixo) / SELL (vermelho, acima) só de
// operações reais do journal VIP (hora de abertura registada, sem
// repaint: a etiqueta nunca se move nem é inventada a partir do
// indicador atual), zona verde de lucro (Entry→TP3), zona vermelha de stop
// (Entry→SL) e linhas Entry/TP1/TP2/TP3/SL com os preços. Na foto do
// fecho, uma seta bem visível a dizer COMPLETO aponta para o ponto de
// fecho real (última vela/preço de fecho). Nunca inventa preços: sem
// velas reais válidas, lança erro e nenhuma foto é enviada.

import zlib from 'node:zlib';
import { isPaxgSource } from './market-data.js';

export const CHART_WIDTH = 1200;
export const CHART_HEIGHT = 760;

// Fonte bitmap 5x7 (só maiúsculas ASCII; acentos são removidos no texto).
const FONT = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01110','10001','10000','10000','10000','10001','01110'],
  D: ['11100','10010','10001','10001','10001','10010','11100'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01110','10001','10000','10111','10001','10001','01111'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['01110','00100','00100','00100','00100','00100','01110'],
  J: ['00111','00010','00010','00010','00010','10010','01100'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10101','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  Q: ['01110','10001','10001','10001','10101','10010','01101'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10101','10101','10101','01010'],
  X: ['10001','01010','00100','00100','00100','01010','10001'],
  Y: ['10001','01010','00100','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  '0': ['01110','10001','10011','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00010','00100','01000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['00110','01000','10000','11110','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00010','01100'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
  '.': ['00000','00000','00000','00000','00000','01100','01100'],
  ',': ['00000','00000','00000','00000','01100','00100','01000'],
  ':': ['00000','01100','01100','00000','01100','01100','00000'],
  '/': ['00001','00001','00010','00100','01000','10000','10000'],
  '-': ['00000','00000','00000','01110','00000','00000','00000'],
  '+': ['00100','00100','00100','01110','00100','00100','00100'],
  '(': ['00010','00100','01000','01000','01000','00100','00010'],
  ')': ['01000','00100','00010','00010','00010','00100','01000'],
  '%': ['11001','11010','00010','00100','01000','01011','10011'],
  '=': ['00000','00000','11111','00000','11111','00000','00000'],
  '>': ['10000','01000','00100','00010','00100','01000','10000'],
  '<': ['00001','00010','00100','01000','00100','00010','00001'],
};

const COLORS = {
  bg: [5, 5, 10], panel: [12, 10, 22], grid: [42, 38, 62],
  gold: [212, 175, 55], goldLight: [245, 214, 120], purple: [139, 92, 246],
  white: [245, 245, 250], muted: [170, 165, 190],
  green: [22, 199, 132], greenDark: [10, 92, 62],
  red: [234, 57, 67], redDark: [110, 22, 34],
  cyan: [80, 200, 255],
  complete: [255, 215, 0], ink: [10, 10, 16],
};

function asciiText(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 .,:\/\-+()%>=<]/g, ' ');
}

class Raster {
  constructor(width, height, bg) {
    this.w = width; this.h = height;
    this.px = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) this.px.set(bg, i * 3);
  }
  set(x, y, color, alpha = 1) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    if (alpha >= 1) { this.px.set(color, i); return; }
    for (let c = 0; c < 3; c++) {
      this.px[i + c] = Math.round(this.px[i + c] * (1 - alpha) + color[c] * alpha);
    }
  }
  rect(x0, y0, x1, y1, color, alpha = 1) {
    const [xa, xb] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)];
    for (let y = Math.floor(ya); y <= Math.ceil(yb); y++) {
      for (let x = Math.floor(xa); x <= Math.ceil(xb); x++) this.set(x, y, color, alpha);
    }
  }
  frame(x0, y0, x1, y1, color, thick = 2) {
    this.rect(x0, y0, x1, y0 + thick - 1, color);
    this.rect(x0, y1 - thick + 1, x1, y1, color);
    this.rect(x0, y0, x0 + thick - 1, y1, color);
    this.rect(x1 - thick + 1, y0, x1, y1, color);
  }
  hline(x0, x1, y, color, { thick = 2, dash = 0, alpha = 1 } = {}) {
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      if (dash && Math.floor((x - x0) / dash) % 2 === 1) continue;
      for (let t = 0; t < thick; t++) this.set(x, y + t, color, alpha);
    }
  }
  vline(x, y0, y1, color, { thick = 2, dash = 0, alpha = 1 } = {}) {
    for (let y = Math.floor(Math.min(y0, y1)); y <= Math.ceil(Math.max(y0, y1)); y++) {
      if (dash && Math.floor((y - Math.min(y0, y1)) / dash) % 2 === 1) continue;
      for (let t = 0; t < thick; t++) this.set(x + t, y, color, alpha);
    }
  }
  line(x0, y0, x1, y1, color, thick = 3) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    const r = Math.floor(thick / 2);
    for (let i = 0; i <= steps; i++) {
      const x = x0 + (x1 - x0) * i / steps;
      const y = y0 + (y1 - y0) * i / steps;
      this.rect(x - r, y - r, x + r, y + r, color);
    }
  }
  circle(cx, cy, r, color, fill = false) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(dx, dy);
        if (fill ? d <= r : Math.abs(d - r) <= 1.6) this.set(cx + dx, cy + dy, color);
      }
    }
  }
  text(str, x, y, color, scale = 2) {
    const s = asciiText(str);
    let cx = x;
    for (const ch of s) {
      const glyph = FONT[ch] || FONT[' '];
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          if (glyph[r][c] === '1') {
            this.rect(cx + c * scale, y + r * scale,
                      cx + c * scale + scale - 1, y + r * scale + scale - 1, color);
          }
        }
      }
      cx += 6 * scale;
    }
    return cx - x;
  }
  textWidth(str, scale = 2) { return asciiText(str).length * 6 * scale; }
  diamond(cx, cy, r, color) {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.round(r * (1 - Math.abs(dy) / r));
      this.rect(cx - half, cy + dy, cx + half, cy + dy, color);
    }
    this.vline(cx, cy - r, cy + r, COLORS.bg, { thick: 2, alpha: 0.55 });
    this.hline(cx - r, cx + r, cy, COLORS.bg, { thick: 2, alpha: 0.55 });
  }
}

// --- PNG (RGB, sem dependências): IHDR + IDAT(zlib) + IEND, com CRC32. ---
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function encodePng(raster) {
  const { w, h, px } = raster;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filtro None
    Buffer.from(px.buffer, px.byteOffset + y * w * 3, w * 3)
      .copy(raw, y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // color type RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

export function normalizeTrade(input = {}) {
  const t = {
    asset: input.asset || 'XAUUSD',
    timeframe: input.timeframe || '30m',
    direction: input.direction === 'SELL' ? 'SELL' : 'BUY',
    entry: num(input.entry),
    stopLoss: num(input.stopLoss ?? input.stop_loss),
    tp1: num(input.takeProfit1 ?? input.tp1),
    tp2: num(input.takeProfit2 ?? input.tp2),
    tp3: num(input.takeProfit3 ?? input.tp3),
    createdAt: input.createdAt || input.created_at || null,
    source: input.source || null,
  };
  if ([t.entry, t.stopLoss, t.tp1, t.tp2, t.tp3].some((v) => v === null)) {
    throw new Error('níveis da operação em falta para desenhar o gráfico');
  }
  return t;
}

export function cleanCandles(candles, max = 64) {
  const clean = (Array.isArray(candles) ? candles : [])
    .map((c) => ({ t: num(c?.t), o: num(c?.o), h: num(c?.h), l: num(c?.l), c: num(c?.c) }))
    .filter((c) => [c.o, c.h, c.l, c.c].every((v) => v !== null && v > 0) &&
                   c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c))
    .slice(-max);
  if (clean.length < 10) throw new Error('velas reais insuficientes para a foto do gráfico');
  return clean;
}

const fmt = (asset, v) => Number(v).toFixed(asset === 'BTCUSD' ? 1 : 2);

// Desenha a foto da operação. outcome: 'OPEN' | 'TP3' | 'SL' | 'BE' |
// 'TRAIL' (fecho leva seta COMPLETO; os níveis são sempre os reais).
// Linhas do rodapé da foto. Fallback PAXG leva aviso bem visível dentro
// da própria imagem: os níveis podem diferir ~20–25 do XAUUSD da corretora.
export function chartFooterLines(source, long, sourceWarning = null) {
  const src = asciiText(source || 'FONTE PUBLICA').slice(0, 44);
  if (sourceWarning || isPaxgSource(source)) {
    return [`VELAS REAIS: ${src}`,
            'FONTE PAXG: NIVEIS PODEM DIFERIR ~20-25 DO XAUUSD DA CORRETORA'];
  }
  return [`VELAS REAIS: ${src}`,
          long ? 'ETIQUETAS HISTORICAS DO JOURNAL - BUY: TP ACIMA, SL ABAIXO'
               : 'ETIQUETAS HISTORICAS DO JOURNAL - SELL: TP ABAIXO, SL ACIMA'];
}


// Etiquetas BUY/SELL: só momentos reais confirmados do journal.
// Cada marcador tem de trazer direção e hora de abertura registada
// (created_at); sem isso é descartado. Fora da janela de velas
// desenhada também não aparece (nada de etiquetas deslocadas para a
// vela errada). Deduplica por signal_id ou hora+direção e limita às
// mais recentes para o gráfico continuar legível.
export function journalMarkers(markers, candles, max = 12) {
  const clean = Array.isArray(candles) ? candles : [];
  if (!clean.length || !Array.isArray(markers)) return [];
  const firstT = num(clean[0]?.t);
  const lastT = num(clean.at(-1)?.t);
  if (firstT === null || lastT === null) return [];
  const step = clean.length > 1 && num(clean[1]?.t) !== null
    ? Math.abs(clean[1].t - clean[0].t) : 0;
  const seen = new Set();
  const out = [];
  for (const m of markers) {
    const direction = m?.direction === 'BUY' || m?.direction === 'SELL'
      ? m.direction : null;
    const rawAt = m?.at ?? m?.created_at ?? m?.createdAt ?? m?.t;
    const at = typeof rawAt === 'number' ? rawAt : Date.parse(rawAt || '');
    if (!direction || !Number.isFinite(at)) continue;
    if (at < firstT || at > lastT + step) continue;
    const key = m?.signal_id || m?.signalId || `${at}:${direction}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let idx = 0;
    clean.forEach((c, i) => { if (num(c?.t) !== null && c.t <= at) idx = i; });
    out.push({ direction, at, candleIndex: idx,
               entry: num(m?.entry) });
  }
  return out.sort((a, b) => a.at - b.at).slice(-max);
}

function drawDirectionLabel(img, cx, anchorY, direction, plot, placed = []) {
  const buy = direction === 'BUY';
  const color = buy ? COLORS.green : COLORS.red;
  const scale = 3;
  const labelW = img.textWidth(direction, scale) + 22;
  const labelH = 34;
  let x0 = Math.max(plot.x0 + 4, Math.min(plot.x1 - labelW - 4, cx - labelW / 2));
  // BUY abaixo da vela (seta para cima); SELL acima (seta para baixo).
  let y0 = buy ? anchorY + 16 : anchorY - 16 - labelH;
  y0 = Math.max(plot.y0 + 4, Math.min(plot.y1 - labelH - 4, y0));
  // Anti-sobreposição entre etiquetas históricas próximas: deslocar
  // em faixas verticais/horizontais sem mudar vela nem direção.
  for (let lane = 0; lane < 8; lane++) {
    const hit = placed.some((q) => x0 < q.x + q.w + 6 && x0 + labelW + 6 > q.x &&
                                   y0 < q.y + q.h + 6 && y0 + labelH + 6 > q.y);
    if (!hit) break;
    y0 += buy ? labelH + 10 : -(labelH + 10);
    if (y0 < plot.y0 + 4 || y0 > plot.y1 - labelH - 4) {
      y0 = Math.max(plot.y0 + 4, Math.min(plot.y1 - labelH - 4, y0));
      x0 = Math.max(plot.x0 + 4, Math.min(plot.x1 - labelW - 4, x0 + (lane % 2 ? labelW + 12 : -(labelW + 12))));
    }
  }
  placed.push({ x: x0, y: y0, w: labelW, h: labelH });
  const tipY = buy ? y0 - 12 : y0 + labelH + 12;
  // Ponteiro triangular até à vela.
  for (let i = 0; i <= 12; i++) {
    const half = Math.round(9 * (1 - i / 12));
    const yy = buy ? y0 - i : y0 + labelH + i;
    img.rect(cx - half, yy, cx + half, yy, color);
  }
  img.rect(x0, y0, x0 + labelW, y0 + labelH, color);
  img.frame(x0, y0, x0 + labelW, y0 + labelH, COLORS.white, 2);
  img.text(direction, x0 + 11, y0 + 7, COLORS.white, scale);
  return { x0, y0, labelW, labelH, tipY };
}

export function renderTradeChartPng({ trade: rawTrade, candles: rawCandles,
                                      outcome = 'OPEN', currentPrice = null,
                                      source = null, sourceWarning = null,
                                      markers = null } = {}) {
  const trade = normalizeTrade(rawTrade);
  const candles = cleanCandles(rawCandles);
  const assetLabel = trade.asset === 'BTCUSD' ? 'BTC/USD' : 'XAU/USD';
  const long = trade.direction === 'BUY';
  const lastClose = candles.at(-1).c;
  const nowPrice = num(currentPrice) ?? lastClose;

  const levels = [
    { key: 'TP3', label: 'TP3', value: trade.tp3, color: COLORS.green },
    { key: 'TP2', label: 'TP2', value: trade.tp2, color: COLORS.green },
    { key: 'TP1', label: 'TP1', value: trade.tp1, color: COLORS.green },
    { key: 'ENTRY', label: 'ENTRY', value: trade.entry, color: COLORS.goldLight },
    { key: 'SL', label: 'SL', value: trade.stopLoss, color: COLORS.red },
  ];
  let lo = Math.min(...candles.map((c) => c.l), ...levels.map((l) => l.value), nowPrice);
  let hi = Math.max(...candles.map((c) => c.h), ...levels.map((l) => l.value), nowPrice);
  if (!(hi > lo)) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.07;
  lo -= pad; hi += pad;

  const img = new Raster(CHART_WIDTH, CHART_HEIGHT, COLORS.bg);
  // Moldura + faixa roxa/dourada (cores da casa: preto, roxo, dourado).
  img.frame(10, 10, CHART_WIDTH - 11, CHART_HEIGHT - 11, COLORS.gold, 3);
  img.rect(13, 13, CHART_WIDTH - 14, 18, COLORS.purple);
  img.rect(13, CHART_HEIGHT - 19, CHART_WIDTH - 14, CHART_HEIGHT - 14, COLORS.purple);

  // Cabeçalho.
  img.diamond(62, 58, 26, COLORS.gold);
  img.text('BLACK DIAMOND VIP', 104, 34, COLORS.goldLight, 4);
  const outcomeLabel = outcome === 'OPEN' ? 'OPERACAO ABERTA'
    : outcome === 'SL' ? 'OPERACAO FECHADA - SL'
    : outcome === 'BE' ? 'OPERACAO FECHADA - BREAKEVEN'
    : outcome === 'TRAIL' ? 'OPERACAO FECHADA - STOP PROTEGIDO'
    : `OPERACAO FECHADA - ${outcome}`;
  const outcomeColor = outcome === 'SL' ? COLORS.red
    : outcome === 'OPEN' ? COLORS.cyan
    : outcome === 'BE' || outcome === 'TRAIL' ? COLORS.goldLight : COLORS.green;
  img.text(`${assetLabel} ${trade.timeframe} ${trade.direction}`, 104, 72, COLORS.white, 3);
  const ow = img.textWidth(outcomeLabel, 3);
  img.text(outcomeLabel, CHART_WIDTH - 44 - ow, 44, outcomeColor, 3);
  const nowLabel = `ATUAL ${fmt(trade.asset, nowPrice)}`;
  img.text(nowLabel, CHART_WIDTH - 44 - img.textWidth(nowLabel, 2), 76, COLORS.muted, 2);

  // Área do gráfico + etiquetas de preço à direita.
  const X0 = 54, X1 = 928, Y0 = 126, Y1 = 648;
  img.rect(X0, Y0, X1, Y1, COLORS.panel);
  const y = (price) => Y0 + (hi - price) / (hi - lo) * (Y1 - Y0);
  for (let i = 0; i <= 6; i++) {
    const gy = Y0 + i * (Y1 - Y0) / 6;
    img.hline(X0, X1, gy, COLORS.grid, { thick: 1, alpha: 0.65 });
    const gp = hi - i * (hi - lo) / 6;
    img.text(fmt(trade.asset, gp), X1 + 14, gy - 7, COLORS.muted, 2);
  }
  for (let i = 1; i < 6; i++) {
    img.vline(X0 + i * (X1 - X0) / 6, Y0, Y1, COLORS.grid, { thick: 1, alpha: 0.4 });
  }

  // Zonas: verde Entry→TP3 (lucro), vermelha Entry→SL (stop).
  img.rect(X0, y(trade.tp3), X1, y(trade.entry), COLORS.green, 0.16);
  img.rect(X0, y(trade.entry), X1, y(trade.stopLoss), COLORS.red, 0.16);
  const zoneLabelY = (a, b) => Math.min(y(a), y(b)) + 8;
  if (Math.abs(y(trade.tp3) - y(trade.entry)) > 30) {
    img.text('ZONA TP', X0 + 12, zoneLabelY(trade.tp3, trade.entry), COLORS.green, 2);
  }
  if (Math.abs(y(trade.stopLoss) - y(trade.entry)) > 30) {
    img.text('ZONA SL', X0 + 12, zoneLabelY(trade.entry, trade.stopLoss), COLORS.red, 2);
  }

  // Velas reais.
  const slotW = (X1 - X0) / candles.length;
  const bodyW = Math.max(3, Math.floor(slotW * 0.62));
  candles.forEach((c, i) => {
    const cx = X0 + slotW * (i + 0.5);
    const up = c.c >= c.o;
    const color = up ? COLORS.green : COLORS.red;
    img.vline(cx, y(c.h), y(c.l), color, { thick: 2 });
    img.rect(cx - bodyW / 2, y(Math.max(c.o, c.c)),
             cx + bodyW / 2, Math.max(y(Math.min(c.o, c.c)), y(Math.max(c.o, c.c)) + 2),
             color);
  });

  // Momento da entrada (vela da abertura), se estiver na janela desenhada.
  const createdMs = trade.createdAt ? Date.parse(trade.createdAt) : NaN;
  if (Number.isFinite(createdMs)) {
    let idx = -1;
    candles.forEach((c, i) => { if (c.t !== null && c.t <= createdMs) idx = i; });
    if (idx >= 0 && idx < candles.length - 1) {
      const cx = X0 + slotW * (idx + 0.5);
      img.vline(cx, Y0, Y1, COLORS.gold, { thick: 2, dash: 10, alpha: 0.85 });
      img.text('ENTRADA', Math.min(cx + 8, X1 - 110), Y0 + 8, COLORS.goldLight, 2);
    }
  }


  // Linhas dos níveis + etiquetas com preço (à direita, sem sobrepor muito).
  const labelYs = [];
  for (const level of levels) {
    const ly = y(level.value);
    img.hline(X0, X1, ly, level.color,
              { thick: level.key === 'ENTRY' ? 3 : 2, dash: level.key === 'ENTRY' ? 0 : 14 });
    let ty = Math.max(Y0 + 2, Math.min(Y1 - 22, ly - 10));
    for (const used of labelYs) if (Math.abs(ty - used) < 24) ty = used + 24;
    labelYs.push(ty);
    img.rect(X1 + 8, ty - 3, CHART_WIDTH - 36, ty + 21, COLORS.panel);
    img.frame(X1 + 8, ty - 3, CHART_WIDTH - 36, ty + 21, level.color, 2);
    img.text(`${level.label} ${fmt(trade.asset, level.value)}`,
             X1 + 16, ty + 2, level.color, 2);
  }

  // Preço atual (último fecho real / preço do fecho).
  img.hline(X0, X1, y(nowPrice), COLORS.cyan, { thick: 2, dash: 5, alpha: 0.9 });

  // Etiquetas BUY/SELL do journal real (abertura registada). Sem
  // marcadores passados, a própria operação desta foto — que já está
  // no journal quando a foto sai — é o único momento confirmado.
  const markerSource = Array.isArray(markers) && markers.length ? markers
    : (trade.createdAt ? [{ direction: trade.direction, at: trade.createdAt,
                             entry: trade.entry }] : []);
  const placedLabels = [];
  for (const marker of journalMarkers(markerSource, candles)) {
    const candle = candles[marker.candleIndex];
    const cx = X0 + slotW * (marker.candleIndex + 0.5);
    const anchorY = marker.direction === 'BUY' ? y(candle.l) : y(candle.h);
    drawDirectionLabel(img, cx, anchorY, marker.direction,
                       { x0: X0, x1: X1, y0: Y0, y1: Y1 }, placedLabels);
  }

  // Fecho: seta grande a dizer COMPLETO, a apontar para o ponto de fecho
  // real — última vela desenhada, no preço de fecho (currentPrice quando
  // o monitor o passa; senão o último fecho real das velas).
  if (outcome !== 'OPEN') {
    const pointX = X0 + slotW * (candles.length - 0.5);
    const pointY = Math.max(Y0 + 14, Math.min(Y1 - 14, y(nowPrice)));
    const label = 'COMPLETO';
    const scale = 4;
    const boxW = img.textWidth(label, scale) + 36;
    const boxH = 52;
    const boxX = Math.max(X0 + 16, pointX - boxW - 170);
    const boxY = Math.max(Y0 + 14, Math.min(Y1 - boxH - 14,
      pointY < (Y0 + Y1) / 2 ? pointY + 84 : pointY - boxH - 84));
    const startX = boxX + boxW;
    const startY = boxY + boxH / 2;
    const angle = Math.atan2(pointY - startY, pointX - startX);
    const tipX = pointX - Math.cos(angle) * 20;
    const tipY = pointY - Math.sin(angle) * 20;
    // Seta com contorno branco para se ver sobre velas e zonas.
    img.line(startX, startY, tipX, tipY, COLORS.white, 11);
    img.line(startX, startY, tipX, tipY, COLORS.complete, 6);
    for (const spread of [2.65, -2.65]) {
      img.line(tipX, tipY,
               tipX + Math.cos(angle + spread) * 34,
               tipY + Math.sin(angle + spread) * 34, COLORS.white, 10);
      img.line(tipX, tipY,
               tipX + Math.cos(angle + spread) * 34,
               tipY + Math.sin(angle + spread) * 34, COLORS.complete, 6);
    }
    // Marcador no ponto exato do fecho.
    img.circle(pointX, pointY, 13, COLORS.white, true);
    img.circle(pointX, pointY, 13, COLORS.complete);
    img.circle(pointX, pointY, 8, COLORS.complete);
    img.circle(pointX, pointY, 3, COLORS.ink, true);
    // Caixa COMPLETO por cima de tudo.
    img.rect(boxX, boxY, boxX + boxW, boxY + boxH, COLORS.white);
    img.frame(boxX, boxY, boxX + boxW, boxY + boxH, COLORS.complete, 5);
    img.text(label, boxX + 18, boxY + 12, COLORS.ink, scale);
  }

  img.frame(X0, Y0, X1, Y1, COLORS.gold, 2);

  // Rodapé: fonte real + aviso (sem promessa de lucro). PAXG avisa na foto.
  const [footerSource, footerNote] = chartFooterLines(
    source || trade.source, long, sourceWarning);
  const paxg = footerNote.startsWith('FONTE PAXG');
  img.text(footerSource, 54, 672, COLORS.muted, 2);
  img.text(footerNote, 54, 698, paxg ? COLORS.red : COLORS.muted, 2);
  if (!paxg) {
    const warn = 'ANALISE EDUCACIONAL - OPERAR ENVOLVE RISCO';
    img.text(warn, CHART_WIDTH - 44 - img.textWidth(warn, 2), 698, COLORS.gold, 2);
  }
  img.diamond(CHART_WIDTH - 66, 672, 12, COLORS.gold);

  return encodePng(img);
}

// --- Imagem final de resultado: OPERAÇÃO ENCERRADA, ganhámos ou não. ---
// O veredito sai só do result_r real do journal (ponderado por parciais
// em terços): R > 0 ganhámos, R < 0 perdemos, R ~ 0 breakeven. Sem
// result_r registado não se inventa veredito nem lucro em euros.
export function closedResultSummary({ trade: rawTrade, outcome = 'SL',
                                      closedPrice = null, resultR = null } = {}) {
  const trade = normalizeTrade(rawTrade);
  const r = num(resultR ?? rawTrade?.result_r ?? rawTrade?.resultR);
  const verdict = r === null ? 'SEM RESULTADO REGISTADO'
    : r > 0.005 ? 'GANHAMOS'
    : r < -0.005 ? 'PERDEMOS' : 'BREAKEVEN';
  const tpHit = [1, 2, 3].filter((level) =>
    Number(rawTrade?.[`tp${level}_hit`]) === 1 ||
    (outcome === 'TP3' && level === 3) ||
    (outcome === 'TRAIL' && level <= 2) ||
    (outcome === 'BE' && level === 1));
  const explanation = outcome === 'TP3'
    ? 'O preco atravessou TP1, TP2 e TP3. Operacao completa.'
    : outcome === 'TRAIL'
      ? 'TP1 e TP2 atingidos; o resto fechou no stop protegido do TP1.'
      : outcome === 'BE'
        ? 'TP1 atingido; o resto fechou no breakeven, na entrada.'
        : tpHit.length
          ? `Atingiu ${tpHit.map((l) => `TP${l}`).join(' e ')}, mas o resto fechou no SL.`
          : 'Nao atingiu TP1 e fechou no SL. Gestao de risco sempre.';
  return {
    trade, outcome, verdict,
    resultR: r,
    resultLabel: r === null ? 'R nao registado'
      : `${r > 0 ? '+' : ''}${r.toFixed(2)}R`,
    closedPrice: num(closedPrice ?? rawTrade?.closed_price),
    tpHit,
    tpLabel: tpHit.length ? tpHit.map((l) => `TP${l}`).join(' + ') : 'Nenhum TP',
    explanation,
  };
}

export function renderClosedResultPng({ trade: rawTrade, outcome = 'SL',
                                        closedPrice = null, resultR = null,
                                        source = null, sourceWarning = null } = {}) {
  const s = closedResultSummary({ trade: rawTrade, outcome, closedPrice, resultR });
  const { trade } = s;
  const assetLabel = trade.asset === 'BTCUSD' ? 'BTC/USD' : 'XAU/USD';
  const verdictColor = s.verdict === 'GANHAMOS' ? COLORS.green
    : s.verdict === 'PERDEMOS' ? COLORS.red : COLORS.goldLight;

  const img = new Raster(CHART_WIDTH, CHART_HEIGHT, COLORS.bg);
  img.frame(10, 10, CHART_WIDTH - 11, CHART_HEIGHT - 11, COLORS.gold, 3);
  img.rect(13, 13, CHART_WIDTH - 14, 18, COLORS.purple);
  img.rect(13, CHART_HEIGHT - 19, CHART_WIDTH - 14, CHART_HEIGHT - 14, COLORS.purple);
  // Brilho roxo suave atrás do veredito (preto/roxo/dourado da casa).
  img.rect(54, 150, CHART_WIDTH - 55, 330, COLORS.purple, 0.16);
  img.frame(54, 150, CHART_WIDTH - 55, 330, verdictColor, 3);

  img.diamond(62, 62, 28, COLORS.gold);
  img.text('BLACK DIAMOND VIP', 108, 38, COLORS.goldLight, 4);
  img.text('NOT EVERYONE GETS ACCESS', 108, 82, COLORS.muted, 2);
  // Símbolo do ativo: círculo dourado BTC / ouro.
  img.circle(CHART_WIDTH - 110, 66, 42, COLORS.gold, true);
  img.circle(CHART_WIDTH - 110, 66, 42, COLORS.goldLight);
  const sym = trade.asset === 'BTCUSD' ? 'BTC' : 'XAU';
  img.text(sym, CHART_WIDTH - 110 - img.textWidth(sym, 3) / 2, 56, COLORS.ink, 3);

  const title = 'OPERACAO ENCERRADA';
  img.text(title, (CHART_WIDTH - img.textWidth(title, 5)) / 2, 176, COLORS.white, 5);
  img.text(s.verdict, (CHART_WIDTH - img.textWidth(s.verdict, 7)) / 2, 238, verdictColor, 7);

  const head = `${assetLabel} ${trade.timeframe} ${trade.direction}`;
  img.text(head, (CHART_WIDTH - img.textWidth(head, 4)) / 2, 356, COLORS.white, 4);

  // Caixas de valores reais: Entry, fecho, TP atingidos, resultado em R.
  const boxes = [
    ['ENTRY', fmt(trade.asset, trade.entry), COLORS.goldLight],
    ['FECHO', s.closedPrice === null ? 'NAO REGISTADO' : fmt(trade.asset, s.closedPrice), COLORS.cyan],
    ['TP ATINGIDOS', s.tpLabel.toUpperCase(), COLORS.green],
    ['RESULTADO', s.resultLabel.toUpperCase(), verdictColor],
  ];
  const boxW = 252, gap = 20, x0 = (CHART_WIDTH - (boxW * 4 + gap * 3)) / 2;
  boxes.forEach(([label, value, color], i) => {
    const x = x0 + i * (boxW + gap);
    img.rect(x, 424, x + boxW, 540, COLORS.panel);
    img.frame(x, 424, x + boxW, 540, color, 3);
    img.text(label, x + (boxW - img.textWidth(label, 2)) / 2, 446, COLORS.muted, 2);
    const scale = [4, 3, 2].find((sc) => img.textWidth(value, sc) <= boxW - 24) || 2;
    img.text(value, x + (boxW - img.textWidth(value, scale)) / 2, 484, color, scale);
  });

  img.text(s.explanation, (CHART_WIDTH - img.textWidth(s.explanation, 3)) / 2,
           578, COLORS.white, 3);
  const outcomeLine = `FECHO: ${outcome === 'TRAIL' ? 'STOP PROTEGIDO' : outcome}` +
    `  SL ${fmt(trade.asset, trade.stopLoss)}  TP1 ${fmt(trade.asset, trade.tp1)}` +
    `  TP2 ${fmt(trade.asset, trade.tp2)}  TP3 ${fmt(trade.asset, trade.tp3)}`;
  img.text(outcomeLine, (CHART_WIDTH - img.textWidth(outcomeLine, 2)) / 2,
           632, COLORS.muted, 2);

  const src = source || trade.source;
  if (sourceWarning || isPaxgSource(src)) {
    const warn = 'FONTE PAXG: NIVEIS PODEM DIFERIR ~20-25 DO XAUUSD DA CORRETORA';
    img.text(warn, (CHART_WIDTH - img.textWidth(warn, 2)) / 2, 676, COLORS.red, 2);
  } else if (src) {
    const line = `FONTE: ${asciiText(src).slice(0, 52)}`;
    img.text(line, (CHART_WIDTH - img.textWidth(line, 2)) / 2, 676, COLORS.muted, 2);
  }
  const risk = 'RESULTADO EM R DO JOURNAL - SEM PROMESSA DE LUCRO - OPERAR ENVOLVE RISCO';
  img.text(risk, (CHART_WIDTH - img.textWidth(risk, 2)) / 2, 706, COLORS.gold, 2);

  return encodePng(img);
}
