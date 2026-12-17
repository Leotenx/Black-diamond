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
//     FVG, order block, divergência RSI e padrões de vela de confirmação
// Fora por redundância: Ichimoku (lagging e sobrepõe EMA/estrutura),
// RSI estocástico (sobrepõe RSI+Stochastic) e dezenas de osciladores
// iguais — mais indicadores iguais não é mais profissional, é overfitting.
//
// Gestão de risco dos níveis: SL 1.6× ATR (aprovado 16/12/2026), chão
// 0.13% e teto 2% do preço; TP1/TP2/TP3 a 1:1/1:2/1:3 dessa distância.
// Aviso honesto: SL mais longe = perda maior quando bate.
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
  // dão volume; PAXG pode ser fino — nesse caso fica neutro, não inventa).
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
  // Padrão da vela de confirmação.
  const prevCandle = closed.at(-2);
  const body = Math.abs(confirm.c - confirm.o), candleRange = Math.max(confirm.h - confirm.l, 1e-9);
  const upperWick = confirm.h - Math.max(confirm.o, confirm.c);
  const lowerWick = Math.min(confirm.o, confirm.c) - confirm.l;
  let pattern = null;
  if (prevCandle && confirm.c > confirm.o && prevCandle.c < prevCandle.o &&
      confirm.c >= prevCandle.o && confirm.o <= prevCandle.c) pattern = 'bullish engulfing';
  else if (prevCandle && confirm.c < confirm.o && prevCandle.c > prevCandle.o &&
           confirm.c <= prevCandle.o && confirm.o >= prevCandle.c) pattern = 'bearish engulfing';
  else if (lowerWick > body * 2 && lowerWick / candleRange > 0.55) pattern = 'bullish pin bar';
  else if (upperWick > body * 2 && upperWick / candleRange > 0.55) pattern = 'bearish pin bar';
  else if (body / candleRange < 0.1) pattern = 'doji';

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
  if (pattern?.startsWith('bullish')) add(5, `Vela de confirmação: ${pattern}`);
  if (pattern?.startsWith('bearish')) add(-5, `Vela de confirmação: ${pattern}`);
  if (pattern === 'doji') reasons.push('Vela doji — indecisão');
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
                  roomAtr !== null && roomAtr >= 0.8 ? s : roomAtr !== null && roomAtr < 0.35 ? -s : 0]),
    structure: vote([(hh && hl) ? 1 : (lh && ll) ? -1 : 0,
                     bosBull ? 1 : bosBear ? -1 : 0,
                     choch === 'bullish' ? 1 : choch === 'bearish' ? -1 : 0,
                     sweep === 'bullish' ? 1 : sweep === 'bearish' ? -1 : 0]),
  };
  const dirWord = dir === 'BUY' ? 'bullish' : 'bearish';
  const againstWord = dir === 'BUY' ? 'bearish' : 'bullish';
  const checklistSummary = {
    favorable: Object.values(checklist).filter((x) => x === dirWord).length,
    against: Object.values(checklist).filter((x) => x === againstWord).length,
    neutral: Object.values(checklist).filter((x) => x === 'neutral').length,
  };
  const label = { bullish: 'alta', bearish: 'baixa', neutral: 'neutro' };
  reasons.unshift(`Checklist 5.0: tendência ${label[checklist.trend]} · momentum ${label[checklist.momentum]} · ` +
    `estrutura ${label[checklist.structure]} · volume ${label[checklist.volume]} · regime ${regime}`);

  const slDist = Math.min(Math.max(a * SL_ATR_MULTIPLIER, price * SL_MIN_PCT), price * SL_MAX_PCT);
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
    reasons, status: 'ACTIVE', checklist, checklistSummary,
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
