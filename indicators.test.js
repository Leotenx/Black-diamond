import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze, validateCandles, ema, rsiSeries, atr, macd, adx, supertrend,
  stochastic, cci, bollinger, keltner, donchian, classicPivots,
  obv, mfi, sessionVwap, BOT_VERSION, classifyBreakoutCandle, detectChartPattern, sessionContext, detectSmartMoney, detectZoneTrendlinePattern,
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

test('rompimento forte: corpo >=55%, fecho além do nível, pavio pequeno', () => {
  const up = classifyBreakoutCandle({
    candle: { o: 99, h: 103.2, l: 98.8, c: 103 }, previousClose: 99,
    atr: 4, resistance: 101, pattern: 'bullish engulfing' });
  assert.equal(up.quality, 'strong');
  assert.equal(up.direction, 'bullish');
  assert.ok(up.bodyRatio >= 0.55 && up.displacementAtr >= 0.10);
  const down = classifyBreakoutCandle({
    candle: { o: 101, h: 101.2, l: 96.8, c: 97 }, previousClose: 101,
    atr: 4, support: 99, pattern: 'bearish engulfing' });
  assert.equal(down.quality, 'strong');
  assert.equal(down.direction, 'bearish');
});

test('rompimento fraco: corpo pequeno, fecho colado/dentro, rejeição, doji, padrão contra', () => {
  const smallBody = classifyBreakoutCandle({
    candle: { o: 100.8, h: 102.5, l: 99, c: 101.1 }, previousClose: 100,
    atr: 4, resistance: 101 });
  assert.equal(smallBody.quality, 'weak'); // corpo ~9% + pavio de rejeição
  const failed = classifyBreakoutCandle({
    candle: { o: 99, h: 103, l: 98.8, c: 100.5 }, previousClose: 99,
    atr: 4, resistance: 101 });
  assert.equal(failed.quality, 'weak'); // fecho de volta dentro do nível
  assert.match(failed.reasons.join(';'), /dentro do nível/);
  const glued = classifyBreakoutCandle({
    candle: { o: 98, h: 101.3, l: 97.8, c: 101.1 }, previousClose: 98,
    atr: 4, resistance: 101 });
  assert.equal(glued.quality, 'weak'); // só 0,025× ATR além do nível
  const doji = classifyBreakoutCandle({
    candle: { o: 101.5, h: 103, l: 99.5, c: 101.6 }, previousClose: 100,
    atr: 4, resistance: 101, pattern: 'doji' });
  assert.equal(doji.quality, 'weak');
  const against = classifyBreakoutCandle({
    candle: { o: 99, h: 103.2, l: 98.8, c: 103 }, previousClose: 99,
    atr: 4, resistance: 101, pattern: 'bearish pin bar' });
  assert.equal(against.quality, 'weak'); // padrão contra estraga o forte
});

test('rompimento moderado e sem tentativa são neutros (não fecham o filtro)', () => {
  const moderate = classifyBreakoutCandle({
    candle: { o: 99.5, h: 102.8, l: 99, c: 101.6 }, previousClose: 99.5,
    atr: 4, resistance: 101 });
  assert.equal(moderate.quality, 'moderate'); // corpo ~55% mas pavio 32% não confirma forte nem rejeita
  const none = classifyBreakoutCandle({
    candle: { o: 99, h: 100, l: 98, c: 99.5 }, previousClose: 99,
    atr: 4, resistance: 101, support: 97 });
  assert.equal(none.quality, 'none');
  assert.equal(none.direction, null);
});

test('analyze expõe rompimento/padrão no sinal e no checklist', () => {
  const closes = Array.from({ length: 180 },
    (_, i) => 100 + i * 0.25 + Math.sin(i / 5) * 1.5);
  const s = analyze('BTCUSD', '30m', series(closes));
  assert.ok(['strong', 'weak', 'moderate', 'none'].includes(s.breakout.quality));
  assert.equal(s.indicators.breakoutQuality, s.breakout.quality);
  assert.match(s.reasons[0], /rompimento (forte|fraco|moderado|sem rompimento)/);
  assert.match(s.reasons[0], /padrão/);
});

import { detectCandlePattern, detectRetest, detectSupplyDemand,
         detectLevelRejection } from './indicators.js';
const C = (o, h, l, c) => ({ t: 0, o, h, l, c, v: 100 });
const downBase = [110, 108, 106, 104, 102, 100].map((c) => C(c + 1, c + 1.5, c - 0.5, c));
const upBase = [90, 92, 94, 96, 98, 100].map((c) => C(c - 1, c + 0.5, c - 1.5, c));
const ctxBull = { atr: 2, support: 94, resistance: 120 };
const ctxBear = { atr: 2, support: 80, resistance: 106 };

test('padrões multi-vela com contexto: estrela, soldados/corvos, três métodos, bebé abandonado', () => {
  const morning = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 94.5), C(94, 95, 93.5, 94.2), C(94.5, 99, 94, 98.5)], ctxBull);
  assert.equal(morning.pattern, 'bullish morning star');
  assert.equal(morning.strength, 'strong');
  const evening = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105.5), C(106, 107, 105, 106.2), C(105.5, 106, 101, 101.5)], ctxBear);
  assert.equal(evening.pattern, 'bearish evening star');
  assert.equal(evening.strength, 'strong');
  const soldiers = detectCandlePattern([...upBase,
    C(100, 103.2, 99.8, 103), C(101, 104.2, 100.8, 104), C(102, 105.2, 101.8, 105)],
    { atr: 2, support: 90, resistance: 120 });
  assert.equal(soldiers.pattern, 'bullish three white soldiers');
  const crows = detectCandlePattern([...downBase,
    C(100, 100.2, 96.8, 97), C(99, 99.2, 95.8, 96), C(98, 98.2, 94.8, 95)],
    { atr: 2, support: 80, resistance: 110 });
  assert.equal(crows.pattern, 'bearish three black crows');
  const rising = detectCandlePattern([...upBase,
    C(100, 106, 99.8, 105.5), C(104, 104.5, 102.5, 103), C(103.5, 104, 102, 102.5),
    C(103, 103.5, 101.5, 102), C(102.5, 107, 102, 106.5)],
    { atr: 2, support: 90, resistance: 120 });
  assert.equal(rising.pattern, 'bullish rising three methods');
  const falling = detectCandlePattern([...downBase,
    C(100, 100.2, 94, 94.5), C(96, 97.5, 95.5, 97), C(96.5, 98, 96, 97.5),
    C(97, 98.5, 96.5, 98), C(97.5, 98, 93, 93.5)],
    { atr: 2, support: 80, resistance: 110 });
  assert.equal(falling.pattern, 'bearish falling three methods');
  const baby = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 94.5), C(92, 92.6, 91.4, 92.1), C(94, 99, 93.8, 98.5)], ctxBull);
  assert.equal(baby.pattern, 'bullish abandoned baby');
  // Sem gap real não se inventa bebé abandonado.
  const noGap = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 94.5), C(94.6, 95.2, 94, 94.55), C(94.5, 99, 94, 98.5)], ctxBull);
  assert.notEqual(noGap.pattern, 'bullish abandoned baby');
});

test('top gatilhos com contexto/confirmação: engolfo, martelo, invertido, cadente, enforcado, dark cloud/piercing, marubozu', () => {
  const engulf = detectCandlePattern([...downBase,
    C(100, 100.5, 97, 97.5), C(97, 102, 96.8, 101.5)], ctxBull);
  assert.equal(engulf.pattern, 'bullish engulfing');
  assert.equal(engulf.strength, 'strong');
  // Martelo na última vela: não confirmado, nunca forte isolado.
  const hammerAlone = detectCandlePattern([...downBase, C(100, 100.4, 94, 100.2)], ctxBull);
  assert.equal(hammerAlone.pattern, 'bullish hammer');
  assert.equal(hammerAlone.strength, 'moderate');
  // Martelo confirmado pela vela seguinte compradora: forte.
  const hammerConfirmed = detectCandlePattern(
    [...downBase.slice(0, 5), C(101, 101.3, 100.7, 100.9),
     C(100, 100.9, 94, 100.8), C(100.9, 103, 100.7, 102.8)], ctxBull);
  assert.equal(hammerConfirmed.pattern, 'bullish hammer');
  assert.equal(hammerConfirmed.strength, 'strong');
  const inverted = detectCandlePattern([...downBase, C(100, 106, 99.8, 100.8)], ctxBull);
  assert.equal(inverted.pattern, 'bullish inverted hammer');
  assert.equal(inverted.strength, 'strong');
  const shooting = detectCandlePattern([...upBase, C(105, 111, 104.8, 104.2)], ctxBear);
  assert.equal(shooting.pattern, 'bearish shooting star');
  assert.equal(shooting.strength, 'strong');
  const hangingAlone = detectCandlePattern([...upBase, C(105, 105.4, 99, 104.8)], ctxBear);
  assert.equal(hangingAlone.pattern, 'bearish hanging man');
  assert.equal(hangingAlone.strength, 'moderate');
  const darkCloud = detectCandlePattern([...upBase,
    C(100, 105.5, 99.8, 105), C(106, 106.5, 101.5, 102)], ctxBear);
  assert.equal(darkCloud.pattern, 'bearish dark cloud cover');
  const piercing = detectCandlePattern([...downBase,
    C(100, 100.2, 94.5, 95), C(94, 98.5, 93.5, 98)], ctxBull);
  assert.equal(piercing.pattern, 'bullish piercing line');
  // Marubozu só em rompimento estrutural.
  const marubozu = detectCandlePattern([...upBase, C(100, 105.1, 99.9, 105)],
    { atr: 2, support: 90, resistance: 120, structuralBreakout: 'bullish' });
  assert.equal(marubozu.pattern, 'bullish marubozu');
  assert.equal(marubozu.strength, 'strong');
  const noBreak = detectCandlePattern([...upBase, C(100, 105.1, 99.9, 105)],
    { atr: 2, support: 90, resistance: 120 });
  assert.notEqual(noBreak.pattern, 'bullish marubozu');
  const marubozuBear = detectCandlePattern([...downBase, C(100, 100.1, 94.9, 95)],
    { atr: 2, support: 80, resistance: 110, structuralBreakout: 'bearish' });
  assert.equal(marubozuBear.pattern, 'bearish marubozu');
});

test('harami, pinça/tweezer, spinning top e subtipos de doji com contexto', () => {
  const haramiBull = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 95), C(96, 97.2, 95.8, 97)], ctxBull);
  assert.equal(haramiBull.pattern, 'bullish harami');
  assert.equal(haramiBull.strength, 'moderate'); // sem confirmação não veta
  const haramiBear = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105), C(104, 104.2, 102.8, 103)], ctxBear);
  assert.equal(haramiBear.pattern, 'bearish harami');
  assert.equal(haramiBear.strength, 'moderate');
  const tweezerTop = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105), C(105, 106.05, 102.5, 103)], ctxBear);
  assert.equal(tweezerTop.pattern, 'bearish tweezer top');
  const tweezerBottom = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 95), C(95, 97.5, 93.95, 97)], ctxBull);
  assert.equal(tweezerBottom.pattern, 'bullish tweezer bottom');
  const spinning = detectCandlePattern([...upBase, C(100, 102, 98, 100.4)],
    { atr: 2, support: 80, resistance: 120 });
  assert.equal(spinning.pattern, 'spinning top');
  assert.equal(spinning.direction, null);
  assert.equal(spinning.strength, 'moderate');
  const dragonfly = detectCandlePattern([...downBase, C(100, 100.2, 94, 100.1)], ctxBull);
  assert.equal(dragonfly.pattern, 'dragonfly doji');
  assert.equal(dragonfly.direction, 'bullish');
  assert.equal(dragonfly.strength, 'moderate');
  const gravestone = detectCandlePattern([...upBase,
    C(100, 105.5, 99.5, 105), C(105, 111, 104.8, 104.9)], ctxBear);
  assert.equal(gravestone.pattern, 'gravestone doji');
  assert.equal(gravestone.direction, 'bearish');
  assert.equal(gravestone.strength, 'moderate');
  const longLegged = detectCandlePattern([...upBase, C(100, 103, 97, 100.1)],
    { atr: 2, support: 80, resistance: 120 });
  assert.equal(longLegged.pattern, 'long-legged doji');
  assert.equal(longLegged.direction, null);
});

test('kicker/windows com gap real, hikkake, J-hook, doji star, three inside/strike', () => {
  const kickerBull = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 95), C(101, 106, 100.8, 105.5)], ctxBull);
  assert.equal(kickerBull.pattern, 'bullish kicker');
  const kickerBear = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105), C(99, 99.2, 94, 94.5)], ctxBear);
  assert.equal(kickerBear.pattern, 'bearish kicker');
  // Sem gap real entre corpos não se inventa kicker.
  const kickerNoGap = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 95), C(99, 106, 98.8, 105.5)], ctxBull);
  assert.notEqual(kickerNoGap.pattern, 'bullish kicker');
  const risingWindow = detectCandlePattern([...upBase,
    C(100, 103, 99.5, 102.5), C(103.5, 106, 103.3, 105.5)],
    { atr: 2, support: 90, resistance: 120, structuralBreakout: 'bullish' });
  assert.equal(risingWindow.pattern, 'bullish rising window');
  const fallingWindow = detectCandlePattern([...downBase,
    C(100, 100.5, 97, 97.5), C(96.5, 96.7, 94, 94.5)],
    { atr: 2, support: 80, resistance: 110, structuralBreakout: 'bearish' });
  assert.equal(fallingWindow.pattern, 'bearish falling window');
  // Sem gap real entre extremos não há window.
  const windowNoGap = detectCandlePattern([...upBase,
    C(100, 103, 99.5, 102.5), C(102.8, 106, 102.5, 105.5)],
    { atr: 2, support: 90, resistance: 120, structuralBreakout: 'bullish' });
  assert.notEqual(windowNoGap.pattern, 'bullish rising window');
  const morningDoji = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 94.5), C(95, 95.6, 94.4, 95.05),
    C(95.1, 99, 94.8, 98.5)], ctxBull);
  assert.equal(morningDoji.pattern, 'bullish morning doji star');
  const eveningDoji = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105.5), C(105, 105.6, 104.4, 104.95),
    C(104.9, 105.2, 101, 101.5)], ctxBear);
  assert.equal(eveningDoji.pattern, 'bearish evening doji star');
  const threeInsideUp = detectCandlePattern([...downBase,
    C(100, 100.5, 94, 95), C(96, 97.2, 95.8, 97),
    C(97, 99, 96.8, 98.5)], ctxBull);
  assert.equal(threeInsideUp.pattern, 'bullish three inside up');
  assert.equal(threeInsideUp.strength, 'strong');
  const threeInsideDown = detectCandlePattern([...upBase,
    C(100, 106, 99.5, 105), C(104, 104.2, 102.8, 103),
    C(103, 103.2, 100.5, 101)], ctxBear);
  assert.equal(threeInsideDown.pattern, 'bearish three inside down');
  assert.equal(threeInsideDown.strength, 'strong');
  const whiteStrike = detectCandlePattern([...upBase,
    C(100, 103.2, 99.8, 103), C(101, 104.2, 100.8, 104),
    C(102, 105.2, 101.8, 105), C(105.5, 105.7, 99.5, 99.8)], ctxBear);
  assert.equal(whiteStrike.pattern, 'bearish three white strike');
  const blackStrike = detectCandlePattern([...downBase,
    C(100, 100.2, 96.8, 97), C(99, 99.2, 95.8, 96),
    C(98, 98.2, 94.8, 95), C(94.5, 100.5, 94.3, 100.2)], ctxBull);
  assert.equal(blackStrike.pattern, 'bullish three black strike');
  const hikkakeBear = detectCandlePattern([...upBase,
    C(100, 106, 99, 104), C(101, 105, 100, 104.5),
    C(104.5, 106.5, 103, 104), C(104, 104.2, 99.5, 99.8)], ctxBear);
  assert.equal(hikkakeBear.pattern, 'bearish hikkake');
  const hikkakeBull = detectCandlePattern([...downBase,
    C(100, 101, 94, 96), C(99, 100, 95, 95.5),
    C(95.5, 97, 93.5, 96), C(96, 100.5, 95.8, 100.2)], ctxBull);
  assert.equal(hikkakeBull.pattern, 'bullish hikkake');
  const flatUp = Array.from({ length: 8 },
    (_, i) => C(94 + i * 0.5, 95 + i * 0.5, 93.5 + i * 0.5, 94.5 + i * 0.5));
  const jHookBull = detectCandlePattern([...flatUp,
    C(98, 102, 97.8, 101.5), C(101, 101.3, 98.8, 99.5),
    C(99.6, 102.8, 99.4, 102.5)],
    { atr: 2, support: 96, resistance: 120, structuralBreakout: 'bullish' });
  assert.equal(jHookBull.pattern, 'bullish j-hook pullback breakout');
  const flatDown = Array.from({ length: 8 },
    (_, i) => C(106 - i * 0.5, 106.5 - i * 0.5, 105 - i * 0.5, 105.5 - i * 0.5));
  const jHookBear = detectCandlePattern([...flatDown,
    C(102, 102.2, 98, 98.5), C(99, 101.2, 98.7, 100.5),
    C(100.4, 100.6, 97.2, 97.5)],
    { atr: 2, support: 80, resistance: 104, structuralBreakout: 'bearish' });
  assert.equal(jHookBear.pattern, 'bearish j-hook pullback breakout');
});

test('pullback + reteste confirmado, simétrico; sem reteste devolve null', () => {
  const flat = Array.from({ length: 20 }, () => C(99, 100, 98, 99));
  const bullRetest = detectRetest([...flat,
    C(99.5, 103, 99, 102.5), C(102, 102.5, 100.2, 101), C(101, 103.5, 100.8, 103)], 2);
  assert.equal(bullRetest.direction, 'bullish');
  assert.equal(bullRetest.level, 100);
  const bearRetest = detectRetest([...flat,
    C(98.5, 99, 95, 95.5), C(96, 97.8, 95.5, 97), C(97, 97.2, 94.5, 95)], 2);
  assert.equal(bearRetest.direction, 'bearish');
  assert.equal(bearRetest.level, 98);
  assert.equal(detectRetest(flat, 2), null);
});

test('zonas demanda/oferta com base+impulso e rejeição S/R com confirmação', () => {
  const flat = Array.from({ length: 25 }, () => C(100, 100.5, 99.5, 100));
  const demand = detectSupplyDemand([...flat,
    C(100, 100.6, 99.6, 100.2), C(100.2, 100.7, 99.7, 100.1), C(100.1, 100.6, 99.6, 100.3),
    C(100.5, 104, 100.4, 103.8), C(103.8, 104.5, 103.5, 104.2), C(104.2, 104.6, 103.9, 104.4),
    C(104.4, 104.8, 104.1, 104.6)], 1);
  assert.ok(demand.demand, JSON.stringify(demand));
  assert.ok(demand.demand.low >= 99.5 && demand.demand.high <= 100.7);
  const supply = detectSupplyDemand([...flat,
    C(100, 100.4, 99.4, 99.8), C(99.8, 100.3, 99.3, 99.9), C(99.9, 100.4, 99.4, 99.7),
    C(99.5, 99.6, 96, 96.2), C(96.2, 96.5, 95.5, 95.8), C(95.8, 96.1, 95.4, 95.6),
    C(95.6, 95.9, 95.2, 95.4)], 1);
  assert.ok(supply.supply, JSON.stringify(supply));
  assert.equal(detectLevelRejection(C(100, 102, 97, 101.5), 98, 110, 2).direction, 'bullish');
  assert.equal(detectLevelRejection(C(100, 103, 98, 98.5), 90, 102, 2).direction, 'bearish');
  // Sem fecho de confirmação não conta.
  assert.equal(detectLevelRejection(C(101, 101.5, 97, 99), 98, 110, 2), null);
});

test('analyze expõe padrão/força, reteste, zonas, liquidez e base do SL', () => {
  const closes = Array.from({ length: 180 },
    (_, i) => 100 + i * 0.25 + Math.sin(i / 5) * 1.5);
  const s = analyze('BTCUSD', '30m', series(closes));
  assert.ok('patternStrength' in s.indicators);
  assert.ok('retestDirection' in s.indicators && 'demandZone' in s.indicators);
  assert.ok('liquidityAbove' in s.indicators && 'liquidityBelow' in s.indicators);
  assert.ok(['estrutura', 'ATR', 'ATR (já além da estrutura)'].includes(s.indicators.stopLossBasis));
  // TP continua 1:1/1:2/1:3 do risco real, seja ATR ou estrutura.
  const risk = Math.abs(s.entry - s.stopLoss);
  assert.ok(Math.abs(Math.abs(s.takeProfit2 - s.entry) - 2 * risk) < 0.2);
  assert.match(s.reasons[0], /padrão/);
});

test('SL além da estrutura só dentro de 1,6–2,4× ATR; TP do risco real', () => {
  const cs = []; let t = Date.UTC(2026, 11, 15);
  const push = (o, c, sp = 0.5) => cs.push(
    { t: t += 1800000, o, h: Math.max(o, c) + sp, l: Math.min(o, c) - sp, c, v: 100 });
  for (let i = 0; i < 120; i++) {
    push(100 + Math.sin(i / 6) * 0.3, 100 + Math.sin((i + 1) / 6) * 0.3);
  }
  push(100, 103.5, 0.2); // impulso de rompimento
  const s = analyze('XAUUSD', '30m', cs);
  assert.equal(s.direction, 'BUY');
  assert.equal(s.indicators.stopLossBasis, 'estrutura');
  assert.ok(s.indicators.riskAtr > 1.6 && s.indicators.riskAtr <= 2.4);
  assert.ok(s.stopLoss < s.indicators.structuralLevel);
  const risk = Math.abs(s.entry - s.stopLoss);
  assert.ok(Math.abs(Math.abs(s.takeProfit3 - s.entry) - 3 * risk) < 0.05);
});

// Padrões gráficos: caminho por pontos (interpolado), ATR=2.
const pathCandles = (points, perLeg = 6) => {
  const closes = [];
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = 0; j < perLeg; j++) {
      closes.push(points[i] + (points[i + 1] - points[i]) * j / perLeg);
    }
  }
  closes.push(points.at(-1));
  const base = Array.from({ length: 30 }, (_, i) => points[0] + Math.sin(i) * 0.1);
  return series([...base, ...closes], Date.UTC(2026, 11, 15), 1800000)
    .map((c) => ({ ...c, h: Math.max(c.o, c.c) + 0.1, l: Math.min(c.o, c.c) - 0.1 }));
};

test('padrão gráfico: topo duplo só confirma com quebra da neckline', () => {
  const forming = detectChartPattern(pathCandles([100, 110, 101, 110, 104]), 2);
  assert.notEqual(forming.pattern, 'double-top'); // sem quebra, não antecipa
  const confirmed = detectChartPattern(pathCandles([100, 110, 101, 110, 99]), 2);
  assert.equal(confirmed.direction, 'bearish');
  assert.ok(['double-top', 'triple-top'].includes(confirmed.pattern), confirmed.pattern);
  assert.equal(confirmed.confirmed, true);
  assert.ok(confirmed.measuredTarget < confirmed.neckline); // objetivo medido
});

test('padrão gráfico: cabeça e ombros e invertido', () => {
  const hs = detectChartPattern(pathCandles([100, 108, 102, 113, 102, 108, 99]), 2);
  assert.equal(hs.pattern, 'head-and-shoulders', JSON.stringify(hs));
  assert.equal(hs.direction, 'bearish');
  const inv = detectChartPattern(pathCandles([112, 104, 110, 99, 110, 104, 113]), 2);
  assert.equal(inv.pattern, 'inverse-head-and-shoulders', JSON.stringify(inv));
  assert.equal(inv.direction, 'bullish');
  assert.ok(inv.measuredTarget > inv.neckline);
});

test('padrão gráfico: fundo duplo, triângulo ascendente e retângulo', () => {
  const db = detectChartPattern(pathCandles([112, 102, 111, 102, 113]), 2);
  assert.equal(db.direction, 'bullish');
  assert.ok(['double-bottom', 'triple-bottom'].includes(db.pattern), db.pattern);
  const tri = detectChartPattern(
    pathCandles([100, 110, 102, 110, 105, 110, 107, 112.5]), 2);
  assert.equal(tri.pattern, 'ascending-triangle', JSON.stringify(tri));
  assert.equal(tri.direction, 'bullish');
  assert.ok(tri.resistanceLine > 109 && tri.supportLine.to.p > tri.supportLine.from.p);
  assert.ok(Math.abs(tri.measuredTarget - tri.resistanceLine - tri.targetDistance) < 0.01);
  assert.match(tri.context.join(' '), /Resistance line/);
  assert.match(tri.context.join(' '), /Support line/);
  assert.match(tri.context.join(' '), /Entry LONG na quebra/);
  // Toque na Resistance line sem fecho acima: em formação, não abre.
  const triForming = detectChartPattern(
    pathCandles([100, 110, 102, 110, 105, 110, 107, 109]), 2);
  assert.notEqual(triForming.pattern, 'ascending-triangle');
  const rect = detectChartPattern(
    pathCandles([105, 110, 100, 110, 100, 110, 100, 112.5]), 2);
  assert.equal(rect.direction, 'bullish', JSON.stringify(rect));
});

test('padrão gráfico: cunha ascendente quebra para baixo; descendente para cima', () => {
  const rising = detectChartPattern(
    pathCandles([100, 108, 102, 110, 105, 111, 107, 111.5, 104]), 2);
  assert.equal(rising.direction, 'bearish', JSON.stringify(rising));
  const falling = detectChartPattern(
    pathCandles([112, 104, 110, 102, 107, 101, 105, 100.5, 108]), 2);
  assert.equal(falling.direction, 'bullish', JSON.stringify(falling));
});

test('padrão gráfico: bandeira de alta com mastro e objetivo medido do mastro', () => {
  const flag = detectChartPattern(
    pathCandles([100, 112], 10).concat(
      pathCandles([112, 110.5, 111.5, 110.8, 113.5], 3).slice(30)), 2);
  assert.equal(flag.direction, 'bullish', JSON.stringify(flag));
  assert.ok(flag.measuredTarget > flag.neckline);
});

test('padrão gráfico: cup and handle confirma na quebra do bordo', () => {
  const cup = [];
  for (let i = 0; i < 40; i++) {
    const x = i / 39;
    cup.push(110 - 12 * Math.sin(Math.PI * Math.min(1, x * 1.05)) ** 1.2);
  }
  cup.push(108.5, 107.8, 108.4, 111.5);
  const base = Array.from({ length: 30 }, () => 110);
  const cs = series([...base, ...cup]).map((c) =>
    ({ ...c, h: Math.max(c.o, c.c) + 0.1, l: Math.min(c.o, c.c) - 0.1 }));
  const r = detectChartPattern(cs, 2);
  assert.equal(r.direction, 'bullish', JSON.stringify(r));
});

test('analyze expõe padrão gráfico e objetivo medido sem mudar TP 1:1/1:2/1:3', () => {
  const closes = Array.from({ length: 180 },
    (_, i) => 100 + i * 0.25 + Math.sin(i / 5) * 1.5);
  const s = analyze('BTCUSD', '30m', series(closes));
  assert.ok('chartPattern' in s.indicators);
  assert.ok('chartPatternMeasuredTarget' in s.indicators);
  const risk = Math.abs(s.entry - s.stopLoss);
  assert.ok(Math.abs(Math.abs(s.takeProfit1 - s.entry) - risk) < 0.2);
  assert.ok(Math.abs(Math.abs(s.takeProfit3 - s.entry) - 3 * risk) < 0.2);
});

import { detectRsiDivergence, detectBasePattern } from './indicators.js';

test('tasuki gap só com gap real, separating lines, inside bar/fakey, tri-star, mat hold, three outside, desaceleração', () => {
  const tasukiUp = detectCandlePattern([...upBase,
    C(100, 103.2, 99.8, 103), C(104, 106.2, 103.8, 106),
    C(105, 105.2, 103.3, 103.5)], { atr: 2, support: 90, resistance: 120 });
  assert.equal(tasukiUp.pattern, 'bullish upside tasuki gap');
  const tasukiDown = detectCandlePattern([...downBase,
    C(100, 100.2, 96.8, 97), C(96, 96.2, 93.8, 94),
    C(95, 96.7, 94.8, 96.5)], { atr: 2, support: 80, resistance: 110 });
  assert.equal(tasukiDown.pattern, 'bearish downside tasuki gap');
  // Sem gap real entre extremos não se inventa tasuki.
  const tasukiNoGap = detectCandlePattern([...upBase,
    C(100, 103.2, 99.8, 103), C(103.5, 106.2, 103.1, 106),
    C(105, 105.2, 103.3, 103.5)], { atr: 2, support: 90, resistance: 120 });
  assert.notEqual(tasukiNoGap.pattern, 'bullish upside tasuki gap');
  const sepBull = detectCandlePattern([...upBase,
    C(100, 100.5, 97, 97.5), C(100, 103.5, 99.8, 103)],
    { atr: 2, support: 90, resistance: 120 });
  assert.equal(sepBull.pattern, 'bullish separating lines');
  const sepBear = detectCandlePattern([...downBase,
    C(100, 103, 99.5, 102.5), C(100, 100.2, 96.5, 97)],
    { atr: 2, support: 80, resistance: 110 });
  assert.equal(sepBear.pattern, 'bearish separating lines');
  const insideBull = detectCandlePattern([...upBase,
    C(100, 106, 99, 104), C(101, 105, 100, 104.5),
    C(104.5, 107.5, 104.2, 107)], { atr: 2, support: 90, resistance: 120 });
  assert.equal(insideBull.pattern, 'bullish inside bar breakout');
  const insideBear = detectCandlePattern([...downBase,
    C(100, 101, 94, 96), C(99, 100, 95, 95.5),
    C(95.5, 95.8, 92.5, 93)], { atr: 2, support: 80, resistance: 110 });
  assert.equal(insideBear.pattern, 'bearish inside bar breakout');
  const fakeyBear = detectCandlePattern([...upBase,
    C(100, 106, 99, 104), C(101, 105, 100, 104.5),
    C(104.5, 106.5, 99.5, 99.8)], ctxBear);
  assert.equal(fakeyBear.pattern, 'bearish fakey');
  const fakeyBull = detectCandlePattern([...downBase,
    C(100, 101, 94, 96), C(99, 100, 95, 95.5),
    C(95.5, 100.5, 93.5, 100.2)], ctxBull);
  assert.equal(fakeyBull.pattern, 'bullish fakey');
  const triBull = detectCandlePattern([...downBase,
    C(96, 97, 95, 96.05), C(94.5, 95.5, 93.5, 94.55),
    C(96, 97, 95, 95.95)], ctxBull);
  assert.equal(triBull.pattern, 'bullish tri-star');
  assert.equal(triBull.strength, 'moderate'); // sem confirmação não veta
  const triBear = detectCandlePattern([...upBase,
    C(104, 105, 103, 103.95), C(105.5, 106.5, 104.5, 105.45),
    C(104, 105, 103, 104.05)], ctxBear);
  assert.equal(triBear.pattern, 'bearish tri-star');
  assert.equal(triBear.strength, 'moderate');
  const matBull = detectCandlePattern([...upBase,
    C(100, 106, 99.8, 105.5), C(107, 107.5, 106, 106.5),
    C(106.5, 107, 105.8, 106), C(106, 106.5, 105.7, 105.9),
    C(106, 109, 105.8, 108.5)], { atr: 2, support: 90, resistance: 120 });
  assert.equal(matBull.pattern, 'bullish mat hold');
  const matBear = detectCandlePattern([...downBase,
    C(100, 100.2, 94, 94.5), C(93, 94, 92.5, 93.5),
    C(93.5, 94.2, 93, 94), C(94, 94.3, 93.5, 94.1),
    C(94, 94.2, 91, 91.5)], { atr: 2, support: 80, resistance: 110 });
  assert.equal(matBear.pattern, 'bearish mat hold');
  const outsideUp = detectCandlePattern([...downBase,
    C(100, 100.5, 96.5, 97), C(96.8, 101, 96.5, 100.5),
    C(100.5, 103, 100.2, 102.5)], ctxBull);
  assert.equal(outsideUp.pattern, 'bullish three outside up');
  assert.equal(outsideUp.strength, 'strong');
  const outsideDown = detectCandlePattern([...upBase,
    C(100, 103.5, 99.5, 103), C(103.2, 103.5, 99, 99.5),
    C(99.5, 99.8, 97, 97.5)], ctxBear);
  assert.equal(outsideDown.pattern, 'bearish three outside down');
  assert.equal(outsideDown.strength, 'strong');
  const decelBear = detectCandlePattern([...upBase,
    C(100, 104.5, 99.8, 104), C(104, 106, 103.8, 105.5),
    C(105.5, 106.8, 105, 105.2)], ctxBear);
  assert.equal(decelBear.pattern, 'bearish 3-candle deceleration');
  const decelBull = detectCandlePattern([...downBase,
    C(100, 100.2, 95.5, 96), C(96, 96.2, 94, 94.5),
    C(94.5, 95, 93.2, 94.8)], ctxBull);
  assert.equal(decelBull.pattern, 'bullish 3-candle deceleration');
  // Dragonfly/gravestone já existentes continuam moderados contextuais.
  assert.equal(detectCandlePattern([...downBase, C(100, 100.2, 94, 100.1)],
    ctxBull).pattern, 'dragonfly doji');
  assert.equal(detectCandlePattern([...upBase,
    C(100, 105.5, 99.5, 105), C(105, 111, 104.8, 104.9)],
    ctxBear).pattern, 'gravestone doji');
});

test('divergência RSI regular e escondida, simétrica, sem inventar com RSI igual', () => {
  const path = (points, step = 8) => {
    const closes = [];
    for (let i = 0; i < points.length - 1; i++) {
      for (let j = 0; j < step; j++) {
        closes.push(points[i] + (points[i + 1] - points[i]) * j / step);
      }
    }
    closes.push(points.at(-1));
    return closes.map((c) => C(c, c + 0.3, c - 0.3, c));
  };
  const withRsi = (cs, marks) => {
    const rsi = new Array(cs.length).fill(50);
    for (const [i, v] of marks) rsi[i] = v;
    return detectRsiDivergence(cs, rsi);
  };
  const regBear = withRsi(path([90, 100, 94, 104, 98, 102]), [[8, 75], [24, 62]]);
  assert.equal(regBear.type, 'regular'); assert.equal(regBear.direction, 'bearish');
  const regBull = withRsi(path([110, 100, 106, 96, 102, 98]), [[8, 25], [24, 38]]);
  assert.equal(regBull.type, 'regular'); assert.equal(regBull.direction, 'bullish');
  const hidBull = withRsi(path([110, 100, 106, 102, 108, 104]), [[8, 40], [24, 28]]);
  assert.equal(hidBull.type, 'hidden'); assert.equal(hidBull.direction, 'bullish');
  const hidBear = withRsi(path([90, 100, 94, 98, 92, 96]), [[8, 60], [24, 72]]);
  assert.equal(hidBear.type, 'hidden'); assert.equal(hidBear.direction, 'bearish');
  const none = withRsi(path([90, 100, 94, 104, 98, 102]), [[8, 70], [24, 69]]);
  assert.equal(none.direction, null); // diferença < 3 pontos é ruído
});

test('bases só confirmadas por rompimento do pivot: flat/square/ascending/saucer/high tight/3 tight/short stroke', () => {
  const ser = (closes, w = 0.3) => closes.map((c) => C(c - 0.1, c + w, c - w, c));
  const adv = Array.from({ length: 16 }, (_, i) => 80 + i * 1.4);
  const flat = detectBasePattern([...ser(adv),
    ...ser([100.5, 100.8, 100.4, 100.9, 100.5, 100.8, 100.4, 100.9,
            100.6, 100.9, 100.4, 100.8]),
    C(100.8, 103.5, 100.6, 103)], 2);
  assert.equal(flat.pattern, 'flat-base', JSON.stringify(flat));
  const square = detectBasePattern([...ser(adv),
    ...ser([101, 98.5, 101, 98.6, 100.9, 98.5, 101, 98.7, 100.8, 98.6,
            100.9, 100.7], 0.4),
    C(100.8, 103.5, 100.6, 103)], 2);
  assert.equal(square.pattern, 'square-box-base', JSON.stringify(square));
  const ascending = detectBasePattern([...ser(adv),
    ...ser([98, 97, 98.5, 97.5, 99, 99, 98.2, 99.8, 98.8, 100.2,
            100.5, 99.8, 101, 100.4, 101.2], 0.4),
    C(101.3, 104, 101.1, 103.8)], 2);
  assert.equal(ascending.pattern, 'ascending-base', JSON.stringify(ascending));
  const saucer = detectBasePattern([...ser(adv),
    ...ser([101, 100, 99, 98, 97.2, 96.8, 96.6, 96.8, 97.2, 97.8, 98.5,
            99.2, 99.9, 100.5, 100.9, 101.4, 100.8, 101.3]),
    C(101.5, 104, 101.3, 103.8)], 2);
  assert.equal(saucer.pattern, 'saucer-base', JSON.stringify(saucer));
  const adv2 = Array.from({ length: 13 }, (_, i) => 70 + i * 2.7);
  const htf = detectBasePattern([...ser(adv2),
    ...ser([101.5, 100.8, 101.8, 101, 101.6, 101.2]),
    C(101.4, 104.5, 101.2, 104)], 2);
  assert.equal(htf.pattern, 'high-tight-flag', JSON.stringify(htf));
  const tight = detectBasePattern([...ser(adv),
    ...ser([101, 101.05, 100.98]), C(101, 103.5, 100.9, 103)], 2);
  assert.equal(tight.pattern, 'three-tight-closes', JSON.stringify(tight));
  const shortStroke = detectBasePattern([...ser(adv),
    C(101, 102, 100.8, 101.8), C(101.5, 101.7, 101, 101.2),
    C(101.2, 101.6, 100.9, 101.4), C(101.5, 104, 101.3, 103.8)], 2);
  assert.equal(shortStroke.pattern, 'short-stroke', JSON.stringify(shortStroke));
  for (const b of [flat, square, ascending, saucer, htf, tight, shortStroke]) {
    assert.equal(b.confirmed, true);
    assert.equal(b.direction, 'bullish');
    assert.ok(b.measuredTarget > b.pivot);
  }
  // Base em formação, sem rompimento do pivot: null, não se inventa.
  const forming = detectBasePattern([...ser(adv),
    ...ser([100.5, 100.8, 100.4, 100.9, 100.5, 100.8, 100.4, 100.9,
            100.6, 100.9, 100.4, 100.8]),
    C(100.8, 101.2, 100.6, 101)], 2);
  assert.equal(forming.pattern, null);
});

test('analyze expõe divergência/base sem mudar TP 1:1/1:2/1:3', () => {
  const closes = Array.from({ length: 180 },
    (_, i) => 100 + i * 0.25 + Math.sin(i / 5) * 1.5);
  const s = analyze('BTCUSD', '30m', series(closes));
  assert.ok('divergenceType' in s.indicators);
  assert.ok('basePattern' in s.indicators);
  const risk = Math.abs(s.entry - s.stopLoss);
  assert.ok(Math.abs(Math.abs(s.takeProfit3 - s.entry) - 3 * risk) < 0.2);
});

test('onda de Wolfe alta/baixa só com fecho de volta para dentro da linha 1-3', () => {
  // Alta: 1=102 fundo, 2=112, 3=98, 4=106, 5=94 (sweet zone), confirma 101.
  const bullCs = pathCandles([104, 102, 112, 98, 106, 94]);
  bullCs.push(C(94, 96.2, 94.2, 96), C(96, 99.2, 96.2, 99), C(99, 101.2, 99.2, 101));
  const bull = detectChartPattern(bullCs, 2);
  assert.equal(bull.pattern, 'wolfe-wave-bullish', JSON.stringify(bull));
  assert.equal(bull.direction, 'bullish');
  assert.ok(bull.measuredTarget > bull.neckline);
  const forming = detectChartPattern(pathCandles([104, 102, 112, 98, 106, 94, 95]), 2);
  assert.notEqual(forming.pattern, 'wolfe-wave-bullish'); // sem confirmação
  const bearCs = pathCandles([108, 110, 100, 114, 106, 118]);
  bearCs.push(C(118, 117.8, 115.8, 116), C(116, 115.8, 112.8, 113), C(113, 112.8, 110.8, 111));
  const bear = detectChartPattern(bearCs, 2);
  assert.equal(bear.pattern, 'wolfe-wave-bearish', JSON.stringify(bear));
  assert.equal(bear.direction, 'bearish');
  assert.ok(bear.measuredTarget < bear.neckline);
});

test('sessões Londres/Nova Iorque com DST como contexto do ouro', () => {
  // 18 dez 2026 15:00 UTC = 15:00 Londres, 10:00 Nova Iorque: sobreposição.
  const over = sessionContext(Date.UTC(2026, 11, 18, 15, 0), 'XAUUSD');
  assert.equal(over.overlap, true); assert.equal(over.volatility, 'alta');
  assert.match(over.goldNote, /maior volatilidade/);
  // Verão: 15 jul 2026 13:30 UTC = 14:30 Londres (BST), 09:30 NY: sobreposição.
  assert.equal(sessionContext(Date.UTC(2026, 6, 15, 13, 30), 'XAUUSD').overlap, true);
  // 03:00 UTC inverno: fora das duas, volatilidade baixa.
  const calm = sessionContext(Date.UTC(2026, 11, 18, 3, 0), 'XAUUSD');
  assert.equal(calm.london, false); assert.equal(calm.newYork, false);
  assert.match(calm.goldNote, /baixa/);
  // BTC: contexto de sessão sem nota de ouro.
  assert.equal(sessionContext(Date.UTC(2026, 11, 18, 15, 0), 'BTCUSD').goldNote, null);
});

test('pin bar/pavio já detectado com contexto', () => {
  const down = Array.from({ length: 20 }, (_, i) => C(110 - i * 0.5, 110 - i * 0.5 + 0.3, 110 - i * 0.5 - 0.3, 110 - i * 0.5 - 0.2));
  const pin = detectCandlePattern([...down, C(100, 100.6, 94, 100.4)],
    { support: 99, resistance: 112, atr: 2 });
  assert.ok(['bullish pin bar', 'bullish hammer'].includes(pin.pattern), pin.pattern);
  assert.equal(pin.direction, 'bullish');
});


test('Smart Money: sweep -> BOS displacement -> regresso FVG + confirmação', () => {
  const C = (o, h, l, c) => ({ t: 0, o, h, l, c, v: 100 });
  const cs = [];
  for (let i = 0; i < 10; i++) {
    cs.push(C(100, 102, 99, 101), C(101, 101.5, 98, 99),
            C(99, 100, 98.2, 99.5), C(99.5, 101, 99, 100));
  }
  cs.push(C(100, 100.5, 96.5, 99));   // liquidity grab abaixo
  cs.push(C(100, 100.2, 98.8, 99));   // order block bullish
  cs.push(C(99, 104.5, 98.8, 104));   // BOS + displacement
  cs.push(C(104, 105, 101, 104.5));   // FVG 100.2–101
  cs.push(C(102, 102.5, 100.5, 100.8)); // regresso ao FVG
  cs.push(C(100.7, 102.4, 100.4, 102.2)); // confirmação
  cs.forEach((c, i) => { c.t = i * 1800000; });
  const smc = detectSmartMoney(cs, 5);
  assert.equal(smc.bos.direction, 'bullish');
  assert.equal(smc.bos.strong, true);
  assert.equal(smc.fvg.status, 'mitigated');
  assert.equal(smc.orderBlock.direction, 'bullish');
  assert.equal(smc.setup.status, 'confirmed');
  assert.equal(smc.setup.kind, 'reversal');
  assert.match(smc.setup.label, /liquidity .* grab → BOS → displacement → regresso a FVG/);
  // Sem regresso/confirmação: só a formar, não é gatilho.
  assert.equal(detectSmartMoney(cs.slice(0, -2), 5).setup.status, 'forming');
  // FVG preenchido por fecho além deixa de contar como zona ativa.
  const filled = [...cs, C(102, 102.2, 99, 99.5)];
  filled.forEach((c, i) => { c.t = i * 1800000; });
  assert.equal(detectSmartMoney(filled, 5).fvg, null);
  // Espelho bearish confirma igual.
  const mirror = cs.map((c, i) => ({ t: i * 1800000, o: 200 - c.o,
    h: 200 - c.l, l: 200 - c.h, c: 200 - c.c, v: 100 }));
  const bear = detectSmartMoney(mirror, 5);
  assert.equal(bear.setup.direction, 'bearish');
  assert.equal(bear.setup.status, 'confirmed');
});

test('padrão zona+tendência confirmado (oferta, Entry Short) e em formação não confirma', () => {
  const seg = (a, b, n) => Array.from({ length: n }, (_, i) =>
    a + (b - a) * (n === 1 ? 0 : i / (n - 1)));
  const closes = [...seg(114, 108, 20), ...seg(108, 104, 10), ...seg(104, 108, 11),
    ...seg(108, 98, 15), ...seg(98, 104, 13),
    104, 103.9, 104.1, 103.95, 102.5, 101.5, 100.8, 100.2, 101.8, 102.8];
  const cs = closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: Date.UTC(2026, 11, 23) + i * 1800000, o,
             h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, c };
  });
  cs.push({ t: Date.UTC(2026, 11, 23) + 80 * 1800000,
            o: 103.4, h: 103.9, l: 102.6, c: 103 });
  const got = detectZoneTrendlinePattern(cs, atr(cs));
  assert.equal(got.pattern, 'supply-trendline-short');
  assert.equal(got.confirmed, true);
  assert.ok(got.fibExtension1272 < 103);
  // Zonas Fibonacci: entrada 0.618–0.786 acima da zona-alvo 1.272–1.414 (SELL).
  assert.ok(got.fibEntryZone && got.fibEntryZone.low < got.fibEntryZone.high);
  assert.ok(got.fibTargetZone && got.fibTargetZone.high < got.fibEntryZone.low);
  assert.match(got.context.join(' '), /zona de entrada Fibonacci 0\.618–0\.786/);
  assert.match(got.context.join(' '), /zona-alvo Fibonacci 1\.272–1\.414/);
  // Sem vela de rejeição (fecha em alta dentro da zona): não confirma.
  const noRejection = [...cs.slice(0, -1),
    { ...cs.at(-1), o: 102.8, c: 103.8, h: 104.0, l: 102.6 }];
  assert.equal(detectZoneTrendlinePattern(noRejection, atr(noRejection)).confirmed, false);
  const s = analyze('XAUUSD', '30m', cs);
  assert.equal(s.indicators.zoneTrendlineConfirmed, true);
  assert.ok(s.indicators.fibEntryZone && s.indicators.fibTargetZone);
  assert.ok('liquidityLineLevel' in s.indicators && 'liquidityLineSwept' in s.indicators);
  assert.match(s.indicators.entryTrigger, /padrão confirmado/);
});

test('AB=CD, 3 vales e quebra de resistência só confirmados', () => {
  const abcd = detectChartPattern(pathCandles([104, 112, 100, 108, 96, 100]), 2);
  assert.equal(abcd.pattern, 'ab-cd-bullish', JSON.stringify(abcd));
  const abcdBear = detectChartPattern(pathCandles([108, 100, 112, 104, 116, 112]), 2);
  assert.equal(abcdBear.pattern, 'ab-cd-bearish', JSON.stringify(abcdBear));
  // D sem reversão confirmada: não antecipa.
  assert.notEqual(detectChartPattern(pathCandles([104, 112, 100, 108, 96, 96.2]), 2).pattern,
                  'ab-cd-bullish');
  const valleys = detectChartPattern(pathCandles([112, 102, 111, 102, 111, 102, 113]), 2);
  assert.equal(valleys.pattern, 'triple-bottom');
  assert.equal(valleys.label, '3 vales (fundo triplo)');
  const res = detectChartPattern(pathCandles([100, 110, 104, 110, 102, 112]), 2);
  assert.equal(res.pattern, 'resistance-breakout', JSON.stringify(res));
  assert.equal(res.direction, 'bullish');
  // Toque na resistência sem fecho acima não é quebra.
  assert.notEqual(detectChartPattern(pathCandles([100, 110, 104, 110, 102, 109]), 2).pattern,
                  'resistance-breakout');
});

test('fundo em curva (Entry LONG) só com quebra da resistência; distância ao alvo', () => {
  const cup = [];
  for (let i = 0; i < 50; i++) cup.push(110 - 12 * Math.sin(Math.PI * i / 49));
  const forming = detectChartPattern(pathCandles([110, ...cup.slice(1), 109], 1), 2);
  assert.notEqual(forming.pattern, 'rounded-bottom'); // sem quebra da resistência
  const confirmed = detectChartPattern(pathCandles([110, ...cup.slice(1), 112.5], 1), 2);
  assert.equal(confirmed.direction, 'bullish', JSON.stringify(confirmed));
  assert.ok(['rounded-bottom', 'cup-and-handle', 'resistance-breakout']
    .includes(confirmed.pattern), confirmed.pattern);
  assert.ok(confirmed.targetDistance > 0);
  assert.ok(Math.abs(confirmed.measuredTarget - confirmed.neckline -
                     confirmed.targetDistance) < 0.01);
});
