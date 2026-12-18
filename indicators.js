// BLACK DIAMOND 5.0 — motor profissional de análise técnica.
// Sem promessas de lucro/acerto: o confidence score é uma pontuação
// técnica ponderada, não uma probabilidade. Indicadores calculados na
// última vela FECHADA quando o servidor passa `now`; a entrada usa o
// preço real atual. Dados inválidos/desatualizados lançam erro — nunca
// se inventam preços nem sinais.
//
// Conjunto complementar por função (não empilhar redundantes nem exigir
// todos de acordo):
//   tendência: EMA 9/21/50 + ADX/DI + Supertrend (+ timeframe maior no VIP)
//   momentum: RSI + MACD + Stochastic + CCI
//   volatilidade: ATR + Bollinger + Keltner (squeeze)
//   volume (só se a fonte der volume real fiável): volume relativo,
//     OBV, MFI e VWAP da sessão
//   níveis/estrutura: suporte/resistência de swings, pivots clássicos,
//     Donchian, Fibonacci, HH/HL/LH/LL, BOS/CHoCH, liquidity sweep,
//     FVG, order block, divergência RSI, padrões de vela de confirmação
//     e qualidade do rompimento (corpo/fecho/pavio da vela fechada)
// Fora por redundância: Ichimoku (lagging e sobrepõe EMA/estrutura),
// RSI estocástico (sobrepõe RSI+Stochastic) e dezenas de osciladores
// iguais — mais indicadores iguais não é mais profissional, é overfitting.
//
// Gestão de risco dos níveis: SL 1.6× ATR (aprovado 16/12/2026), chão
// 0.13% e teto 2% do preço; alarga para além da estrutura (suporte/
// resistência, zona demanda/oferta, nível do reteste/rompimento +
// buffer 0,1× ATR) só se ficar <=2,4× ATR. TP1/TP2/TP3 a 1:1/1:2/1:3
// do risco real. Aviso honesto: SL mais longe = perda maior quando bate.
// Padrões sempre com contexto/localização/confirmação, nunca isolados;
// entrada por confirmação de rompimento ou pullback+reteste quando
// existirem, sem os tornar obrigatórios (não fechar demais).
export const BOT_VERSION = '5.0';
export const SL_ATR_MULTIPLIER = 1.6;
export const SL_MIN_PCT = 0.0013;
export const SL_MAX_PCT = 0.02;
export const RSI_BUY_MIN = 40, RSI_BUY_MAX = 70, RSI_SELL_MIN = 30, RSI_SELL_MAX = 60;
export const MAX_EMA21_EXTENSION_ATR = 2.5;
const TF_MS = { '30m': 30 * 60e3, '1h': 60 * 60e3, '4h': 4 * 60 * 60e3, '1d': 24 * 60 * 60e3 };
export const higherTimeframeFor = (tf) => ({ '30m': '4h', '1h': '4h', '4h': '1d' }[tf] || null);

export function trendBias(signal) {
  const ind = signal?.indicators || {}, entry = Number(signal?.entry);
  const e9 = Number(ind.ema9), e21 = Number(ind.ema21), e50 = Number(ind.ema50);
  if (![entry, e9, e21, e50].every(Number.isFinite)) return 'neutral';
  if (e9 > e21 && e21 > e50 && entry > e50) return 'bullish';
  if (e9 < e21 && e21 < e50 && entry < e50) return 'bearish';
  return 'neutral';
}

export const ema = (v, p) => {
  const k = 2 / (p + 1); let e = v[0]; const o = [e];
  for (let i = 1; i < v.length; i++) { e = v[i] * k + e * (1 - k); o.push(e); }
  return o;
};
export const sma = (v, p) => v.map((_, i) => i < p - 1 ? null
  : v.slice(i - p + 1, i + 1).reduce((a, b) => a + b, 0) / p);
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const percentileRank = (v, x) => v.length
  ? Math.round(100 * v.filter((y) => y <= x).length / v.length) : null;

export function rsiSeries(c, p = 14) {
  const out = new Array(c.length).fill(null);
  if (c.length <= p) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= p; l /= p;
  out[p] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = p + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (p - 1) + Math.max(d, 0)) / p;
    l = (l * (p - 1) + Math.max(-d, 0)) / p;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
export function rsi(c, p = 14) {
  const s = rsiSeries(c, p).filter((x) => x !== null);
  return s.length ? s.at(-1) : 50;
}
const trueRanges = (cs) => cs.slice(1).map((c, i) =>
  Math.max(c.h - c.l, Math.abs(c.h - cs[i].c), Math.abs(c.l - cs[i].c)));
export function atr(cs, p = 14) {
  const trs = trueRanges(cs);
  return trs.slice(-p).reduce((a, b) => a + b, 0) / Math.min(p, trs.length);
}
function atrSeries(cs, p = 14) {
  const trs = trueRanges(cs), out = new Array(cs.length).fill(null);
  if (trs.length < p) return out;
  let a = trs.slice(0, p).reduce((x, y) => x + y, 0) / p;
  out[p] = a;
  for (let i = p; i < trs.length; i++) { a = (a * (p - 1) + trs[i]) / p; out[i + 1] = a; }
  return out;
}
export function macd(c) {
  const f = ema(c, 12), s = ema(c, 26), m = c.map((_, i) => f[i] - s[i]), sig = ema(m, 9);
  return { macd: m.at(-1), signal: sig.at(-1), hist: m.at(-1) - sig.at(-1) };
}

// ADX/DI de Wilder: força da tendência (não direção sozinho).
export function adx(cs, p = 14) {
  if (cs.length < p * 2 + 1) return { adx: null, plusDi: null, minusDi: null };
  const tr = [], pdm = [], mdm = [];
  for (let i = 1; i < cs.length; i++) {
    tr.push(Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - cs[i - 1].c),
                     Math.abs(cs[i].l - cs[i - 1].c)));
    const up = cs[i].h - cs[i - 1].h, down = cs[i - 1].l - cs[i].l;
    pdm.push(up > down && up > 0 ? up : 0);
    mdm.push(down > up && down > 0 ? down : 0);
  }
  const wilder = (v) => {
    const out = []; let s = v.slice(0, p).reduce((a, b) => a + b, 0);
    out.push(s);
    for (let i = p; i < v.length; i++) { s = s - s / p + v[i]; out.push(s); }
    return out;
  };
  const str = wilder(tr), sp = wilder(pdm), sm = wilder(mdm), dx = [];
  let plusDi = null, minusDi = null;
  for (let i = 0; i < str.length; i++) {
    if (!str[i]) continue;
    plusDi = 100 * sp[i] / str[i]; minusDi = 100 * sm[i] / str[i];
    const sum = plusDi + minusDi;
    dx.push(sum ? 100 * Math.abs(plusDi - minusDi) / sum : 0);
  }
  if (!dx.length) return { adx: null, plusDi, minusDi };
  let a = dx.slice(0, p).reduce((x, y) => x + y, 0) / Math.min(p, dx.length);
  for (let i = p; i < dx.length; i++) a = (a * (p - 1) + dx[i]) / p;
  return { adx: a, plusDi, minusDi };
}

// Supertrend (ATR): tendência + nível de invalidação dinâmico.
export function supertrend(cs, p = 10, mult = 3) {
  const atrs = atrSeries(cs, p);
  let finalUpper = null, finalLower = null, dir = null, value = null;
  for (let i = 0; i < cs.length; i++) {
    if (atrs[i] === null) continue;
    const hl2 = (cs[i].h + cs[i].l) / 2;
    const upper = hl2 + mult * atrs[i], lower = hl2 - mult * atrs[i];
    if (finalUpper === null) { finalUpper = upper; finalLower = lower; dir = 'bullish'; }
    else {
      finalUpper = (upper < finalUpper || cs[i - 1].c > finalUpper) ? upper : finalUpper;
      finalLower = (lower > finalLower || cs[i - 1].c < finalLower) ? lower : finalLower;
      if (dir === 'bullish' && cs[i].c < finalLower) dir = 'bearish';
      else if (dir === 'bearish' && cs[i].c > finalUpper) dir = 'bullish';
    }
    value = dir === 'bullish' ? finalLower : finalUpper;
  }
  return { direction: dir, value };
}

export function stochastic(cs, p = 14, smooth = 3) {
  const raw = cs.map((c, i) => {
    if (i < p - 1) return null;
    const w = cs.slice(i - p + 1, i + 1);
    const hi = Math.max(...w.map((x) => x.h)), lo = Math.min(...w.map((x) => x.l));
    return hi === lo ? 50 : 100 * (c.c - lo) / (hi - lo);
  });
  const kSeries = raw.map((_, i) => {
    const w = raw.slice(i - smooth + 1, i + 1);
    return w.length === smooth && w.every((x) => x !== null)
      ? w.reduce((a, b) => a + b, 0) / smooth : null;
  });
  const k = kSeries.filter((x) => x !== null).at(-1) ?? null;
  const dSeries = kSeries.map((_, i) => {
    const w = kSeries.slice(i - 2, i + 1);
    return w.length === 3 && w.every((x) => x !== null)
      ? w.reduce((a, b) => a + b, 0) / 3 : null;
  });
  const d = dSeries.filter((x) => x !== null).at(-1) ?? null;
  return { k, d };
}

export function cci(cs, p = 20) {
  if (cs.length < p) return null;
  const tp = cs.map((c) => (c.h + c.l + c.c) / 3), w = tp.slice(-p);
  const mean = w.reduce((a, b) => a + b, 0) / p;
  const md = w.reduce((a, b) => a + Math.abs(b - mean), 0) / p;
  return md === 0 ? 0 : (tp.at(-1) - mean) / (0.015 * md);
}

export function bollinger(c, p = 20, mult = 2) {
  const w = c.slice(-p), middle = w.reduce((a, b) => a + b, 0) / w.length;
  const sd = Math.sqrt(w.reduce((a, b) => a + (b - middle) ** 2, 0) / w.length);
  const upper = middle + mult * sd, lower = middle - mult * sd;
  return { middle, upper, lower,
           percentB: upper === lower ? 0.5 : (c.at(-1) - lower) / (upper - lower),
           bandwidth: middle ? (upper - lower) / middle : 0 };
}
export function keltner(cs, p = 20, mult = 2) {
  const middle = ema(cs.map((c) => c.c), p).at(-1), a = atr(cs, 14);
  return { middle, upper: middle + mult * a, lower: middle - mult * a };
}
export function donchian(cs, p = 20) {
  const prior = cs.slice(-p - 1, -1), last = cs.at(-1);
  if (!prior.length) return { upper: null, lower: null, breakout: null };
  const upper = Math.max(...prior.map((c) => c.h));
  const lower = Math.min(...prior.map((c) => c.l));
  return { upper, lower,
           breakout: last.c > upper ? 'bullish' : last.c < lower ? 'bearish' : null };
}
export function obv(cs) {
  let total = 0; const series = [0];
  for (let i = 1; i < cs.length; i++) {
    const v = Number(cs[i].v) || 0;
    total += cs[i].c > cs[i - 1].c ? v : cs[i].c < cs[i - 1].c ? -v : 0;
    series.push(total);
  }
  const avgVol = cs.slice(-20).reduce((a, c) => a + (Number(c.v) || 0), 0) / Math.min(20, cs.length);
  const slope = avgVol > 0 && series.length > 20
    ? (series.at(-1) - series.at(-21)) / (20 * avgVol) : null;
  return { value: total, slope };
}
export function mfi(cs, p = 14) {
  if (cs.length <= p) return null;
  let pos = 0, neg = 0;
  for (let i = cs.length - p; i < cs.length; i++) {
    const tp = (cs[i].h + cs[i].l + cs[i].c) / 3;
    const prev = (cs[i - 1].h + cs[i - 1].l + cs[i - 1].c) / 3;
    const flow = tp * (Number(cs[i].v) || 0);
    if (tp > prev) pos += flow; else if (tp < prev) neg += flow;
  }
  if (pos + neg === 0) return null;
  return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
}
export function sessionVwap(cs) {
  if (!cs.length) return null;
  const dayStart = new Date(cs.at(-1).t); dayStart.setUTCHours(0, 0, 0, 0);
  let pv = 0, vol = 0;
  for (const c of cs) {
    if (c.t < dayStart.getTime()) continue;
    const v = Number(c.v) || 0;
    pv += ((c.h + c.l + c.c) / 3) * v; vol += v;
  }
  return vol > 0 ? pv / vol : null;
}
// Pivots clássicos do dia UTC anterior (agregado das velas reais).
export function classicPivots(cs) {
  if (!cs.length) return null;
  const dayStart = new Date(cs.at(-1).t); dayStart.setUTCHours(0, 0, 0, 0);
  const prev = cs.filter((c) => c.t < dayStart.getTime() &&
                                c.t >= dayStart.getTime() - 24 * 3600e3);
  if (prev.length < 2) return null;
  const h = Math.max(...prev.map((c) => c.h)), l = Math.min(...prev.map((c) => c.l));
  const close = prev.at(-1).c, pivot = (h + l + close) / 3;
  return { pivot, r1: 2 * pivot - l, s1: 2 * pivot - h,
           r2: pivot + (h - l), s2: pivot - (h - l) };
}

// Qualidade de dados: velas inválidas/fora de ordem/desatualizadas não
// geram sinal. Gaps são registados (ouro tem pausas normais; gap grande
// em BTC é aviso, não invenção de velas em falta).
export function validateCandles(cs, tf, now) {
  const issues = [];
  if (!Array.isArray(cs) || cs.length < 60) issues.push('dados insuficientes');
  let gaps = 0, maxGapMs = 0;
  const tfMs = TF_MS[tf] || 0;
  (cs || []).forEach((c, i) => {
    const vals = [c?.t, c?.o, c?.h, c?.l, c?.c].map(Number);
    if (!vals.every(Number.isFinite)) issues.push(`vela ${i} inválida`);
    else if (c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c) || c.h < c.l) {
      issues.push(`vela ${i} OHLC incoerente`);
    }
    if (i > 0) {
      const dt = Number(c.t) - Number(cs[i - 1].t);
      if (!(dt > 0)) issues.push('velas fora de ordem/duplicadas');
      else if (tfMs && dt > tfMs * 1.5) { gaps++; maxGapMs = Math.max(maxGapMs, dt); }
    }
  });
  const last = cs?.at(-1);
  const ageMs = Number.isFinite(Number(now)) && last ? Number(now) - Number(last.t) : null;
  const stale = ageMs !== null && tfMs > 0 && ageMs > Math.max(tfMs * 2.5, tfMs + 30 * 60e3);
  if (stale) issues.push('dados desatualizados');
  return { ok: issues.length === 0, issues: [...new Set(issues)], gaps, maxGapMs,
           lastCandleAgeMinutes: ageMs === null ? null : Math.round(ageMs / 60000), stale };
}

const swings = (cs, k = 3) => {
  const hi = [], lo = [];
  for (let i = k; i < cs.length - k; i++) {
    if (cs.slice(i - k, i + k + 1).every((x, j) => j === k || x.h < cs[i].h)) hi.push({ i, p: cs[i].h });
    if (cs.slice(i - k, i + k + 1).every((x, j) => j === k || x.l > cs[i].l)) lo.push({ i, p: cs[i].l });
  }
  return { hi, lo };
};

// Qualidade do rompimento na vela FECHADA de confirmação (regra da
// foto do Leomonde, traduzida sem promessas): só há tentativa quando a
// vela atravessa um nível que estava do outro lado do fecho anterior
// (resistência/Donchian/swing para cima, suporte para baixo).
//   FORTE: corpo >= 55% do range, fecho >= 0,10× ATR além do nível,
//     pavio de rejeição <= 25% do range e fecho no quarto extremo da
//     vela na direção do rompimento — confirma a entrada.
//   FRACO: fecho de volta dentro do nível ou < 0,08× ATR além dele
//     (sem deslocamento), corpo < 35% do range, pavio de rejeição
//     > 35% do range, vela contra a direção, doji no nível ou padrão
//     engulfing/pin bar contra — NÃO entrar nesse rompimento (VIP retém).
//   MODERADO: tentativa que não é forte nem fraca — neutro, não veta
//     (para o filtro não fechar demais). Sem tentativa = 'none', neutro:
//     entradas de tendência/pullback sem rompimento não são travadas.
export function classifyBreakoutCandle({ candle, previousClose = null, atr: atrVal = null,
                                         resistance = null, support = null, pattern = null } = {}) {
  const none = { direction: null, quality: 'none', level: null, bodyRatio: null,
                 displacementAtr: null, rejectionWickRatio: null, reasons: [] };
  if (!candle || ![candle.o, candle.h, candle.l, candle.c].every(Number.isFinite)) return none;
  const range = Math.max(candle.h - candle.l, 1e-9);
  const bodyRatio = Math.abs(candle.c - candle.o) / range;
  const scale = Number.isFinite(atrVal) && atrVal > 0 ? atrVal : range;
  const prev = Number.isFinite(previousClose) ? previousClose : candle.o;
  const attempts = [];
  if (Number.isFinite(resistance) && candle.h > resistance &&
      (prev <= resistance || candle.o <= resistance)) {
    attempts.push({ direction: 'bullish', level: resistance, s: 1,
                    rejection: (candle.h - Math.max(candle.o, candle.c)) / range,
                    closeFromExtreme: (candle.h - candle.c) / range });
  }
  if (Number.isFinite(support) && candle.l < support &&
      (prev >= support || candle.o >= support)) {
    attempts.push({ direction: 'bearish', level: support, s: -1,
                    rejection: (Math.min(candle.o, candle.c) - candle.l) / range,
                    closeFromExtreme: (candle.c - candle.l) / range });
  }
  if (!attempts.length) return { ...none, bodyRatio: +bodyRatio.toFixed(3) };
  // Vela gigante que atravessa os dois lados: vale o lado do corpo.
  const att = attempts.length === 1 ? attempts[0]
    : attempts.find((x) => x.s * (candle.c - candle.o) > 0) || attempts[0];
  const displacementAtr = att.s * (candle.c - att.level) / scale;
  const aligned = att.s * (candle.c - candle.o) > 0;
  const patternAgainst = (att.direction === 'bullish' && pattern?.startsWith('bearish')) ||
                         (att.direction === 'bearish' && pattern?.startsWith('bullish'));
  const patternFavor = (att.direction === 'bullish' && pattern?.startsWith('bullish')) ||
                       (att.direction === 'bearish' && pattern?.startsWith('bearish'));
  const reasons = [];
  if (displacementAtr <= 0) reasons.push('fecho de volta dentro do nível');
  else if (displacementAtr < 0.08) reasons.push('fecho colado ao nível, sem deslocamento');
  if (bodyRatio < 0.35) reasons.push(`corpo pequeno (${Math.round(bodyRatio * 100)}% do range)`);
  if (att.rejection > 0.35) reasons.push(`pavio de rejeição grande (${Math.round(att.rejection * 100)}% do range)`);
  if (!aligned) reasons.push('vela contra a direção do rompimento');
  if (pattern === 'doji') reasons.push('doji no nível — indecisão/exaustão');
  if (patternAgainst) reasons.push(`padrão contra (${pattern})`);
  let quality = 'moderate';
  if (reasons.length) quality = 'weak';
  else if (bodyRatio >= 0.55 && displacementAtr >= 0.10 &&
           att.rejection <= 0.25 && att.closeFromExtreme <= 0.25) {
    quality = 'strong';
    reasons.push(`corpo ${Math.round(bodyRatio * 100)}% do range, fecho ${displacementAtr.toFixed(2)}× ATR além do nível`);
    if (patternFavor) reasons.push(`padrão a favor (${pattern})`);
  }
  return { direction: att.direction, quality, level: att.level,
           bodyRatio: +bodyRatio.toFixed(3),
           displacementAtr: +displacementAtr.toFixed(3),
           rejectionWickRatio: +att.rejection.toFixed(3), reasons };
}

// Padrões de vela com contexto/localização/confirmação — nunca isolados
// (fotos do Leomonde: estrela da manhã/noite e doji star, três
// soldados/corvos, três métodos, bebé abandonado, top 5 gatilhos,
// marubozu/martelo invertido, harami/three inside, pinça/tweezer,
// spinning top, subtipos de doji, kicker, hikkake, J-hook/pullback
// breakout, rising/falling windows e three strike).
// strength 'strong' só com contexto (movimento prévio contrário/a favor,
// localização junto a suporte/resistência ou rompimento estrutural) E
// confirmação no fecho da última vela fechada; sem isso é 'moderate'
// (pontua pouco e não veta no VIP). Spinning top e doji libélula/lápide/
// pernas longas são alertas contextuais moderados, sem veto isolado.
// Bebé abandonado exige gap REAL entre corpos — sem gap nas velas, não
// se inventa o padrão. Marubozu só conta em rompimento estrutural
// (fecho além de Donchian/swing na direção).
export function detectCandlePattern(candles, context = {}) {
  const none = { pattern: null, direction: null, strength: null, context: [] };
  if (!Array.isArray(candles) || candles.length < 2) return none;
  const cs = candles.filter((c) => c && [c.o, c.h, c.l, c.c].every(Number.isFinite));
  if (cs.length < 2) return none;
  const atrVal = Number(context.atr) > 0 ? Number(context.atr) : null;
  const body = (c) => Math.abs(c.c - c.o);
  const range = (c) => Math.max(c.h - c.l, 1e-9);
  const upper = (c) => c.h - Math.max(c.o, c.c);
  const lower = (c) => Math.min(c.o, c.c) - c.l;
  const bull = (c) => c.c > c.o, bear = (c) => c.c < c.o;
  const bodyRatio = (c) => body(c) / range(c);
  const closePos = (c) => (c.c - c.l) / range(c); // 1 = fecho no topo
  const last = cs.at(-1), prev = cs.at(-2);
  const scale = atrVal || range(last);
  // Movimento prévio (antes das velas do padrão) em ATR.
  const priorMove = (cs.at(-3).c - cs[Math.max(0, cs.length - 8)].c) / scale;
  const priorDown = priorMove <= -0.8, priorUp = priorMove >= 0.8;
  const support = Number(context.support), resistance = Number(context.resistance);
  const nearSupport = Number.isFinite(support) && atrVal &&
    last.c - support <= 0.8 * atrVal && last.c >= support - 0.2 * atrVal;
  const nearResistance = Number.isFinite(resistance) && atrVal &&
    resistance - last.c <= 0.8 * atrVal && last.c <= resistance + 0.2 * atrVal;
  const structural = context.structuralBreakout || null; // 'bullish'|'bearish'|null
  const make = (pattern, direction, strong, why) => ({
    pattern, direction, strength: strong ? 'strong' : 'moderate',
    context: why.filter(Boolean),
  });
  const ctxBull = [priorDown && 'após queda', nearSupport && 'junto ao suporte',
                   structural === 'bullish' && 'rompimento estrutural para cima'];
  const ctxBear = [priorUp && 'após subida', nearResistance && 'junto à resistência',
                   structural === 'bearish' && 'rompimento estrutural para baixo'];
  const hasCtxBull = ctxBull.some(Boolean), hasCtxBear = ctxBear.some(Boolean);
  // Contexto de continuação (windows/J-hook): tendência prévia na
  // direção, localização favorável ou rompimento estrutural alinhado.
  const ctxBullContinuation = [priorUp && 'após subida',
    nearSupport && 'junto ao suporte',
    structural === 'bullish' && 'rompimento estrutural para cima'];
  const ctxBearContinuation = [priorDown && 'após queda',
    nearResistance && 'junto à resistência',
    structural === 'bearish' && 'rompimento estrutural para baixo'];
  const hasCtxBullContinuation = ctxBullContinuation.some(Boolean);
  const hasCtxBearContinuation = ctxBearContinuation.some(Boolean);

  // Padrões de 4 velas primeiro, para não serem capturados por uma
  // leitura parcial das últimas 3 velas.
  if (cs.length >= 4) {
    const [c1, c2, c3, c4] = cs.slice(-4);
    // Three white strike (baixa): três velas brancas ascendentes e uma
    // vela negra que abre no topo e fecha abaixo da abertura da 1ª.
    // Simétrico: three black strike (alta).
    if ([c1, c2, c3].every((c) => bull(c) && bodyRatio(c) >= 0.4) &&
        c2.c > c1.c && c3.c > c2.c && bear(c4) &&
        c4.o >= c3.c && c4.c <= c1.o && body(c4) >= body(c3) &&
        (priorUp || nearResistance)) {
      return make('bearish three white strike', 'bearish',
                  bodyRatio(c4) >= 0.5 && closePos(c4) <= 0.25,
                  [...ctxBear, 'três brancas anuladas pela vela negra final']);
    }
    if ([c1, c2, c3].every((c) => bear(c) && bodyRatio(c) >= 0.4) &&
        c2.c < c1.c && c3.c < c2.c && bull(c4) &&
        c4.o <= c3.c && c4.c >= c1.o && body(c4) >= body(c3) &&
        (priorDown || nearSupport)) {
      return make('bullish three black strike', 'bullish',
                  bodyRatio(c4) >= 0.5 && closePos(c4) >= 0.75,
                  [...ctxBull, 'três negras anuladas pela vela branca final']);
    }
    // Hikkake: inside bar, falso rompimento para um lado e confirmação
    // de reversão para o lado oposto fechando além do extremo contrário
    // da inside bar. Sem falso rompimento + confirmação, não conta.
    const insideBar = c2.h < c1.h && c2.l > c1.l &&
      range(c2) < range(c1);
    if (insideBar && c3.h > c2.h && bear(c4) && c4.c < c2.l &&
        (priorUp || nearResistance)) {
      return make('bearish hikkake', 'bearish',
                  bodyRatio(c4) >= 0.45 && c4.c < c1.l,
                  [...ctxBear, 'falso rompimento para cima da inside bar',
                   'confirmação vendedora abaixo do mínimo da inside bar']);
    }
    if (insideBar && c3.l < c2.l && bull(c4) && c4.c > c2.h &&
        (priorDown || nearSupport)) {
      return make('bullish hikkake', 'bullish',
                  bodyRatio(c4) >= 0.45 && c4.c > c1.h,
                  [...ctxBull, 'falso rompimento para baixo da inside bar',
                   'confirmação compradora acima do máximo da inside bar']);
    }
  }

  if (cs.length >= 3) {
    const [c1, c2, c3] = cs.slice(-3);
    const mid1 = (c1.o + c1.c) / 2;
    // Bebé abandonado: doji com gap real dos dois lados.
    const doji2 = bodyRatio(c2) < 0.1;
    if (bear(c1) && doji2 && bull(c3) &&
        Math.max(c2.o, c2.c) < Math.min(c1.o, c1.c) &&
        Math.min(c3.o, c3.c) > Math.max(c2.o, c2.c) && c3.c > mid1) {
      return make('bullish abandoned baby', 'bullish', hasCtxBull || c3.c > c1.o,
                  [...ctxBull, 'gap real dos dois lados do doji']);
    }
    if (bull(c1) && doji2 && bear(c3) &&
        Math.min(c2.o, c2.c) > Math.max(c1.o, c1.c) &&
        Math.max(c3.o, c3.c) < Math.min(c2.o, c2.c) && c3.c < mid1) {
      return make('bearish abandoned baby', 'bearish', hasCtxBear || c3.c < c1.o,
                  [...ctxBear, 'gap real dos dois lados do doji']);
    }
    // Morning/evening doji star: estrela com a vela do meio doji.
    // Bebé abandonado acima continua a ter prioridade quando há gap
    // real dos dois lados; sem isso, não se duplica a estrela genérica.
    if (bear(c1) && bodyRatio(c1) >= 0.45 && doji2 &&
        bull(c3) && c3.c > mid1 && body(c3) >= 0.45 * body(c1) &&
        hasCtxBull) {
      return make('bullish morning doji star', 'bullish', true,
                  [...ctxBull, 'doji no meio e fecho acima do meio da 1ª vela']);
    }
    if (bull(c1) && bodyRatio(c1) >= 0.45 && doji2 &&
        bear(c3) && c3.c < mid1 && body(c3) >= 0.45 * body(c1) &&
        hasCtxBear) {
      return make('bearish evening doji star', 'bearish', true,
                  [...ctxBear, 'doji no meio e fecho abaixo do meio da 1ª vela']);
    }
    // Estrela da manhã/noite.
    if (bear(c1) && bodyRatio(c1) >= 0.45 && body(c2) <= 0.35 * body(c1) &&
        bull(c3) && c3.c > mid1 && body(c3) >= 0.45 * body(c1)) {
      return make('bullish morning star', 'bullish', hasCtxBull,
                  [...ctxBull, 'fecho acima do meio da 1ª vela']);
    }
    if (bull(c1) && bodyRatio(c1) >= 0.45 && body(c2) <= 0.35 * body(c1) &&
        bear(c3) && c3.c < mid1 && body(c3) >= 0.45 * body(c1)) {
      return make('bearish evening star', 'bearish', hasCtxBear,
                  [...ctxBear, 'fecho abaixo do meio da 1ª vela']);
    }
    // Três soldados brancos / três corvos pretos.
    const soldiers = [c1, c2, c3].every((c) => bull(c) && bodyRatio(c) >= 0.45 &&
      upper(c) / range(c) <= 0.3) && c2.c > c1.c && c3.c > c2.c &&
      c2.o > c1.o && c2.o < c1.c && c3.o > c2.o && c3.o < c2.c;
    if (soldiers) {
      return make('bullish three white soldiers', 'bullish',
                  structural === 'bullish' || priorUp || nearSupport,
                  [...ctxBull, priorUp && 'continuação de alta']);
    }
    const crows = [c1, c2, c3].every((c) => bear(c) && bodyRatio(c) >= 0.45 &&
      lower(c) / range(c) <= 0.3) && c2.c < c1.c && c3.c < c2.c &&
      c2.o < c1.o && c2.o > c1.c && c3.o < c2.o && c3.o > c2.c;
    if (crows) {
      return make('bearish three black crows', 'bearish',
                  structural === 'bearish' || priorDown || nearResistance,
                  [...ctxBear, priorDown && 'continuação de baixa']);
    }
    // Three inside up/down = harami confirmado pela vela seguinte:
    // corpo pequeno dentro do corpo grande anterior + fecho de
    // confirmação além do meio desse corpo. É o mesmo evento do harami
    // confirmado, por isso tem este nome e não se duplica. Sem a vela
    // seguinte, o harami isolado é só moderado (ver abaixo).
    const tol = 0.02 * scale;
    if (bear(c1) && bodyRatio(c1) >= 0.45 && bull(c2) &&
        body(c2) <= 0.5 * body(c1) &&
        Math.min(c2.o, c2.c) >= c1.c - tol &&
        Math.max(c2.o, c2.c) <= c1.o + tol &&
        bull(c3) && c3.c > mid1 && c3.c > Math.max(c2.o, c2.c) &&
        (priorDown || nearSupport)) {
      return make('bullish three inside up', 'bullish', true,
                  [...ctxBull, 'harami confirmado pela vela seguinte compradora']);
    }
    if (bull(c1) && bodyRatio(c1) >= 0.45 && bear(c2) &&
        body(c2) <= 0.5 * body(c1) &&
        Math.min(c2.o, c2.c) >= c1.o - tol &&
        Math.max(c2.o, c2.c) <= c1.c + tol &&
        bear(c3) && c3.c < mid1 && c3.c < Math.min(c2.o, c2.c) &&
        (priorUp || nearResistance)) {
      return make('bearish three inside down', 'bearish', true,
                  [...ctxBear, 'harami confirmado pela vela seguinte vendedora']);
    }
  }
  if (cs.length >= 5) {
    const [c1, c2, c3, c4, c5] = cs.slice(-5);
    const smalls = [c2, c3, c4];
    // Três métodos de alta/baixa (continuação).
    if (bull(c1) && bodyRatio(c1) >= 0.5 && bull(c5) && c5.c > c1.c &&
        smalls.every((c) => c.h <= c1.h + 0.05 * scale && c.l >= c1.l &&
                            body(c) <= 0.6 * body(c1)) &&
        smalls.filter(bear).length >= 2) {
      return make('bullish rising three methods', 'bullish',
                  structural === 'bullish' || priorUp,
                  ['pausa dentro da vela de impulso', 'fecho acima do impulso']);
    }
    if (bear(c1) && bodyRatio(c1) >= 0.5 && bear(c5) && c5.c < c1.c &&
        smalls.every((c) => c.l >= c1.l - 0.05 * scale && c.h <= c1.h &&
                            body(c) <= 0.6 * body(c1)) &&
        smalls.filter(bull).length >= 2) {
      return make('bearish falling three methods', 'bearish',
                  structural === 'bearish' || priorDown,
                  ['pausa dentro da vela de impulso', 'fecho abaixo do impulso']);
    }
  }
  // J-hook / pullback breakout: rompimento fechado de um nível, pullback
  // que testa sem fechar de volta para dentro e última vela a fazer o
  // gancho de volta na direção, acima/abaixo do extremo do pullback.
  // A sequência é o contexto; forte exige ainda tendência/rompimento
  // estrutural alinhado ou fecho além do extremo da vela de rompimento.
  for (let i = cs.length - 3; i >= Math.max(3, cs.length - 5); i--) {
    const breakoutCandle = cs[i];
    const pullback = cs.slice(i + 1, -1);
    if (!pullback.length || pullback.length > 3) continue;
    const before = cs.slice(Math.max(0, i - 10), i);
    if (before.length < 3) continue;
    const levelUp = Math.max(...before.map((c) => c.h));
    if (bull(breakoutCandle) && bodyRatio(breakoutCandle) >= 0.45 &&
        breakoutCandle.c > levelUp + 0.08 * scale &&
        pullback.every((c) => c.c > levelUp - 0.08 * scale) &&
        pullback.some((c) => c.l <= levelUp + 0.35 * scale ||
                             c.l < breakoutCandle.c - 0.25 * scale) &&
        pullback.some((c) => bear(c) ||
                             c.c < breakoutCandle.c - 0.25 * scale) &&
        bull(last) && closePos(last) >= 0.55 &&
        last.c > Math.max(...pullback.map((c) => c.h)) &&
        last.c > levelUp && hasCtxBullContinuation) {
      return make('bullish j-hook pullback breakout', 'bullish',
                  structural === 'bullish' || last.c > breakoutCandle.h,
                  [...ctxBullContinuation,
                   'rompimento, pullback a segurar o nível e gancho comprador']);
    }
    const levelDown = Math.min(...before.map((c) => c.l));
    if (bear(breakoutCandle) && bodyRatio(breakoutCandle) >= 0.45 &&
        breakoutCandle.c < levelDown - 0.08 * scale &&
        pullback.every((c) => c.c < levelDown + 0.08 * scale) &&
        pullback.some((c) => c.h >= levelDown - 0.35 * scale ||
                             c.h > breakoutCandle.c + 0.25 * scale) &&
        pullback.some((c) => bull(c) ||
                             c.c > breakoutCandle.c + 0.25 * scale) &&
        bear(last) && closePos(last) <= 0.45 &&
        last.c < Math.min(...pullback.map((c) => c.l)) &&
        last.c < levelDown && hasCtxBearContinuation) {
      return make('bearish j-hook pullback breakout', 'bearish',
                  structural === 'bearish' || last.c < breakoutCandle.l,
                  [...ctxBearContinuation,
                   'rompimento, pullback a segurar o nível e gancho vendedor']);
    }
  }

  // Kicker de alta/baixa: reversão brusca com gap REAL entre corpos —
  // a 2ª vela abre além da abertura da 1ª, sem sobreposição de corpos,
  // e fecha com corpo dominante além do extremo anterior. Sem gap real
  // ou sem contexto de reversão/localização, não se inventa kicker.
  if (bear(prev) && bodyRatio(prev) >= 0.45 && bull(last) &&
      bodyRatio(last) >= 0.55 && last.o > prev.o + 0.05 * scale &&
      last.c > prev.h && body(last) >= 0.8 * body(prev) && hasCtxBull) {
    return make('bullish kicker', 'bullish',
                closePos(last) >= 0.75 && last.o - prev.o >= 0.15 * scale,
                [...ctxBull, 'gap real entre corpos e fecho acima do máximo anterior']);
  }
  if (bull(prev) && bodyRatio(prev) >= 0.45 && bear(last) &&
      bodyRatio(last) >= 0.55 && last.o < prev.o - 0.05 * scale &&
      last.c < prev.l && body(last) >= 0.8 * body(prev) && hasCtxBear) {
    return make('bearish kicker', 'bearish',
                closePos(last) <= 0.25 && prev.o - last.o >= 0.15 * scale,
                [...ctxBear, 'gap real entre corpos e fecho abaixo do mínimo anterior']);
  }
  // Rising/falling window: gap REAL entre extremos (mínimo acima do
  // máximo anterior, ou máximo abaixo do mínimo anterior) que fica por
  // preencher no fecho. Continuação só com tendência/estrutura alinhada.
  const shootingRejection = upper(last) / range(last) > 0.55 &&
    closePos(last) <= 0.5 && (priorUp || nearResistance);
  const hammerRejection = lower(last) / range(last) > 0.55 &&
    closePos(last) >= 0.5 && (priorDown || nearSupport);
  if (last.l > prev.h + 0.02 * scale && last.c > prev.h &&
      !shootingRejection && hasCtxBullContinuation) {
    return make('bullish rising window', 'bullish',
                (priorUp && structural === 'bullish') ||
                (bull(last) && bodyRatio(last) >= 0.55 &&
                 last.l - prev.h >= 0.1 * scale),
                [...ctxBullContinuation,
                 'gap real para cima por preencher (rising window)']);
  }
  if (last.h < prev.l - 0.02 * scale && last.c < prev.l &&
      !hammerRejection && hasCtxBearContinuation) {
    return make('bearish falling window', 'bearish',
                (priorDown && structural === 'bearish') ||
                (bear(last) && bodyRatio(last) >= 0.55 &&
                 prev.l - last.h >= 0.1 * scale),
                [...ctxBearContinuation,
                 'gap real para baixo por preencher (falling window)']);
  }
  // Marubozu: corpo quase sem pavios, SÓ em rompimento estrutural.
  if (bodyRatio(last) >= 0.9 && upper(last) / range(last) <= 0.06 &&
      lower(last) / range(last) <= 0.06 && body(last) >= 0.6 * scale) {
    if (bull(last) && structural === 'bullish') {
      return make('bullish marubozu', 'bullish', true,
                  ['rompimento estrutural para cima', 'corpo sem pavios de rejeição']);
    }
    if (bear(last) && structural === 'bearish') {
      return make('bearish marubozu', 'bearish', true,
                  ['rompimento estrutural para baixo', 'corpo sem pavios de rejeição']);
    }
    // Sem rompimento estrutural não é gatilho — cai para engulfing/doji.
  }
  // Engolfo de alta/baixa (top 5): forte com corpo dominante + contexto.
  if (bull(last) && bear(prev) && last.c >= prev.o && last.o <= prev.c) {
    const strong = body(last) >= 1.2 * body(prev) && bodyRatio(last) >= 0.5 &&
      (hasCtxBull || last.c > prev.h);
    return make('bullish engulfing', 'bullish', strong,
                [...ctxBull, last.c > prev.h && 'fecho acima do máximo anterior']);
  }
  if (bear(last) && bull(prev) && last.c <= prev.o && last.o >= prev.c) {
    const strong = body(last) >= 1.2 * body(prev) && bodyRatio(last) >= 0.5 &&
      (hasCtxBear || last.c < prev.l);
    return make('bearish engulfing', 'bearish', strong,
                [...ctxBear, last.c < prev.l && 'fecho abaixo do mínimo anterior']);
  }
  // Dark cloud cover (venda) / piercing line (compra), simétricos:
  // abertura além do extremo anterior e fecho além do meio do corpo
  // anterior, com contexto/localização.
  if (bull(prev) && bodyRatio(prev) >= 0.45 && bear(last) &&
      last.o > prev.c && last.c < (prev.o + prev.c) / 2 && last.c > prev.o) {
    return make('bearish dark cloud cover', 'bearish',
                hasCtxBear || last.o > prev.h,
                [...ctxBear, 'fecho abaixo do meio do corpo comprador anterior']);
  }
  if (bear(prev) && bodyRatio(prev) >= 0.45 && bull(last) &&
      last.o < prev.c && last.c > (prev.o + prev.c) / 2 && last.c < prev.o) {
    return make('bullish piercing line', 'bullish',
                hasCtxBull || last.o < prev.l,
                [...ctxBull, 'fecho acima do meio do corpo vendedor anterior']);
  }
  // Pinça/tweezer: dois máximos/mínimos praticamente iguais com
  // rejeição na segunda vela. Forte só com movimento prévio E
  // localização no nível; com um só contexto fica moderado.
  const tweezerTol = Math.max(0.05 * scale,
                              0.05 * Math.max(range(prev), range(last)));
  if (Math.abs(prev.h - last.h) <= tweezerTol &&
      (priorUp || nearResistance) &&
      (bear(last) || closePos(last) <= 0.4) &&
      upper(last) / range(last) >= 0.15) {
    return make('bearish tweezer top', 'bearish',
                priorUp && nearResistance && bear(last) &&
                last.c < (prev.o + prev.c) / 2,
                [...ctxBear, 'pinça de topo: máximos iguais com rejeição']);
  }
  if (Math.abs(prev.l - last.l) <= tweezerTol &&
      (priorDown || nearSupport) &&
      (bull(last) || closePos(last) >= 0.6) &&
      lower(last) / range(last) >= 0.15) {
    return make('bullish tweezer bottom', 'bullish',
                priorDown && nearSupport && bull(last) &&
                last.c > (prev.o + prev.c) / 2,
                [...ctxBull, 'pinça de fundo: mínimos iguais com rejeição']);
  }
  // Subtipos de doji e spinning top: alertas contextuais moderados.
  // Não são gatilho isolado nem veto novo; a direção só aparece quando
  // localização/movimento prévio dão sentido à rejeição.
  if (bodyRatio(last) < 0.1 && range(last) >= 0.35 * scale) {
    if (bodyRatio(last) < 0.025 && lower(last) / range(last) >= 0.6 &&
        upper(last) / range(last) <= 0.12 && closePos(last) >= 0.85) {
      const contextual = priorDown || nearSupport;
      return make('dragonfly doji', contextual ? 'bullish' : null, false,
                  [...(contextual ? ctxBull : []),
                   'doji libélula: rejeição de preços baixos, alerta contextual']);
    }
    if (bodyRatio(last) < 0.025 && upper(last) / range(last) >= 0.6 &&
        lower(last) / range(last) <= 0.12 && closePos(last) <= 0.15) {
      const contextual = priorUp || nearResistance;
      return make('gravestone doji', contextual ? 'bearish' : null, false,
                  [...(contextual ? ctxBear : []),
                   'doji lápide: rejeição de preços altos, alerta contextual']);
    }
    if (upper(last) / range(last) >= 0.3 &&
        lower(last) / range(last) >= 0.3) {
      return make('long-legged doji', null, false,
                  [nearSupport && 'junto ao suporte',
                   nearResistance && 'junto à resistência',
                   'doji de pernas longas: indecisão, alerta contextual']);
    }
  }
  if (bodyRatio(last) >= 0.1 && bodyRatio(last) <= 0.3 &&
      range(last) >= 0.35 * scale &&
      upper(last) >= Math.max(body(last), 0.25 * range(last)) &&
      lower(last) >= Math.max(body(last), 0.25 * range(last))) {
    return make('spinning top', null, false,
                [nearSupport && 'junto ao suporte',
                 nearResistance && 'junto à resistência',
                 'spinning top: indecisão, alerta contextual']);
  }
  // Martelo SÓ confirmado pela vela seguinte: martelo na vela anterior
  // (após queda/junto ao suporte) + vela atual compradora a fechar acima
  // do corpo do martelo. Martelo na última vela, sem vela seguinte, é
  // apenas moderado/não confirmado (ver abaixo).
  const prevLongLower = lower(prev) >= 2 * Math.max(body(prev), 1e-9) &&
    lower(prev) / range(prev) > 0.55 && upper(prev) / range(prev) <= 0.15;
  if (prevLongLower && (priorDown || nearSupport) && bull(last) &&
      last.c > Math.max(prev.o, prev.c) && closePos(last) >= 0.5) {
    return make('bullish hammer', 'bullish', true,
                [...ctxBull, 'martelo confirmado pela vela seguinte compradora']);
  }
  if (prevLongLower && (priorUp || nearResistance) && bear(last) &&
      last.c < Math.min(prev.o, prev.c) && closePos(last) <= 0.5) {
    return make('bearish hanging man', 'bearish', true,
                [...ctxBear, 'enforcado confirmado pela vela seguinte vendedora']);
  }
  // Martelo / enforcado: mesma forma, contexto decide. Martelo invertido
  // e estrela cadente idem (pavio superior longo).
  const longLower = lower(last) >= 2 * Math.max(body(last), 1e-9) &&
    lower(last) / range(last) > 0.55 && upper(last) / range(last) <= 0.15;
  const longUpper = upper(last) >= 2 * Math.max(body(last), 1e-9) &&
    upper(last) / range(last) > 0.55 && lower(last) / range(last) <= 0.15;
  if (longLower && (priorDown || nearSupport) && closePos(last) >= 0.5) {
    // Sem vela seguinte ainda: não confirmado, nunca forte isolado.
    return make('bullish hammer', 'bullish', false,
                [...ctxBull, 'martelo à espera de confirmação da vela seguinte']);
  }
  if (longLower && (priorUp || nearResistance)) {
    // Enforcado na última vela, sem vela seguinte vendedora: moderado.
    return make('bearish hanging man', 'bearish', false,
                [...ctxBear, 'enforcado à espera de confirmação da vela seguinte']);
  }
  if (longUpper && (priorDown || nearSupport)) {
    return make('bullish inverted hammer', 'bullish', bull(last),
                [...ctxBull, bull(last) ? 'fecho comprador confirma a rejeição' : 'sem confirmação compradora ainda']);
  }
  if (longUpper && (priorUp || nearResistance) && closePos(last) <= 0.5) {
    return make('bearish shooting star', 'bearish', bear(last) || closePos(last) <= 0.35,
                [...ctxBear, 'rejeição de preços altos com fecho na metade inferior']);
  }
  // Harami sem vela seguinte de confirmação: corpo pequeno dentro do
  // corpo grande anterior, só com contexto contrário/localização e
  // sempre moderado — pontua pouco e não veta isolado no VIP.
  const haramiTol = 0.02 * scale;
  if (bear(prev) && bodyRatio(prev) >= 0.45 && bull(last) &&
      body(last) <= 0.5 * body(prev) &&
      Math.min(last.o, last.c) >= prev.c - haramiTol &&
      Math.max(last.o, last.c) <= prev.o + haramiTol &&
      (priorDown || nearSupport)) {
    return make('bullish harami', 'bullish', false,
                [...ctxBull, 'harami à espera de confirmação da vela seguinte']);
  }
  if (bull(prev) && bodyRatio(prev) >= 0.45 && bear(last) &&
      body(last) <= 0.5 * body(prev) &&
      Math.min(last.o, last.c) >= prev.o - haramiTol &&
      Math.max(last.o, last.c) <= prev.c + haramiTol &&
      (priorUp || nearResistance)) {
    return make('bearish harami', 'bearish', false,
                [...ctxBear, 'harami à espera de confirmação da vela seguinte']);
  }
  if (lower(last) > body(last) * 2 && lower(last) / range(last) > 0.55) {
    return make('bullish pin bar', 'bullish', hasCtxBull && closePos(last) >= 0.5, ctxBull);
  }
  if (upper(last) > body(last) * 2 && upper(last) / range(last) > 0.55) {
    return make('bearish pin bar', 'bearish', hasCtxBear && closePos(last) <= 0.5, ctxBear);
  }
  if (bodyRatio(last) < 0.1) {
    return { pattern: 'doji', direction: null, strength: 'moderate', context: [] };
  }
  return none;
}

// Pullback + reteste confirmado do nível rompido (foto: "Retest Entry"):
// nas últimas ~12 velas fechadas houve fecho além do nível (máximo/mínimo
// das 20 anteriores), o preço voltou a testar o nível (dentro de
// 0,25× ATR) sem fechar de volta para dentro, e a última vela fechada
// confirma na direção do rompimento. Sem reteste real, devolve null —
// entrada de tendência sem reteste continua possível (não fechar demais).
export function detectRetest(candles, atrVal = null) {
  if (!Array.isArray(candles) || candles.length < 23) return null;
  const cs = candles;
  const last = cs.at(-1);
  const scale = Number(atrVal) > 0 ? Number(atrVal) : Math.max(last.h - last.l, 1e-9);
  for (let i = cs.length - 2; i >= Math.max(20, cs.length - 12); i--) {
    const prior = cs.slice(i - 20, i);
    const resistance = Math.max(...prior.map((c) => c.h));
    const support = Math.min(...prior.map((c) => c.l));
    const after = cs.slice(i + 1);
    if (cs[i].c > resistance + 0.08 * scale && after.length >= 1) {
      const tested = after.some((c) => c.l <= resistance + 0.25 * scale);
      const held = after.every((c) => c.c > resistance - 0.08 * scale);
      if (tested && held && last.c > resistance && last.c > last.o &&
          last.c >= cs.at(-2).c) {
        return { direction: 'bullish', level: resistance, status: 'confirmed',
                 breakoutCandlesAgo: cs.length - 1 - i };
      }
    }
    if (cs[i].c < support - 0.08 * scale && after.length >= 1) {
      const tested = after.some((c) => c.h >= support - 0.25 * scale);
      const held = after.every((c) => c.c < support + 0.08 * scale);
      if (tested && held && last.c < support && last.c < last.o &&
          last.c <= cs.at(-2).c) {
        return { direction: 'bearish', level: support, status: 'confirmed',
                 breakoutCandlesAgo: cs.length - 1 - i };
      }
    }
  }
  return null;
}


// Zonas de demanda/oferta: base de consolidação (2–5 velas de range
// pequeno) seguida de impulso forte para longe (>=1,5× ATR em até 3
// velas). Zona invalidada se o fecho atravessar a borda afastada.
// Devolve a demanda válida mais próxima abaixo e a oferta acima, com
// distância em ATR — sem zonas inventadas sem base+impulso reais.
export function detectSupplyDemand(candles, atrVal = null) {
  const out = { demand: null, supply: null };
  if (!Array.isArray(candles) || candles.length < 30) return out;
  const cs = candles, price = cs.at(-1).c;
  const scale = Number(atrVal) > 0 ? Number(atrVal)
    : Math.max(cs.at(-1).h - cs.at(-1).l, 1e-9);
  for (let end = cs.length - 4; end >= Math.max(5, cs.length - 60); end--) {
    for (let len = 2; len <= 5 && end - len + 1 >= 0; len++) {
      const base = cs.slice(end - len + 1, end + 1);
      const hi = Math.max(...base.map((c) => c.h));
      const lo = Math.min(...base.map((c) => c.l));
      if (hi - lo > 1.2 * scale) continue;
      const after = cs.slice(end + 1, end + 4);
      if (!after.length) continue;
      const impulseUp = Math.max(...after.map((c) => c.c)) - hi;
      const impulseDown = lo - Math.min(...after.map((c) => c.c));
      const since = cs.slice(end + 1);
      if (impulseUp >= 1.5 * scale && !out.demand && price > lo &&
          since.every((c) => c.c > lo - 0.1 * scale)) {
        out.demand = { low: lo, high: hi,
                       distanceAtr: +Math.max(0, (price - hi) / scale).toFixed(2) };
      }
      if (impulseDown >= 1.5 * scale && !out.supply && price < hi &&
          since.every((c) => c.c < hi + 0.1 * scale)) {
        out.supply = { low: lo, high: hi,
                       distanceAtr: +Math.max(0, (lo - price) / scale).toFixed(2) };
      }
    }
    if (out.demand && out.supply) break;
  }
  return out;
}

// Rejeição de suporte/resistência com vela de confirmação: pavio além
// do nível, fecho de volta para dentro e corpo/fecho na direção da
// rejeição. Sem fecho de confirmação não conta.
export function detectLevelRejection(candle, support = null, resistance = null, atrVal = null) {
  if (!candle || ![candle.o, candle.h, candle.l, candle.c].every(Number.isFinite)) return null;
  const range = Math.max(candle.h - candle.l, 1e-9);
  const scale = Number(atrVal) > 0 ? Number(atrVal) : range;
  const closePos = (candle.c - candle.l) / range;
  if (Number.isFinite(support) && candle.l < support - 0.05 * scale &&
      candle.c > support && candle.c > candle.o && closePos >= 0.55) {
    return { direction: 'bullish', level: support };
  }
  if (Number.isFinite(resistance) && candle.h > resistance + 0.05 * scale &&
      candle.c < resistance && candle.c < candle.o && closePos <= 0.45) {
    return { direction: 'bearish', level: resistance };
  }
  return null;
}

export function analyze(asset, tf, cs, options = {}) {
  const now = Number(options.now);
  const quality = validateCandles(cs, tf, Number.isFinite(now) ? now : undefined);
  if (!quality.ok) throw new Error(`Dados de mercado inválidos: ${quality.issues.join('; ')}`);
  const last = cs.at(-1), price = last.c, tfMs = TF_MS[tf];
  const liveOpen = Number.isFinite(now) && tfMs && last.t + tfMs > now && cs.length > 61;
  const closed = liveOpen ? cs.slice(0, -1) : cs;
  const confirm = closed.at(-1), c = closed.map((x) => x.c);
  const e9 = ema(c, 9).at(-1), e21 = ema(c, 21).at(-1), e50 = ema(c, 50).at(-1);
  const rsiVals = rsiSeries(c), r = rsiVals.filter((x) => x !== null).at(-1) ?? 50;
  const a = atr(closed), m = macd(c);
  const adxInfo = adx(closed), st = supertrend(closed);
  const stoch = stochastic(closed), cciVal = cci(closed);
  const bb = bollinger(c), kc = keltner(closed);
  const squeeze = bb.upper < kc.upper && bb.lower > kc.lower;
  const don = donchian(closed), pivots = classicPivots(closed);

  // Volume só conta se for real e consistente na fonte (Binance/Kraken
  // dão volume; se for fino/inconsistente fica neutro, não inventa).
  const recentVols = closed.slice(-30).map((x) => Number(x.v));
  const volumeReliable = recentVols.length >= 20 &&
    recentVols.filter((v) => Number.isFinite(v) && v > 0).length >= recentVols.length * 0.8 &&
    median(recentVols.filter((v) => v > 0)) > 0;
  const priorVols = closed.slice(-21, -1).map((x) => Number(x.v)).filter((v) => v > 0);
  const volumeRatio = volumeReliable && priorVols.length
    ? Number(confirm.v) / median(priorVols) : null;
  const obvInfo = volumeReliable ? obv(closed) : { value: null, slope: null };
  const mfiVal = volumeReliable ? mfi(closed) : null;
  const vwap = volumeReliable ? sessionVwap(closed) : null;

  // Regime: força de tendência (ADX) + volatilidade relativa (ATR%).
  const atrPctSeries = atrSeries(closed).map((x, i) =>
    x !== null && closed[i].c ? x / closed[i].c : null).filter((x) => x !== null);
  const atrPct = a / price;
  const volatilityPercentile = percentileRank(atrPctSeries.slice(-80), atrPct);
  const regime = adxInfo.adx === null ? 'transição'
    : adxInfo.adx >= 25 ? 'tendência forte'
    : adxInfo.adx >= 18 ? 'tendência'
    : adxInfo.adx < 15 ? 'lateral' : 'transição';

  const recent = closed.slice(-50);
  const hi = Math.max(...recent.map((x) => x.h)), lo = Math.min(...recent.map((x) => x.l));
  const range = hi - lo;
  const fib = [0.236, 0.382, 0.5, 0.618, 0.786]
    .map((f) => ({ level: f, price: +(hi - range * f).toFixed(2) }));
  // Fibonacci do impulso dominante: zona dourada 38.2–61.8% de pullback.
  const hiIdx = recent.findIndex((x) => x.h === hi), loIdx = recent.findIndex((x) => x.l === lo);
  const impulse = hiIdx > loIdx ? 'bullish' : 'bearish';
  const retracement = range > 0
    ? (impulse === 'bullish' ? (hi - price) / range : (price - lo) / range) : null;
  const fibGoldenZone = retracement !== null && retracement >= 0.382 && retracement <= 0.618;

  const sw = swings(closed.slice(-100));
  const lastHi = sw.hi.at(-1)?.p, prevHi = sw.hi.at(-2)?.p;
  const lastLo = sw.lo.at(-1)?.p, prevLo = sw.lo.at(-2)?.p;
  const hh = lastHi > prevHi, hl = lastLo > prevLo, lh = lastHi < prevHi, ll = lastLo < prevLo;
  const bosBull = Boolean(lastHi && confirm.c > lastHi);
  const bosBear = Boolean(lastLo && confirm.c < lastLo);
  // CHoCH: estrutura anterior quebrada no sentido contrário (fecho).
  const choch = (hh && hl && lastLo && confirm.c < lastLo) ? 'bearish'
    : (lh && ll && lastHi && confirm.c > lastHi) ? 'bullish' : null;
  let fvg = null;
  for (let i = Math.max(2, closed.length - 20); i < closed.length; i++) {
    if (closed[i].l > closed[i - 2].h) fvg = 'bullish';
    if (closed[i].h < closed[i - 2].l) fvg = 'bearish';
  }
  // Sweep nas últimas 3 velas fechadas: pavio além do swing, fecho dentro.
  let sweep = null;
  for (const candle of closed.slice(-3)) {
    if (lastLo && candle.l < lastLo && candle.c > lastLo) sweep = 'bullish';
    if (lastHi && candle.h > lastHi && candle.c < lastHi) sweep = 'bearish';
  }
  let ob = null;
  for (let i = Math.max(0, closed.length - 15); i < closed.length - 1; i++) {
    if (closed[i].c < closed[i].o && closed[i + 1].c > closed[i].h) ob = 'bullish';
    if (closed[i].c > closed[i].o && closed[i + 1].c < closed[i].l) ob = 'bearish';
  }
  // Divergência RSI: preço faz novo extremo, RSI não acompanha.
  let divergence = null;
  if (sw.hi.length >= 2) {
    const [p1, p2] = sw.hi.slice(-2), offset = closed.length - 100;
    const r1 = rsiVals[offset + p1.i], r2 = rsiVals[offset + p2.i];
    if (p2.p > p1.p && r1 !== null && r2 !== null && r2 < r1 - 3) divergence = 'bearish';
  }
  if (!divergence && sw.lo.length >= 2) {
    const [p1, p2] = sw.lo.slice(-2), offset = closed.length - 100;
    const r1 = rsiVals[offset + p1.i], r2 = rsiVals[offset + p2.i];
    if (p2.p < p1.p && r1 !== null && r2 !== null && r2 > r1 + 3) divergence = 'bullish';
  }
  const prevCandle = closed.at(-2);
  const body = Math.abs(confirm.c - confirm.o), candleRange = Math.max(confirm.h - confirm.l, 1e-9);

  // Suporte/resistência acionáveis: swings agrupados, nível mais próximo.
  const cluster = (levels) => {
    const out = [];
    for (const p of [...levels].sort((x, y) => x - y)) {
      if (!out.length || Math.abs(p - out.at(-1)) > a * 0.25) out.push(p);
      else out[out.length - 1] = (out.at(-1) + p) / 2;
    }
    return out;
  };
  const resistances = cluster([...sw.hi.map((x) => x.p), hi, pivots?.r1, pivots?.r2]
    .filter((p) => Number.isFinite(p) && p > price + a * 0.05));
  const supports = cluster([...sw.lo.map((x) => x.p), lo, pivots?.s1, pivots?.s2]
    .filter((p) => Number.isFinite(p) && p < price - a * 0.05));
  const nearestResistance = resistances[0] ?? null;
  const nearestSupport = supports.at(-1) ?? null;
  const roomResistanceAtr = nearestResistance !== null && a > 0
    ? (nearestResistance - price) / a : null;
  const roomSupportAtr = nearestSupport !== null && a > 0
    ? (price - nearestSupport) / a : null;

  // Padrão de vela com contexto/localização/confirmação (nunca isolado):
  // estrela da manhã/noite e doji star, três soldados/corvos, três
  // métodos, bebé abandonado (gap real), engolfo, harami/three inside,
  // pinça/tweezer, martelo (só forte confirmado pela vela seguinte),
  // martelo invertido, estrela cadente, enforcado, dark cloud/piercing,
  // marubozu só em rompimento estrutural, kicker/windows só com gap
  // real, hikkake, J-hook/pullback breakout, three strike e spinning
  // top/subtipos de doji como alerta contextual.
  const structuralBreakout = (don.breakout === 'bullish' || bosBull) ? 'bullish'
    : (don.breakout === 'bearish' || bosBear) ? 'bearish' : null;
  const patternInfo = detectCandlePattern(closed, {
    atr: a, support: nearestSupport, resistance: nearestResistance,
    structuralBreakout,
  });
  const pattern = patternInfo.pattern;

  // Nível realmente atravessado pela vela de confirmação (o mais
  // exigente dos candidatos cruzados), para classificar o rompimento.
  const crossedResistances = [don.upper, lastHi, pivots?.r1, pivots?.r2]
    .filter((p) => Number.isFinite(p) && confirm.h > p &&
                   ((prevCandle?.c ?? confirm.o) <= p || confirm.o <= p));
  const crossedSupports = [don.lower, lastLo, pivots?.s1, pivots?.s2]
    .filter((p) => Number.isFinite(p) && confirm.l < p &&
                   ((prevCandle?.c ?? confirm.o) >= p || confirm.o >= p));
  const breakout = classifyBreakoutCandle({
    candle: confirm, previousClose: prevCandle?.c ?? null, atr: a,
    resistance: crossedResistances.length ? Math.max(...crossedResistances) : null,
    support: crossedSupports.length ? Math.min(...crossedSupports) : null,
    pattern: patternInfo.strength === 'strong' || pattern === 'doji' ? pattern : null,
  });
  // Rompimento válido: forte + topos/fundos na mesma direção (HH/HL ou
  // LH/LL) ou BOS alinhado. Liquidez: stops acima do último topo /
  // abaixo do último fundo (sweep = captura e rejeição; fecho além =
  // continuação). Reteste, zonas demanda/oferta e rejeição S/R.
  const breakoutValid = breakout.quality === 'strong' &&
    ((breakout.direction === 'bullish' && ((hh && hl) || bosBull)) ||
     (breakout.direction === 'bearish' && ((lh && ll) || bosBear)));
  const liquidity = { above: lastHi ?? null, below: lastLo ?? null, swept: sweep };
  const retest = detectRetest(closed, a);
  const zones = detectSupplyDemand(closed, a);
  const rejection = detectLevelRejection(confirm, nearestSupport, nearestResistance, a);
  const zoneFavor = (zones.demand && zones.demand.distanceAtr <= 0.5 &&
                     confirm.c > confirm.o) ? 'bullish'
    : (zones.supply && zones.supply.distanceAtr <= 0.5 &&
       confirm.c < confirm.o) ? 'bearish' : null;
  // Pullback a confirmar: reteste, zona dourada Fibonacci com vela de
  // retoma, ou toque na EMA21 nas últimas 3 velas + retoma na direção
  // do impulso. Força+volume fiável: corpo forte com volume >=1,3×.
  const ema21Touch = closed.slice(-3).some((c) => Math.abs(c.l - e21) <= 0.5 * a ||
                                                  Math.abs(c.h - e21) <= 0.5 * a);
  const pullbackConfirmed = retest ? retest.direction
    : (fibGoldenZone && ((impulse === 'bullish' && confirm.c > confirm.o) ||
                         (impulse === 'bearish' && confirm.c < confirm.o))) ? impulse
    : (ema21Touch && ((e9 > e21 && confirm.c > confirm.o && price > e21) ||
                      (e9 < e21 && confirm.c < confirm.o && price < e21)))
      ? (e9 > e21 ? 'bullish' : 'bearish') : null;
  const volumeConfirmation = volumeReliable && volumeRatio !== null &&
    volumeRatio >= 1.3 && Math.abs(confirm.c - confirm.o) >= 0.5 * a
    ? (confirm.c > confirm.o ? 'bullish' : 'bearish') : null;

  // ---- Score ponderado por categorias (checklist 5.0) ----
  let score = 0; const reasons = [];
  const add = (pts, txt) => { score += pts; if (txt) reasons.push(txt); };
  if (liveOpen) reasons.push(`Confirmação na última vela ${tf} fechada`);
  // Tendência
  if (e9 > e21 && e21 > e50) add(16, 'EMA 9 > 21 > 50 (tendência de alta)');
  else if (e9 < e21 && e21 < e50) add(-16, 'EMA 9 < 21 < 50 (tendência de baixa)');
  if (price > e50) add(7, 'Preço acima da EMA 50'); else add(-7, 'Preço abaixo da EMA 50');
  if (st.direction === 'bullish') add(7, 'Supertrend bullish');
  else if (st.direction === 'bearish') add(-7, 'Supertrend bearish');
  if (adxInfo.adx !== null) {
    const diDir = adxInfo.plusDi > adxInfo.minusDi ? 1 : -1;
    if (adxInfo.adx >= 25) add(8 * diDir, `ADX ${adxInfo.adx.toFixed(0)} — tendência forte (${diDir > 0 ? '+DI' : '-DI'} dominante)`);
    else if (adxInfo.adx >= 18) add(4 * diDir, `ADX ${adxInfo.adx.toFixed(0)} — tendência presente`);
    else if (adxInfo.adx < 15) reasons.push(`ADX ${adxInfo.adx.toFixed(0)} — mercado lateral, cautela`);
  }
  // Momentum
  if (m.hist > 0) add(11, 'MACD acima da linha de sinal'); else add(-11, 'MACD abaixo da linha de sinal');
  if (r > 50 && r < 70) add(8, `RSI ${r.toFixed(1)} em força compradora sem sobrecompra extrema`);
  else if (r < 50 && r > 30) add(-8, `RSI ${r.toFixed(1)} em força vendedora sem sobrevenda extrema`);
  else reasons.push(`RSI ${r.toFixed(1)} em zona extrema — cautela`);
  if (stoch.k !== null && stoch.d !== null) {
    if (stoch.k > stoch.d && stoch.k < 85) add(4, `Stochastic ${stoch.k.toFixed(0)} a subir`);
    else if (stoch.k < stoch.d && stoch.k > 15) add(-4, `Stochastic ${stoch.k.toFixed(0)} a descer`);
    else reasons.push(`Stochastic ${stoch.k.toFixed(0)} em extremo — cautela`);
  }
  if (cciVal !== null) {
    if (cciVal > 50) add(4, `CCI ${cciVal.toFixed(0)} momentum comprador`);
    else if (cciVal < -50) add(-4, `CCI ${cciVal.toFixed(0)} momentum vendedor`);
  }
  // Estrutura/níveis
  if (hh && hl) add(12, 'Estrutura bullish: máximos e mínimos ascendentes (HH/HL)');
  if (lh && ll) add(-12, 'Estrutura bearish: máximos e mínimos descendentes (LH/LL)');
  if (bosBull) add(8, 'Break of Structure (BOS) bullish');
  if (bosBear) add(-8, 'Break of Structure (BOS) bearish');
  if (choch === 'bullish') add(8, 'CHoCH bullish — estrutura virou para alta');
  if (choch === 'bearish') add(-8, 'CHoCH bearish — estrutura virou para baixa');
  if (sweep === 'bullish') add(7, 'Liquidity sweep abaixo de mínimo com recuperação');
  if (sweep === 'bearish') add(-7, 'Liquidity sweep acima de máximo com rejeição');
  if (fvg === 'bullish') add(4, 'Fair Value Gap bullish recente');
  if (fvg === 'bearish') add(-4, 'Fair Value Gap bearish recente');
  if (ob === 'bullish') add(4, 'Order Block bullish recente');
  if (ob === 'bearish') add(-4, 'Order Block bearish recente');
  if (don.breakout === 'bullish') add(5, 'Rompimento Donchian 20 para cima');
  if (don.breakout === 'bearish') add(-5, 'Rompimento Donchian 20 para baixo');
  if (fibGoldenZone) add(impulse === 'bullish' ? 5 : -5,
    `Pullback na zona dourada Fibonacci 38.2–61.8% (${(retracement * 100).toFixed(0)}%)`);
  if (divergence === 'bullish') add(6, 'Divergência RSI bullish');
  if (divergence === 'bearish') add(-6, 'Divergência RSI bearish');
  if (patternInfo.direction) {
    const pts = patternInfo.strength === 'strong' ? 7 : 3;
    add(patternInfo.direction === 'bullish' ? pts : -pts,
        `Padrão ${patternInfo.strength === 'strong' ? 'forte' : 'moderado'}: ${pattern}` +
        (patternInfo.context.length ? ` (${patternInfo.context.join('; ')})` : ''));
  }
  if (pattern === 'doji') reasons.push('Vela doji — indecisão');
  else if (patternInfo.pattern && !patternInfo.direction) {
    reasons.push(`Alerta contextual: ${pattern}` +
      (patternInfo.context.length ? ` (${patternInfo.context.join('; ')})` : ''));
  }
  // J-hook já pontua como padrão; não duplicar com os pontos do reteste
  // quando é o mesmo pullback/reteste na mesma direção.
  const jHookSameRetest = retest && pattern?.includes('j-hook') &&
    patternInfo.direction === retest.direction;
  if (retest && !jHookSameRetest) add(retest.direction === 'bullish' ? 6 : -6,
    `Pullback + reteste confirmado do nível ${retest.direction === 'bullish' ? 'rompido para cima' : 'rompido para baixo'} (${retest.level.toFixed(2)})`);
  if (rejection) add(rejection.direction === 'bullish' ? 6 : -6,
    `Rejeição ${rejection.direction === 'bullish' ? 'do suporte' : 'da resistência'} com vela de confirmação`);
  if (zoneFavor) add(zoneFavor === 'bullish' ? 5 : -5,
    zoneFavor === 'bullish' ? 'Preço em zona de demanda com confirmação compradora'
                            : 'Preço em zona de oferta com confirmação vendedora');
  if (pullbackConfirmed && !retest) add(pullbackConfirmed === 'bullish' ? 5 : -5,
    `Pullback a confirmar na direção ${pullbackConfirmed === 'bullish' ? 'de alta' : 'de baixa'}`);
  if (volumeConfirmation) add(volumeConfirmation === 'bullish' ? 3 : -3,
    `Força + volume fiável (${volumeRatio.toFixed(1)}× a mediana) na direção ${volumeConfirmation === 'bullish' ? 'compradora' : 'vendedora'}`);
  if (breakoutValid) add(breakout.direction === 'bullish' ? 3 : -3,
    `Rompimento válido com ${breakout.direction === 'bullish' ? 'topos/fundos ascendentes (HH/HL)' : 'topos/fundos descendentes (LH/LL)'} / BOS alinhado`);
  if (sweep) reasons.push(`Liquidez ${sweep === 'bullish' ? 'abaixo do último fundo capturada e rejeitada' : 'acima do último topo capturada e rejeitada'}`);
  if (breakout.quality === 'strong') {
    add(breakout.direction === 'bullish' ? 6 : -6,
        `Rompimento forte ${breakout.direction === 'bullish' ? 'para cima' : 'para baixo'}: ${breakout.reasons.join('; ')}`);
  } else if (breakout.quality === 'weak') {
    add(breakout.direction === 'bullish' ? -6 : 6,
        `Rompimento fraco ${breakout.direction === 'bullish' ? 'para cima' : 'para baixo'} — não entrar: ${breakout.reasons.join('; ')}`);
  } else if (breakout.quality === 'moderate') {
    reasons.push(`Rompimento moderado ${breakout.direction === 'bullish' ? 'para cima' : 'para baixo'} (corpo ${Math.round(breakout.bodyRatio * 100)}% do range) — sem confirmação forte nem rejeição`);
  }
  // Volatilidade/localização nas bandas
  if (bb.percentB > 0.55 && bb.percentB <= 1) add(3, 'Preço na metade superior das Bollinger');
  else if (bb.percentB < 0.45 && bb.percentB >= 0) add(-3, 'Preço na metade inferior das Bollinger');
  if (squeeze) reasons.push('Squeeze Bollinger/Keltner — volatilidade comprimida, rompimento a vigiar');
  if (volatilityPercentile !== null && volatilityPercentile >= 90) {
    reasons.push(`Volatilidade alta (ATR no percentil ${volatilityPercentile}) — risco maior`);
  }
  // Volume (só fiável)
  if (volumeReliable) {
    let volScore = 0;
    if (obvInfo.slope > 0.15) volScore += 4;
    else if (obvInfo.slope < -0.15) volScore -= 4;
    if (mfiVal !== null && mfiVal > 55 && mfiVal < 85) volScore += 3;
    else if (mfiVal !== null && mfiVal < 45 && mfiVal > 15) volScore -= 3;
    if (vwap !== null) volScore += price > vwap ? 3 : -3;
    if (volumeRatio !== null && volumeRatio >= 1.3) {
      volScore += confirm.c >= confirm.o ? 3 : -3;
      reasons.push(`Volume ${volumeRatio.toFixed(1)}× a mediana — confirmação`);
    } else if (volumeRatio !== null && volumeRatio < 0.5) {
      reasons.push(`Volume baixo (${volumeRatio.toFixed(1)}× a mediana) — cautela`);
    }
    volScore = Math.max(-10, Math.min(10, volScore));
    if (volScore) add(volScore, `Volume/OBV/MFI/VWAP ${volScore > 0 ? 'comprador' : 'vendedor'}`);
  }

  const dir = score >= 0 ? 'BUY' : 'SELL', s = dir === 'BUY' ? 1 : -1;
  // Localização face ao nível: comprar colado à resistência (ou vender
  // colado ao suporte) tem mau espaço até ao TP1 — penaliza e o filtro
  // VIP retém os casos colados (<0.35× ATR).
  const roomAtr = dir === 'BUY' ? roomResistanceAtr : roomSupportAtr;
  if (roomAtr !== null) {
    if (roomAtr < 0.35) {
      score -= s * 12;
      reasons.push(dir === 'BUY'
        ? `Resistência colada (${roomAtr.toFixed(2)}× ATR) — pouco espaço para TP1`
        : `Suporte colado (${roomAtr.toFixed(2)}× ATR) — pouco espaço para TP1`);
    } else if (roomAtr < 0.8) {
      score -= s * 6;
      reasons.push(`Nível próximo (${roomAtr.toFixed(2)}× ATR) — espaço limitado`);
    } else {
      score += s * 4;
      reasons.push(`Espaço livre até ao nível (${roomAtr.toFixed(1)}× ATR)`);
    }
  }
  const extensionAtr = a > 0 ? (price - e21) / a : 0;
  const dirExtension = s * extensionAtr;
  const bodyAtr = a > 0 ? (confirm.c - confirm.o) / a : 0;
  const dirBody = s * bodyAtr;
  let penalty = 0;
  if (dir === 'BUY' && r > RSI_BUY_MAX) { penalty += 15; reasons.push(`RSI ${r.toFixed(1)} acima de 70 — não perseguir compra tardia`); }
  if (dir === 'SELL' && r < RSI_SELL_MIN) { penalty += 15; reasons.push(`RSI ${r.toFixed(1)} abaixo de 30 — não perseguir venda tardia`); }
  if (dirExtension > MAX_EMA21_EXTENSION_ATR) { penalty += 15; reasons.push(`Preço esticado ${dirExtension.toFixed(1)}× ATR da EMA 21 — esperar pullback`); }
  else if (dirExtension > 2) { penalty += 8; reasons.push(`Preço afastado ${dirExtension.toFixed(1)}× ATR da EMA 21 — entrada menos favorável`); }
  if (dirBody <= -0.8) { penalty += 10; reasons.push('Vela de confirmação forte contra a direção'); }
  else if (dirBody >= 1.8 && ((dir === 'BUY' && r >= 65) || (dir === 'SELL' && r <= 35))) {
    penalty += 10; reasons.push('Impulso já gasto na vela de confirmação — risco de entrada tardia');
  }
  if (regime === 'lateral' && !don.breakout && !bosBull && !bosBear) {
    penalty += 10; reasons.push('Regime lateral sem rompimento — tendência fraca');
  }
  if (bb.percentB > 1.1 && dir === 'BUY') { penalty += 8; reasons.push('Preço fora da banda superior de Bollinger — esticado'); }
  if (bb.percentB < -0.1 && dir === 'SELL') { penalty += 8; reasons.push('Preço fora da banda inferior de Bollinger — esticado'); }
  score -= s * penalty;
  score = Math.max(-100, Math.min(100, Math.round(score)));

  // Checklist por categoria para mensagem/filtro (sem lista gigante).
  const vote = (vals) => {
    const net = vals.reduce((x, y) => x + y, 0);
    return net > 0 ? 'bullish' : net < 0 ? 'bearish' : 'neutral';
  };
  const checklist = {
    trend: vote([(e9 > e21 && e21 > e50) ? 1 : (e9 < e21 && e21 < e50) ? -1 : 0,
                 st.direction === 'bullish' ? 1 : st.direction === 'bearish' ? -1 : 0,
                 adxInfo.plusDi > adxInfo.minusDi ? 1 : -1]),
    momentum: vote([m.hist > 0 ? 1 : -1, r > 50 ? 1 : -1,
                    stoch.k !== null ? (stoch.k > 50 ? 1 : -1) : 0,
                    cciVal !== null ? (cciVal > 0 ? 1 : -1) : 0]),
    volatility: squeeze ? 'neutral' : vote([bb.percentB > 0.5 ? 1 : -1]),
    volume: !volumeReliable ? 'neutral'
      : vote([obvInfo.slope > 0.15 ? 1 : obvInfo.slope < -0.15 ? -1 : 0,
              mfiVal !== null ? (mfiVal > 50 ? 1 : -1) : 0,
              vwap !== null ? (price > vwap ? 1 : -1) : 0]),
    levels: vote([pivots ? (price > pivots.pivot ? 1 : -1) : 0,
                  don.breakout === 'bullish' ? 1 : don.breakout === 'bearish' ? -1 : 0,
                  breakout.quality === 'strong' ? (breakout.direction === 'bullish' ? 1 : -1)
                    : breakout.quality === 'weak' ? (breakout.direction === 'bullish' ? -1 : 1) : 0,
                  roomAtr !== null && roomAtr >= 0.8 ? s : roomAtr !== null && roomAtr < 0.35 ? -s : 0]),
    structure: vote([(hh && hl) ? 1 : (lh && ll) ? -1 : 0,
                     bosBull ? 1 : bosBear ? -1 : 0,
                     choch === 'bullish' ? 1 : choch === 'bearish' ? -1 : 0,
                     sweep === 'bullish' ? 1 : sweep === 'bearish' ? -1 : 0,
                     breakout.quality === 'strong' ? (breakout.direction === 'bullish' ? 1 : -1) : 0,
                     retest ? (retest.direction === 'bullish' ? 1 : -1) : 0,
                     rejection ? (rejection.direction === 'bullish' ? 1 : -1) : 0,
                     zoneFavor ? (zoneFavor === 'bullish' ? 1 : -1) : 0]),
  };
  const dirWord = dir === 'BUY' ? 'bullish' : 'bearish';
  const againstWord = dir === 'BUY' ? 'bearish' : 'bullish';
  const checklistSummary = {
    favorable: Object.values(checklist).filter((x) => x === dirWord).length,
    against: Object.values(checklist).filter((x) => x === againstWord).length,
    neutral: Object.values(checklist).filter((x) => x === 'neutral').length,
  };
  const label = { bullish: 'alta', bearish: 'baixa', neutral: 'neutro' };
  const breakoutLabel = breakout.quality === 'strong' ? 'forte'
    : breakout.quality === 'weak' ? 'fraco — não entrar'
    : breakout.quality === 'moderate' ? 'moderado' : 'sem rompimento';
  const entryTrigger = (breakout.quality === 'strong' &&
      ((dir === 'BUY' && breakout.direction === 'bullish') ||
       (dir === 'SELL' && breakout.direction === 'bearish')))
    ? 'confirmação de rompimento'
    : (retest && ((dir === 'BUY' && retest.direction === 'bullish') ||
                  (dir === 'SELL' && retest.direction === 'bearish')))
      ? 'pullback + reteste do nível rompido'
      : (pullbackConfirmed && ((dir === 'BUY' && pullbackConfirmed === 'bullish') ||
                               (dir === 'SELL' && pullbackConfirmed === 'bearish')))
        ? 'pullback a confirmar' : null;
  reasons.unshift(`Checklist 5.0: tendência ${label[checklist.trend]} · momentum ${label[checklist.momentum]} · ` +
    `estrutura ${label[checklist.structure]} · volume ${label[checklist.volume]} · regime ${regime} · ` +
    `rompimento ${breakoutLabel}${breakoutValid ? ' válido (HH/HL ou LH/LL)' : ''} · ` +
    `padrão ${pattern ? `${pattern} (${patternInfo.strength === 'strong' ? 'forte' : 'moderado'})` : 'sem padrão'}` +
    `${retest ? ` · reteste ${retest.direction === 'bullish' ? 'de alta' : 'de baixa'} confirmado` : ''}` +
    `${zoneFavor ? ` · zona de ${zoneFavor === 'bullish' ? 'demanda' : 'oferta'}` : ''}` +
    `${entryTrigger ? ` · gatilho: ${entryTrigger}` : ''}`);

  // SL além da estrutura quando isso não alarga absurdamente face a
  // 1,6× ATR: nível de invalidação (suporte/resistência, borda da zona
  // demanda/oferta, nível do reteste/rompimento) + buffer 0,1× ATR.
  // Só alarga se a distância estrutural ficar entre 1,6× e 2,4× ATR
  // (<=1,5× o risco ATR); mais longe mantém 1,6× ATR e avisa-se na
  // base do SL. TP1/TP2/TP3 sempre 1:1/1:2/1:3 do risco real.
  const atrSlDist = Math.min(Math.max(a * SL_ATR_MULTIPLIER, price * SL_MIN_PCT),
                             price * SL_MAX_PCT);
  // Nível de invalidação da tese, por prioridade: reteste > rompimento
  // > borda afastada da zona > suporte/resistência mais próximo.
  const invalidationPriority = dir === 'BUY'
    ? [retest?.direction === 'bullish' ? retest.level : null,
       breakout.direction === 'bullish' ? breakout.level : null,
       zones.demand?.low, nearestSupport]
    : [retest?.direction === 'bearish' ? retest.level : null,
       breakout.direction === 'bearish' ? breakout.level : null,
       zones.supply?.high, nearestResistance];
  const structuralLevel = invalidationPriority.find((x) =>
    Number.isFinite(x) && (dir === 'BUY' ? x < price : x > price)) ?? null;
  const structuralDist = structuralLevel !== null
    ? Math.abs(price - structuralLevel) + 0.1 * a : null;
  const useStructural = structuralDist !== null &&
    structuralDist > atrSlDist && structuralDist <= 2.4 * a &&
    structuralDist <= price * SL_MAX_PCT;
  const slDist = useStructural ? structuralDist : atrSlDist;
  const stopLossBasis = useStructural ? 'estrutura'
    : (structuralDist !== null && structuralDist <= atrSlDist
        ? 'ATR (já além da estrutura)' : 'ATR');
  const entry = price, sl = entry - s * slDist;
  const tp1 = entry + s * slDist, tp2 = entry + s * slDist * 2, tp3 = entry + s * slDist * 3;
  const confidence = Math.min(95, Math.round(50 + Math.abs(score) / 2));
  const fmt = (v) => v === null || v === undefined || !Number.isFinite(Number(v))
    ? null : +Number(v).toFixed(asset === 'BTCUSD' ? 1 : 2);
  const sessionHour = new Date(Number.isFinite(now) ? now : last.t).getUTCHours();
  const session = sessionHour < 7 ? 'Ásia' : sessionHour < 12 ? 'Londres'
    : sessionHour < 16 ? 'Londres/Nova Iorque' : sessionHour < 21 ? 'Nova Iorque' : 'fecho';
  return {
    id: `${asset}-${tf}-${last.t}-${dir}`, asset, timeframe: tf, direction: dir,
    version: BOT_VERSION,
    entry: fmt(entry), stopLoss: fmt(sl),
    takeProfit1: fmt(tp1), takeProfit2: fmt(tp2), takeProfit3: fmt(tp3),
    riskReward: '1:1 / 1:2 / 1:3', confidenceScore: confidence, score,
    reasons, status: 'ACTIVE', checklist, checklistSummary, breakout,
    createdAt: new Date(Number.isFinite(now) ? now : last.t).toISOString(),
    dataQuality: quality,
    indicators: {
      ema9: fmt(e9), ema21: fmt(e21), ema50: fmt(e50), rsi: +r.toFixed(1), atr: fmt(a),
      macd: +m.macd.toFixed(4), macdSignal: +m.signal.toFixed(4), macdHist: +m.hist.toFixed(4),
      adx: adxInfo.adx === null ? null : +adxInfo.adx.toFixed(1),
      plusDi: adxInfo.plusDi === null ? null : +adxInfo.plusDi.toFixed(1),
      minusDi: adxInfo.minusDi === null ? null : +adxInfo.minusDi.toFixed(1),
      supertrend: st.direction, supertrendValue: fmt(st.value),
      stochasticK: stoch.k === null ? null : +stoch.k.toFixed(1),
      stochasticD: stoch.d === null ? null : +stoch.d.toFixed(1),
      cci: cciVal === null ? null : +cciVal.toFixed(0),
      bollingerUpper: fmt(bb.upper), bollingerLower: fmt(bb.lower),
      bollingerPercentB: +bb.percentB.toFixed(2),
      bollingerBandwidth: +bb.bandwidth.toFixed(4), squeeze,
      keltnerUpper: fmt(kc.upper), keltnerLower: fmt(kc.lower),
      donchianUpper: fmt(don.upper), donchianLower: fmt(don.lower),
      donchianBreakout: don.breakout,
      pivot: fmt(pivots?.pivot), pivotR1: fmt(pivots?.r1), pivotS1: fmt(pivots?.s1),
      support: fmt(nearestSupport ?? lo), resistance: fmt(nearestResistance ?? hi),
      nearestSupport: fmt(nearestSupport), nearestResistance: fmt(nearestResistance),
      roomToSupportAtr: roomSupportAtr === null ? null : +roomSupportAtr.toFixed(2),
      roomToResistanceAtr: roomResistanceAtr === null ? null : +roomResistanceAtr.toFixed(2),
      fibonacci: fib, fibGoldenZone, fibRetracement: retracement === null ? null : +retracement.toFixed(3),
      structure: hh && hl ? 'Bullish HH/HL' : lh && ll ? 'Bearish LH/LL'
        : 'Mista / transição (possível CHOCH a vigiar)',
      bos: bosBull ? 'bullish' : bosBear ? 'bearish' : null, choch,
      sweep, fvg, orderBlock: ob, divergence, pattern,
      patternDirection: patternInfo.direction,
      patternStrength: patternInfo.strength, patternContext: patternInfo.context,
      breakoutValid, entryTrigger,
      retestDirection: retest?.direction ?? null, retestLevel: fmt(retest?.level),
      rejectionDirection: rejection?.direction ?? null,
      rejectionLevel: fmt(rejection?.level),
      demandZone: zones.demand ? { low: fmt(zones.demand.low), high: fmt(zones.demand.high),
                                   distanceAtr: zones.demand.distanceAtr } : null,
      supplyZone: zones.supply ? { low: fmt(zones.supply.low), high: fmt(zones.supply.high),
                                   distanceAtr: zones.supply.distanceAtr } : null,
      zoneFavor, pullbackConfirmed, volumeConfirmation,
      liquidityAbove: fmt(liquidity.above), liquidityBelow: fmt(liquidity.below),
      liquiditySwept: liquidity.swept,
      stopLossBasis, structuralLevel: fmt(structuralLevel),
      riskAtr: a > 0 ? +(slDist / a).toFixed(2) : null,
      breakoutQuality: breakout.quality, breakoutDirection: breakout.direction,
      breakoutLevel: fmt(breakout.level), breakoutBodyRatio: breakout.bodyRatio,
      breakoutDisplacementAtr: breakout.displacementAtr,
      breakoutRejectionWickRatio: breakout.rejectionWickRatio,
      breakoutReasons: breakout.reasons,
      regime, volatilityPercentile, atrPct: +(atrPct * 100).toFixed(3),
      volumeReliable, volumeRatio: volumeRatio === null ? null : +volumeRatio.toFixed(2),
      obvSlope: obvInfo.slope === null ? null : +obvInfo.slope.toFixed(2),
      mfi: mfiVal === null ? null : +mfiVal.toFixed(1), vwap: fmt(vwap),
      session, ema21DistanceAtr: +extensionAtr.toFixed(2),
      candleBodyAtr: +bodyAtr.toFixed(2),
      confirmation: liveOpen ? 'vela fechada' : 'última vela',
      closedCandleAt: new Date(confirm.t).toISOString(),
    },
  };
}
