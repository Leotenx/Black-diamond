import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze, validateCandles, ema, rsiSeries, atr, macd, adx, supertrend,
  stochastic, cci, bollinger, keltner, donchian, classicPivots,
  obv, mfi, sessionVwap, BOT_VERSION,
} from './indicators.js';

const candle = (t, c, v = 100, spread = 1) =>
  ({ t, o: c, h: c + spread, l: c - spread, c, v });
const series = (closes, start = Date.UTC(2026, 11, 15), step = 1800000) =>
  closes.map((c, i) => candle(start + i * step, c, 100 + i));

test('versão 5.0 identificada', () => assert.equal(BOT_VERSION, '5.0'));

test('EMA/RSI/ATR/MACD com casos conhecidos', () => {
  assert.ok(Math.abs(ema([1, 2, 3, 4, 5], 3).at(-1) - 4) < 0.1);
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(rsiSeries(up, 14).at(-1), 100);
  const down = Array.from({ length: 30 }, (_, i) => 130 - i);
  assert.equal(rsiSeries(down, 14).at(-1), 0);
  const flat = series(Array(30).fill(100));
  assert.ok(Math.abs(atr(flat, 14) - 2) < 0.01);
  const m = macd(up);
  assert.ok(m.macd > 0 && Number.isFinite(m.hist));
});

test('ADX/Supertrend/Stochastic/CCI em tendência de alta', () => {
  const closes = Array.from({ length: 120 }, (_, i) => 100 + i * 0.5 + Math.sin(i / 4));
  const cs = series(closes);
  const a = adx(cs, 14);
  assert.ok(a.adx > 25 && a.plusDi > a.minusDi, JSON.stringify(a));
  assert.equal(supertrend(cs).direction, 'bullish');
  const st = stochastic(cs);
  assert.ok(st.k >= 0 && st.k <= 100);
  assert.ok(Number.isFinite(cci(cs)));
});

test('Bollinger/Keltner/Donchian/pivots/Fibonacci coerentes', () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 3) * 3);
  const cs = series(closes);
  const bb = bollinger(closes), kc = keltner(cs), dc = donchian(cs);
  assert.ok(bb.upper > bb.middle && bb.middle > bb.lower);
  assert.ok(kc.upper > kc.middle && kc.middle > kc.lower);
  assert.ok(dc.upper >= Math.max(...closes.slice(-20)));
  assert.ok(dc.lower <= Math.min(...closes.slice(-20)));
  // Pivots do dia UTC anterior: H=110, L=90, fecho=100 -> pivot 100.
  const day1 = Date.UTC(2026, 11, 15), day2 = Date.UTC(2026, 11, 16);
  const pivCs = [
    { t: day1, o: 100, h: 110, l: 90, c: 95, v: 1 },
    { t: day1 + 3600e3, o: 95, h: 105, l: 92, c: 100, v: 1 },
    { t: day2, o: 100, h: 102, l: 98, c: 101, v: 1 },
  ];
  const piv = classicPivots(pivCs);
  assert.equal(piv.pivot, 100);
  assert.equal(piv.r1, 110);
  assert.equal(piv.s1, 90);
});

test('volume: OBV/MFI/VWAP só com volume real', () => {
  const cs = series(Array.from({ length: 60 }, (_, i) => 100 + i * 0.3));
  assert.ok(obv(cs).value > 0 && obv(cs).slope > 0);
  assert.ok(mfi(cs) > 50);
  assert.ok(sessionVwap(cs) > 100);
  const noVol = cs.map((c) => ({ ...c, v: 0 }));
  assert.equal(sessionVwap(noVol), null);
  assert.equal(mfi(noVol), null);
});

test('analyze 5.0 devolve checklist, níveis e regime sem inventar', () => {
  const closes = Array.from({ length: 180 },
    (_, i) => 100 + i * 0.25 + Math.sin(i / 5) * 1.5);
  const s = analyze('BTCUSD', '30m', series(closes));
  assert.equal(s.version, '5.0');
  assert.ok(['BUY', 'SELL'].includes(s.direction));
  assert.ok(s.checklist.trend && s.checklist.momentum && s.checklist.structure);
  assert.ok(s.checklistSummary.favorable + s.checklistSummary.against +
            s.checklistSummary.neutral === 6);
  assert.ok(s.indicators.nearestResistance >= s.entry);
  assert.ok(s.indicators.nearestSupport <= s.entry);
  assert.ok(s.indicators.regime);
  assert.equal(s.indicators.fibonacci.length, 5);
  assert.ok(s.dataQuality.ok);
  // SL 1,6×ATR e TP 1:1/1:2/1:3 mantidos.
  const risk = Math.abs(s.entry - s.stopLoss);
  assert.ok(Math.abs(Math.abs(s.takeProfit1 - s.entry) - risk) < 0.15);
  assert.ok(Math.abs(Math.abs(s.takeProfit3 - s.entry) - 3 * risk) < 0.2);
});

test('qualidade de dados: stale/inválido lança, nunca inventa sinal', () => {
  const cs = series(Array.from({ length: 100 }, (_, i) => 100 + i * 0.1));
  const now = cs.at(-1).t + 10 * 3600e3;
  assert.equal(validateCandles(cs, '30m', now).ok, false);
  assert.match(validateCandles(cs, '30m', now).issues.join(' '), /desatualizados/);
  assert.throws(() => analyze('BTCUSD', '30m', cs, { now }), /desatualizados/);
  const bad = [...cs];
  bad[50] = { ...bad[50], h: bad[50].l - 1 };
  assert.equal(validateCandles(bad, '30m').ok, false);
  assert.equal(validateCandles(cs.slice(0, 20), '30m').ok, false);
});
