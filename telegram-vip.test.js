// Testes do canal VIP privado Telegram — mock da Bot API, sem token real.
import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import {
  createTelegramVip, parseVipChannelId, vipSlotFor, vipAttemptsFor, formatVipSignal, formatChartCaption,
  formatClosedResultCaption, VIP_SLOTS, simulateCandlePath,
  SLOT_WINDOW_MINUTES, assessVipMoment, assessActiveExposure,
  assessGlobalExposure, assessRiskCooldown, tradeStats, weeklyTradeStats, assessConfirmedReversal,
  VIP_MIN_CONFIDENCE, VIP_DAILY_LIMIT, VIP_RSI_BUY_MIN, VIP_RSI_BUY_MAX,
  VIP_RSI_SELL_MIN, VIP_RSI_SELL_MAX, VIP_MAX_EMA21_EXTENSION_ATR,
  VIP_MAX_ACTIVE_TRADES, VIP_MAX_ACTIVE_PER_ASSET,
  VIP_MAX_ACTIVE_SAME_DIRECTION,
  VIP_HTF_STRONG_SCORE, VIP_MIN_SCORE, greenFlagsFor,
} from './telegram-vip.js';

const CHANNEL_ID = '-1001234567890';
const quiet = { log() {}, error() {} };

function memoryQ() {
  const db = new DatabaseSync(':memory:');
  return async (sql, params = []) => {
    const st = db.prepare(sql);
    return /^\s*select/i.test(sql) ? st.all(...params) : (st.run(...params), []);
  };
}

function mockBotApi() {
  const calls = [];
  let inviteN = 0;
  const fetchImpl = async (url, opts = {}) => {
    const method = String(url).split('/').at(-1);
    let payload;
    if (opts.body instanceof FormData) {
      payload = {};
      for (const [k, v] of opts.body.entries()) {
        payload[k] = v instanceof Blob
          ? { blob: v, type: v.type, size: v.size, name: v.name } : v;
      }
    } else {
      payload = JSON.parse(opts.body || '{}');
    }
    calls.push({ method, payload });
    let result = true;
    if (method === 'createChatInviteLink') {
      result = { invite_link: `https://t.me/+convite-unico-${++inviteN}`, member_limit: payload.member_limit };
    }
    if (method === 'sendMessage' || method === 'sendPhoto') result = { message_id: calls.length };
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
  return { calls, fetchImpl };
}

const fakeSignal = (id = 'XAUUSD-30m-1-BUY') => ({
  id, asset: 'XAUUSD', timeframe: '30m', direction: 'BUY',
  entry: 2650.5, stopLoss: 2640.1, takeProfit1: 2660.9,
  takeProfit2: 2671.3, takeProfit3: 2681.7, riskReward: '1:1 / 1:2 / 1:3',
  confidenceScore: 80, score: 60,
  indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 58.2, macdHist: 1.2,
                atr: 6.5, ema21DistanceAtr: 0.85, candleBodyAtr: 0.3,
                structure: 'Bullish HH/HL', entryTrigger: 'pullback + reteste confirmado' },
  higherTimeframe: { timeframe: '4h', trend: 'bullish' },
  checklist: { trend: 'bullish', momentum: 'bullish', volatility: 'bullish',
               volume: 'neutral', levels: 'bullish', structure: 'bullish' },
  checklistSummary: { favorable: 5, against: 0, neutral: 1 },
  reasons: ['EMA 9 > 21 > 50 (tendência de alta)', 'Preço acima da EMA 50',
            'MACD acima da linha de sinal', 'RSI 58.2 em força compradora',
            'Estrutura bullish: máximos e mínimos ascendentes (HH/HL)'],
  source: 'Binance pública (XAUUSDT)',
});

function makeVip(overrides = {}) {
  const bot = mockBotApi();
  const vip = createTelegramVip({
    q: memoryQ(), token: 'token-de-teste', channelId: CHANNEL_ID,
    fetchImpl: bot.fetchImpl, logger: quiet, sleep: async () => {},
    getSignal: async () => fakeSignal(),
    ...overrides,
  });
  return { vip, bot };
}

test('parseVipChannelId só aceita IDs -100...', () => {
  assert.equal(parseVipChannelId(CHANNEL_ID), CHANNEL_ID);
  assert.equal(parseVipChannelId(' -1001234567890 '), CHANNEL_ID);
  assert.equal(parseVipChannelId(''), null);
  assert.equal(parseVipChannelId('@Tenxinvestpublic'), null);
  assert.equal(parseVipChannelId('1234567890'), null);
  assert.equal(parseVipChannelId(undefined), null);
});

test('horários VIP: dois ativos de dia, BTC 24h, ouro 08:00–22:00 dias úteis, limite 15/dia', () => {
  assert.equal(VIP_DAILY_LIMIT, 15);
  // 15 janelas diurnas × 2 ativos + 9 noturnas BTC = 39 tentativas.
  assert.equal(VIP_SLOTS.length, 39);
  const day = VIP_SLOTS.slice(0, 30), night = VIP_SLOTS.slice(30);
  assert.equal(day.filter((x) => x.asset === 'XAUUSD').length, 15);
  assert.equal(day.filter((x) => x.asset === 'BTCUSD').length, 15);
  assert.ok(night.every((x) => x.asset === 'BTCUSD'));
  assert.deepEqual(night.map((x) => x.time),
    ['23:00', '00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00']);
  // Rotação própria por ativo, só 30m/1h/4h, desfasada entre ativos.
  assert.ok(VIP_SLOTS.every((x) => ['30m', '1h', '4h'].includes(x.timeframe)));
  assert.deepEqual(day.slice(0, 6).map((x) => `${x.time} ${x.asset} ${x.timeframe}`), [
    '08:00 XAUUSD 30m', '08:00 BTCUSD 1h',
    '09:00 XAUUSD 1h', '09:00 BTCUSD 4h',
    '10:00 XAUUSD 4h', '10:00 BTCUSD 30m',
  ]);
  for (const asset of ['XAUUSD', 'BTCUSD']) {
    const slots = day.filter((x) => x.asset === asset);
    for (const tf of ['30m', '1h', '4h']) {
      assert.equal(slots.filter((x) => x.timeframe === tf).length, 5, `${asset} ${tf}`);
    }
  }
  assert.equal(SLOT_WINDOW_MINUTES, 55);
  assert.ok(SLOT_WINDOW_MINUTES < 60);
  // 16 dez 2026 = quarta, inverno em Lisboa (UTC+0): dois ativos.
  const a0 = vipAttemptsFor(new Date('2026-12-16T08:05:00Z'));
  assert.deepEqual(a0.map((x) => `${x.asset} ${x.timeframe}`),
    ['XAUUSD 30m', 'BTCUSD 1h']);
  assert.equal(a0[0].day, '2026-12-16');
  assert.notEqual(a0[0].postSlot, a0[1].postSlot);
  assert.equal(vipSlotFor(new Date('2026-12-16T08:54:00Z')).asset, 'XAUUSD');
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-16T08:55:00Z')), []);
  assert.equal(vipSlotFor(new Date('2026-12-16T08:55:00Z')), null);
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-16T22:05:00Z'))
    .map((x) => x.asset), ['XAUUSD', 'BTCUSD']);
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-16T22:55:00Z')), []);
  // BTC à noite/madrugada: uma tentativa só.
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-16T23:05:00Z'))
    .map((x) => `${x.asset} ${x.timeframe}`), ['BTCUSD 30m']);
  const dawn = vipAttemptsFor(new Date('2026-12-17T03:05:00Z'));
  assert.deepEqual(dawn.map((x) => `${x.asset} ${x.timeframe}`), ['BTCUSD 1h']);
  assert.equal(dawn[0].day, '2026-12-17');
  assert.equal(vipSlotFor(new Date('2026-12-17T07:54:00Z')).time, '07:00');
  // Fim de semana: só BTC, mesmo nas janelas diurnas.
  const sat = vipAttemptsFor(new Date('2026-12-19T08:05:00Z')); // sábado
  assert.deepEqual(sat.map((x) => x.asset), ['BTCUSD']);
  assert.equal(sat[0].goldClosed, true);
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-20T22:05:00Z'))
    .map((x) => x.asset), ['BTCUSD']);
  // Sexta às 22:00 Lisboa = 17:00 Nova Iorque: ouro já fechou → só BTC.
  assert.deepEqual(vipAttemptsFor(new Date('2026-12-18T22:05:00Z'))
    .map((x) => x.asset), ['BTCUSD']);
  // Segunda de manhã o ouro volta (dois ativos).
  assert.equal(vipAttemptsFor(new Date('2026-12-21T08:05:00Z')).length, 2);
  // Verão (WEST, UTC+1): 07:05Z = 08:05 em Lisboa; 22:05Z = 23:05 (BTC).
  assert.equal(vipAttemptsFor(new Date('2026-07-16T07:05:00Z')).length, 2);
  assert.deepEqual(vipAttemptsFor(new Date('2026-07-16T22:05:00Z'))
    .map((x) => x.asset), ['BTCUSD']);
});

test('sem TELEGRAM_VIP_CHANNEL_ID (ou sem token) fica desligado sem chamar a API', async () => {
  for (const overrides of [{ channelId: '' }, { channelId: '@publico' }, { token: '' }]) {
    const { vip, bot } = makeVip(overrides);
    assert.equal(vip.enabled, false);
    const invite = await vip.createInviteForUser({ id: 7, email: 'a@b.pt' });
    assert.equal(invite.ok, false);
    assert.equal(invite.configured, false);
    const pub = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
    assert.equal(pub.skipped, 'disabled');
    assert.equal(bot.calls.length, 0);
  }
});

test('convite único: member_limit=1, guardado e legível para o dashboard', async () => {
  const { vip, bot } = makeVip();
  const invite = await vip.createInviteForUser({ id: 7, email: 'cliente@exemplo.pt' });
  assert.equal(invite.ok, true);
  assert.match(invite.link, /^https:\/\/t\.me\/\+convite-unico-/);
  const call = bot.calls.find((c) => c.method === 'createChatInviteLink');
  assert.equal(call.payload.chat_id, Number(CHANNEL_ID));
  assert.equal(call.payload.member_limit, 1);
  assert.ok(call.payload.expire_date > Math.floor(Date.now() / 1000));
  assert.equal(await vip.getInviteForUser(7), invite.link);
  assert.equal(await vip.getInviteForUser(999), null);
});

test('publicação VIP deduplicada: mesmo horário não repete, horário seguinte publica', async () => {
  let n = 0;
  const { vip, bot } = makeVip({ getSignal: async (asset, timeframe) => {
    const base = fakeSignal(`SIG-${++n}`); const off = (n - 1) * 40;
    return { ...base, asset, timeframe, entry: base.entry + off, stopLoss: base.stopLoss + off,
             takeProfit1: base.takeProfit1 + off,
             takeProfit2: base.takeProfit2 + off,
             takeProfit3: base.takeProfit3 + off };
  } });
  const first = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(first.posted, true);
  assert.equal(first.postedCount, 2); // ouro + BTC na mesma janela
  const again = await vip.publishDue(new Date('2026-12-16T08:40:00Z'));
  assert.equal(again.skipped, 'already-posted');
  const next = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(next.posted, undefined); // modo qualidade: máx. 2 abertas
  assert.equal(next.skipped, 'active-exposure');

  const sends = bot.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, 2);
  for (const s of sends) {
    assert.equal(s.payload.chat_id, Number(CHANNEL_ID)); // privado, nunca o público
    assert.match(s.payload.text, /BLACK DIAMOND VIP/);
    assert.match(s.payload.text, /Entry/);
    assert.match(s.payload.text, /SL:/);
    assert.match(s.payload.text, /TP1/);
    assert.match(s.payload.text, /Sem garantia de lucro/i);
  }
});

test('fonte indisponível não publica sinal inventado; recupera na mesma janela', async () => {
  let fail = true;
  const { vip, bot } = makeVip({
    getSignal: async () => { if (fail) throw new Error('Fonte de mercado indisponível'); return fakeSignal(); },
  });
  const r1 = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(r1.skipped, 'unavailable');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  fail = false;
  const r2 = await vip.publishDue(new Date('2026-12-16T08:20:00Z'));
  assert.equal(r2.posted, true);
});

test('VIP entrada cedo: sinal fraco (confiança 53) fica retido sem reclamar o horário; bom no mesmo horário publica', async () => {
  const weak = { ...fakeSignal('XAUUSD-30m-9-SELL'), direction: 'SELL',
    confidenceScore: 53, score: -6,
    indicators: { ema9: 2660, ema21: 2655, ema50: 2640, rsi: 51.4, macdHist: 0.3,
                  structure: 'Mista / transição (possível CHOCH a vigiar)' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'MACD acima da linha de sinal',
              'RSI 51.4'] };
  assert.equal(assessVipMoment(weak).ok, false);
  let signal = weak;
  const { vip, bot } = makeVip({ getSignal: async () => signal });
  const held = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(held.skipped, 'not-right-moment');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  // Horário não reclamado: quando fica certo, ainda dentro da janela, publica.
  signal = fakeSignal('XAUUSD-30m-10-BUY');
  const posted = await vip.publishDue(new Date('2026-12-16T08:20:00Z'));
  assert.equal(posted.posted, true);
  const sends = bot.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, 1); // 2.ª tentativa: mesmo sinal, duplicado
  assert.match(sends[0].payload.text, /Confiança técnica:/); // abertura curta
});

test('sem filtro qualidade: padrão confirmado abre com confiança/checklist baixos', async () => {
  assert.equal(VIP_MIN_CONFIDENCE, 0);
  assert.equal(VIP_MIN_SCORE, 0);
  const moderate = { ...fakeSignal('SIG-MODERADO'), confidenceScore: 68, score: 36,
    checklistSummary: { favorable: 4, against: 1, neutral: 1 },
    indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 55, macdHist: 0.4,
                  structure: 'Bullish HH/HL', entryTrigger: 'reteste confirmado' } };
  assert.equal(assessVipMoment(moderate).ok, true);
  assert.equal(assessVipMoment({ ...moderate, confidenceScore: 40, score: -20,
    checklistSummary: { favorable: 1, against: 4, neutral: 1 } }).ok, true);
  // Tendência/RSI contra já não bloqueiam se o padrão confirmou.
  const byStructure = { ...moderate, id: 'SIG-ESTRUTURA', entry: 2639,
    indicators: { ...moderate.indicators, rsi: 45, macdHist: -0.2, structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(byStructure).ok, true);
  const { vip } = makeVip({ getSignal: async () => moderate });
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
});

test('sem filtro qualidade: sem padrão confirmado retém; tendência/RSI/confiança não bloqueiam', async () => {
  const noTrend = { ...fakeSignal('SIG-SEM-TENDENCIA'), confidenceScore: 90, score: 80,
    indicators: { ema9: 2630, ema21: 2645, ema50: 2655, rsi: 58, macdHist: 1.2,
                  structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(noTrend).ok, false); // sem padrão confirmado
  const rsiExtreme = { ...fakeSignal('SIG-RSI-EXTREMO'),
    indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 82, macdHist: 1.2,
                  structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(rsiExtreme).ok, false); // sem padrão confirmado
  const noConf = { ...fakeSignal('SIG-SEM-CONFIANCA') };
  delete noConf.confidenceScore;
  assert.equal(assessVipMoment(noConf).ok, true); // padrão confirmado, confiança é só informação
  for (const signal of [rsiExtreme]) {
    const { vip, bot } = makeVip({ getSignal: async () => signal });
    assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).skipped,
      'not-right-moment');
    assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  }
  // Fallback pelas razões técnicas (sem indicadores numéricos).
  const fromReasons = { ...fakeSignal('SIG-RAZOES'), indicators: {} };
  assert.equal(assessVipMoment(fromReasons).ok, false); // sem gatilho/tendência confirmados
});

test('sem filtro qualidade: RSI alto sem padrão retém; com padrão confirmado publica', async () => {
  assert.equal(VIP_RSI_BUY_MIN, 40); assert.equal(VIP_RSI_BUY_MAX, 65);
  assert.equal(VIP_RSI_SELL_MIN, 35); assert.equal(VIP_RSI_SELL_MAX, 60);
  // Operação real das 05:00 de 17/12/2026: BTC 30m BUY, RSI 72.1,
  // estrutura bullish + FVG — antes abria, agora espera pullback.
  const late = { ...fakeSignal('BTCUSD-30m-0500-BUY'), asset: 'BTCUSD',
    entry: 44960.1, stopLoss: 44424.8, takeProfit1: 45495.4,
    takeProfit2: 46030.8, takeProfit3: 46566.1,
    indicators: { ema9: 44850, ema21: 44600, ema50: 44200, rsi: 72.1,
                  macdHist: 25, atr: 334.6, ema21DistanceAtr: 1.08,
                  candleBodyAtr: 0.4, structure: 'Bullish HH/HL', fvg: 'bullish' },
    reasons: ['EMA 9 > 21 > 50 (tendência de alta)',
              'RSI 72.1 em zona extrema — cautela',
              'Estrutura bullish: máximos e mínimos ascendentes (HH/HL)',
              'Fair Value Gap bullish recente'] };
  const held = assessVipMoment(late);
  assert.equal(held.ok, false);
  assert.match(held.reasons.join(';'), /sem padrão/);
  let signal = late;
  const { vip, bot } = makeVip({ getSignal: async () => signal });
  const r1 = await vip.publishDue(new Date('2026-12-17T05:05:00Z'));
  assert.equal(r1.skipped, 'not-right-moment');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  // Pullback dentro da janela: RSI arrefece para 68 e publica no mesmo slot.
  signal = { ...late, id: 'BTCUSD-30m-0520-BUY',
             indicators: { ...late.indicators, rsi: 65, entryTrigger: 'pullback confirmado' } };
  assert.equal(assessVipMoment(signal).ok, true);
  const r2 = await vip.publishDue(new Date('2026-12-17T05:20:00Z'));
  assert.equal(r2.posted, true);
  // Limites entrada cedo: BUY RSI 68 passa, 69 não; SELL RSI 32 passa, 31 não.
  const buy68 = { ...fakeSignal('SIG-BUY68'),
    indicators: { ...fakeSignal().indicators, rsi: 65 } };
  assert.equal(assessVipMoment(buy68).ok, true);
  assert.equal(assessVipMoment({ ...buy68,
    indicators: { ...buy68.indicators, rsi: 82 } }).ok, true); // RSI já não bloqueia
  const sellBase = { ...fakeSignal('SIG-SELL'), direction: 'SELL',
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 },
    entry: 2650.5, stopLoss: 2660.9, takeProfit1: 2640.1,
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 35,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL', entryTrigger: 'reteste confirmado' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    score: -60, confidenceScore: 80,
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal',
              'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  assert.equal(assessVipMoment(sellBase).ok, true);
  const sell31 = { ...sellBase, indicators: { ...sellBase.indicators, rsi: 34 } };
  assert.equal(assessVipMoment(sell31).ok, true); // RSI já não bloqueia
});

test('sem filtro qualidade: esticado/HTF/estrutura não travam padrão confirmado', async () => {
  const base = fakeSignal('SIG-PRO');
  assert.equal(VIP_MAX_EMA21_EXTENSION_ATR, 1.5);
  const stretched = { ...base,
    indicators: { ...base.indicators, ema21DistanceAtr: 2.1 } };
  assert.equal(assessVipMoment(stretched).ok, true);
  const early = { ...base,
    indicators: { ...base.indicators, ema21DistanceAtr: 1.4 } };
  assert.equal(assessVipMoment(early).ok, true);
  const atLimit = { ...base,
    indicators: { ...base.indicators, ema21DistanceAtr: 1.5 } };
  assert.equal(assessVipMoment(atLimit).ok, true);
  const against = { ...base,
    indicators: { ...base.indicators, structure: 'Bearish LH/LL', bos: 'bearish' } };
  assert.equal(assessVipMoment(against).ok, true); // estrutura é informação; padrão confirmado manda
  const htfAgainst = { ...base,
    higherTimeframe: { timeframe: '4h', trend: 'bearish' } };
  assert.equal(assessVipMoment(htfAgainst).ok, true);
  const htfNeutral = { ...base,
    higherTimeframe: { timeframe: '4h', trend: 'neutral' } };
  assert.equal(assessVipMoment(htfNeutral).ok, true);
  const htfDown = { ...base,
    higherTimeframe: { timeframe: '4h', unavailable: true } };
  assert.equal(assessVipMoment(htfDown).ok, true);
  const spent = { ...base,
    indicators: { ...base.indicators, rsi: 65, candleBodyAtr: 2.1 } };
  assert.equal(assessVipMoment(spent).ok, true);
  const candleAgainst = { ...base,
    indicators: { ...base.indicators, candleBodyAtr: -1.1 } };
  assert.equal(assessVipMoment(candleAgainst).ok, true); // corpo isolado sem padrão contra
});

test('sem filtro qualidade: confluência/confiança não bloqueiam padrão confirmado', async () => {
  const base = fakeSignal('SIG-CONF');
  // Só MACD a favor: estrutura mista, RSI 45 (sem momentum), preço
  // abaixo da EMA50 — confluência 1/4 fica retida.
  const weakConf = { ...base, entry: 2639,
    checklist: { ...base.checklist, structure: 'neutral' },
    checklistSummary: { favorable: 3, against: 2, neutral: 1 },
    indicators: { ...base.indicators, rsi: 45,
                  structure: 'Mista / transição (possível CHOCH a vigiar)' },
    reasons: ['EMA 9 > 21 > 50 (tendência de alta)',
              'MACD acima da linha de sinal', 'RSI 45'] };
  assert.equal(assessVipMoment(weakConf).ok, true);
  assert.equal(assessVipMoment({ ...base, confidenceScore: 90, score: 30 }).ok, true);
  assert.equal(assessVipMoment({ ...base, confidenceScore: 40, score: -20 }).ok, true);
  // Sem padrão confirmado continua retido, mesmo com confiança alta.
  assert.equal(assessVipMoment({ ...base, confidenceScore: 95,
    indicators: { ...base.indicators, entryTrigger: null } }).ok, false);
});

test('exposição ativa: duplicado ativo+timeframe+direção trava; oposta mesmo timeframe <4h trava', async () => {
  const at = new Date('2026-12-16T10:05:00Z');
  const activeBuy = [{ asset: 'XAUUSD', timeframe: '30m', direction: 'BUY', entry: 2650.5,
                       created_at: '2026-12-16T08:05:00.000Z' }];
  const sell = { ...fakeSignal('SIG-OPP'), direction: 'SELL', score: -60,
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 },
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 42,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL', entryTrigger: 'reteste confirmado' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal',
              'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  assert.equal(assessActiveExposure(sell, activeBuy, at).ok, false);
  // 4h depois já pode abrir oposta.
  assert.equal(assessActiveExposure(sell, activeBuy,
    new Date('2026-12-16T12:05:00Z')).ok, true);
  // Mesma operação ativa ativo+timeframe+direção: duplicado trava
  // sempre, mesmo com a entrada já afastada.
  const dup = fakeSignal('SIG-DUP2');
  const dupResult = assessActiveExposure(dup, activeBuy,
    new Date('2026-12-16T09:05:00Z'));
  assert.equal(dupResult.ok, false);
  assert.match(dupResult.reasons.join(';'), /não duplicar/);
  const moved = { ...dup, entry: 2675, stopLoss: 2664.6 };
  assert.equal(assessActiveExposure(moved, activeBuy,
    new Date('2026-12-16T20:05:00Z')).ok, false);
  // Timeframe diferente do mesmo ativo/direção pode coexistir (é assim
  // que se acumula até 10), dentro dos tetos globais.
  assert.equal(assessActiveExposure({ ...dup, timeframe: '1h' }, activeBuy,
    new Date('2026-12-16T09:05:00Z')).ok, true);
  // Oposta em timeframe diferente também não é contradição do mesmo gráfico.
  assert.equal(assessActiveExposure({ ...sell, timeframe: '1h' }, activeBuy, at).ok, true);
  // Integração: publica às 08:00, duplicada ativa às 09:00 fica retida
  // sem reclamar a tentativa, oposta às 12:00 (4h depois) publica.
  let signal = { ...fakeSignal('SIG-EXP-1'),
                 createdAt: '2026-12-16T08:05:00.000Z' };
  const { vip, bot } = makeVip({ getSignal: async () => signal });
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
  signal = { ...fakeSignal('SIG-EXP-2'),
             createdAt: '2026-12-16T09:05:00.000Z' };
  const heldDup = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(heldDup.skipped, 'active-exposure');
  signal = { ...sell, id: 'SIG-EXP-3',
             createdAt: '2026-12-16T12:05:00.000Z' };
  const heldOpp = await vip.publishDue(new Date('2026-12-16T12:05:00Z'));
  assert.equal(heldOpp.skipped, 'active-exposure'); // 1 por ativo até fechar/reverter
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 1);
});

test('mesmo sinal não se repete no mesmo dia em horários diferentes', async () => {
  const { vip, bot } = makeVip(); // getSignal devolve sempre o mesmo id
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
  const dup = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(dup.skipped, 'duplicate-signal');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 1);
});

test('formatVipSignal: abertura curta — só ativo/direção/confiança/níveis', () => {
  const text = formatVipSignal({ ...fakeSignal(), reasons: ['<script>alert(1)</script>'] },
    { index: 0, time: '08:00' });
  assert.match(text, /sinal 1\/15/);
  assert.match(text, /XAU\/USD/);
  assert.match(text, /BUY/);
  assert.match(text, /Confiança técnica: <b>\d+\/100<\/b>/);
  assert.match(text, /Entry:/);
  assert.match(text, /SL:/);
  assert.match(text, /TP1:.*TP2:.*TP3:/);
  assert.match(text, /risco/i);
  // Sem texto grande: nada de razões/green flags/gestão/journal.
  assert.ok(!text.includes('<script>') && !text.includes('&lt;script&gt;'));
  assert.doesNotMatch(text, /Razões técnicas|Green flags|Gestão 5\.0|Journal|Timeframe maior/);
  assert.ok(text.split('\n').length <= 8, text);
  assert.ok(text.length < 500, `mensagem longa demais: ${text.length}`);
  // Legenda da foto de abertura também curta.
  const cap = formatChartCaption(
    { asset: 'XAUUSD', timeframe: '1h', direction: 'BUY', entry: 2650.5,
      stop_loss: 2640.1, tp1: 2660.9, tp2: 2671.3, tp3: 2681.7 }, 'OPEN', 2650.5);
  assert.match(cap, /Entry <b>2650\.50<\/b>/);
  assert.doesNotMatch(cap, /É deste gráfico|Velas reais/);
  assert.ok(cap.split('\n').length <= 6, cap);
});

// Integração com o server.js: aceitar VIP no painel gera o convite único,
// e só depois disso o cliente o vê no /api/me (dashboard).
test('aceitação VIP no servidor gera convite único e aparece no dashboard', async (t) => {
  const calls = [];
  const mockApi = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => d += c);
    req.on('end', () => {
      const method = req.url.split('/').at(-1);
      const payload = JSON.parse(d || '{}');
      calls.push({ method, payload });
      const result = method === 'createChatInviteLink'
        ? { invite_link: 'https://t.me/+convite-aceitacao' } : true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => mockApi.listen(0, '127.0.0.1', r));
  const apiPort = mockApi.address().port;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-vip-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.dirname(new URL(import.meta.url).pathname),
    env: {
      ...process.env, PORT: String(port),
      DATABASE_URL: '', DATABASE_PATH: path.join(dir, 'data.db'),
      ADMIN_EMAIL: 'admin@exemplo.pt',
      TELEGRAM_BOT_TOKEN: 'token-de-teste',
      TELEGRAM_VIP_CHANNEL_ID: CHANNEL_ID,
      TELEGRAM_API_BASE: `http://127.0.0.1:${apiPort}`,
      TELEGRAM_SOURCE_CHANNEL: '!!', // copiador desligado neste teste
      TELEGRAM_VIP_PUBLISH: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill(); mockApi.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const call = async (p, { method = 'GET', body, cookie } = {}) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json().catch(() => ({})),
             cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  // espera o servidor arrancar
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await call('/api/register', { method: 'POST', body: { name: 'Admin', email: 'admin@exemplo.pt', password: 'password-admin' } });
  await call('/api/register', { method: 'POST', body: { name: 'Cliente', email: 'cliente@exemplo.pt', password: 'password-cliente' } });
  const admin = await call('/api/login', { method: 'POST', body: { email: 'admin@exemplo.pt', password: 'password-admin' } });
  const cliente = await call('/api/login', { method: 'POST', body: { email: 'cliente@exemplo.pt', password: 'password-cliente' } });

  // Antes de pagar/ser aceite: nenhum convite.
  const meBefore = await call('/api/me', { cookie: cliente.cookie });
  assert.equal(meBefore.data.limit, 2); // FREE continua 2/dia
  assert.equal(meBefore.data.vipInviteLink, null);
  assert.equal(calls.filter((c) => c.method === 'createChatInviteLink').length, 0);

  const users = await call('/api/admin/users', { cookie: admin.cookie });
  const clienteId = users.data.users.find((u) => u.email === 'cliente@exemplo.pt').id;

  // Gerar convite a quem ainda não é VIP é recusado.
  const early = await call('/api/admin/vip-invite', { method: 'POST', cookie: admin.cookie, body: { userId: clienteId } });
  assert.equal(early.status, 400);

  // Aceitação: gera convite único e devolve ao admin.
  const accept = await call('/api/admin/set-role', { method: 'POST', cookie: admin.cookie, body: { userId: clienteId, role: 'VIP' } });
  assert.equal(accept.status, 200);
  assert.equal(accept.data.vipInviteLink, 'https://t.me/+convite-aceitacao');
  const inviteCall = calls.find((c) => c.method === 'createChatInviteLink');
  assert.equal(inviteCall.payload.member_limit, 1);
  assert.equal(inviteCall.payload.chat_id, Number(CHANNEL_ID));

  // Dashboard do cliente passa a mostrar o link.
  const meAfter = await call('/api/me', { cookie: cliente.cookie });
  assert.equal(meAfter.data.user.role, 'VIP');
  assert.equal(meAfter.data.limit, 15); // VIP: 15 sinais/dia no site
  assert.equal(meAfter.data.vipInviteLink, 'https://t.me/+convite-aceitacao');
});

// ---- Avisos TP1/TP2/TP3/SL ----
import { isGoldMarketOpen, formatTpAlert } from './telegram-vip.js';

function makeVipWithPrice(priceRef, overrides = {}) {
  const q = memoryQ();
  const bot = mockBotApi();
  const vip = createTelegramVip({
    q, token: 'token-de-teste', channelId: CHANNEL_ID,
    fetchImpl: bot.fetchImpl, logger: quiet, sleep: async () => {},
    getSignal: async () => fakeSignal(),
    getPrice: async () => {
      if (priceRef.fail) throw new Error('Fonte de mercado indisponível');
      return { price: priceRef.price, source: 'mock' };
    },
    ...overrides,
  });
  return { vip, bot, q };
}
const sends = (bot) => bot.calls.filter((c) => c.method === 'sendMessage');
const WED = new Date('2026-12-16T08:05:00Z'); // quarta, mercado aberto

test('publicar guarda a operação; TP1→TP2→TP3 avisos únicos com reply e fecho', async () => {
  const priceRef = { price: 2650.5 };
  const { vip, bot, q } = makeVipWithPrice(priceRef);
  assert.equal((await vip.publishDue(WED)).posted, true);
  const trades = await q("SELECT * FROM telegram_vip_trades WHERE status='ACTIVE'");
  assert.equal(trades.length, 1);
  assert.equal(trades[0].asset, 'XAUUSD');
  assert.equal(trades[0].entry, 2650.5);
  assert.equal(trades[0].tp3, 2681.7);
  const originalId = sends(bot)[0].payload && 1; // message_id do mock = nº da chamada
  assert.equal(trades[0].message_id, originalId);

  // Sem tocar em nada: nenhum aviso.
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(sends(bot).length, 1);

  // TP1
  priceRef.price = 2661;
  assert.equal((await vip.monitorTrades(WED)).alerts, 1);
  let last = sends(bot).at(-1).payload;
  assert.match(last.text, /TP1 atingido/);
  assert.match(last.text, /XAU\/USD/);
  assert.match(last.text, /Entry 2650\.50/);
  assert.equal(last.reply_to_message_id, originalId);
  assert.equal(last.chat_id, Number(CHANNEL_ID));
  // Não repete.
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);

  // Salto direto para lá do TP3: TP2, TP3 e fecho, por ordem.
  priceRef.price = 2690;
  assert.equal((await vip.monitorTrades(WED)).alerts, 4); // TP2+TP3+espera+imagem encerrada
  const texts = sends(bot).slice(-3).map((c) => c.payload.text);
  assert.match(texts[0], /TP2 atingido/);
  assert.match(texts[1], /TP3 atingido/);
  assert.match(texts[2], /⏳ À espera do próximo sinal\./);
  assert.ok(!/sinal forte|qualidade acima/i.test(texts[2]));
  assert.equal((await q("SELECT status FROM telegram_vip_trades"))[0].status, 'CLOSED');
  assert.match(photos(bot).at(-1).payload.caption, /Operação encerrada.*Ganhámos/);
  assert.match(photos(bot).at(-1).payload.caption, /TP atingidos: <b>TP1 \+ TP2 \+ TP3<\/b>/);
  assert.match(photos(bot).at(-1).payload.caption, /Resultado: <b>\+2\.00R<\/b>/);

  // Reinício (nova instância, mesma BD): nada duplica.
  const bot2 = mockBotApi();
  const vip2 = createTelegramVip({
    q, token: 'token-de-teste', channelId: CHANNEL_ID,
    fetchImpl: bot2.fetchImpl, logger: quiet, sleep: async () => {},
    getSignal: async () => fakeSignal(),
    getPrice: async () => ({ price: 2690 }),
  });
  assert.equal((await vip2.monitorTrades(WED)).alerts, 0);
  assert.equal(sends(bot2).length, 0);
});

test('SL fecha a operação (long e short) com aviso e espera de novo sinal', async () => {
  const priceRef = { price: 2650.5 };
  const { vip, bot, q } = makeVipWithPrice(priceRef);
  await vip.publishDue(WED);
  priceRef.price = 2639; // abaixo do SL 2640.1
  assert.equal((await vip.monitorTrades(WED)).alerts, 3); // SL+espera+imagem encerrada
  const texts = sends(bot).slice(-2).map((c) => c.payload.text);
  assert.match(texts[0], /SL atingido/);
  assert.match(texts[1], /À espera do próximo sinal/);
  assert.match(photos(bot).at(-1).payload.caption, /Operação encerrada.*Perdemos/);
  assert.match(photos(bot).at(-1).payload.caption, /Resultado: <b>-1\.00R<\/b>/);
  assert.equal((await q("SELECT status,sl_hit FROM telegram_vip_trades"))[0].status, 'CLOSED');
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);

  // Short: TP é para baixo, SL para cima.
  const short = { ...fakeSignal('BTCUSD-30m-1-SELL'), asset: 'BTCUSD', direction: 'SELL',
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 },
    entry: 90000, stopLoss: 91000, takeProfit1: 89000, takeProfit2: 88000, takeProfit3: 87000,
    score: -60,
    indicators: { ema9: 90100, ema21: 90500, ema50: 91000, rsi: 42, macdHist: -25,
                  atr: 625, ema21DistanceAtr: -0.8, candleBodyAtr: -0.3,
                  structure: 'Bearish LH/LL', entryTrigger: 'reteste confirmado' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal', 'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  const pr2 = { price: 90000 };
  const m2 = makeVipWithPrice(pr2, { getSignal: async () => short });
  await m2.vip.publishDue(WED);
  pr2.price = 88900;
  assert.equal((await m2.vip.monitorTrades(WED)).alerts, 1);
  assert.match(sends(m2.bot).at(-1).payload.text, /TP1 atingido/);
  pr2.price = 91100; // atravessou também o SL original: nunca BE
  assert.equal((await m2.vip.monitorTrades(WED)).alerts, 3); // SL+espera+imagem encerrada
  assert.match(sends(m2.bot).at(-2).payload.text, /SL atingido/);
  assert.ok(!/Ganhámos/.test(photos(m2.bot).at(-1).payload.caption));
});

test('fonte indisponível não dispara TP/SL; recupera no ciclo seguinte', async () => {
  const priceRef = { price: 2650.5, fail: false };
  const { vip, bot } = makeVipWithPrice(priceRef);
  await vip.publishDue(WED);
  priceRef.price = 2690; priceRef.fail = true;
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(sends(bot).length, 1); // só a abertura
  priceRef.fail = false;
  assert.equal((await vip.monitorTrades(WED)).alerts, 5); // TP1+TP2+TP3+espera+imagem encerrada
});

test('ouro fechado ao fim de semana não dispara; BTC 24/7 dispara', async () => {
  assert.equal(isGoldMarketOpen(new Date('2026-12-19T12:00:00Z')), false); // sábado
  assert.equal(isGoldMarketOpen(new Date('2026-12-16T12:00:00Z')), true);  // quarta
  assert.equal(isGoldMarketOpen(new Date('2026-12-20T12:00:00Z')), false); // domingo de manhã NY
  assert.equal(isGoldMarketOpen(new Date('2026-12-20T23:00:00Z')), true);  // domingo à noite NY

  const priceRef = { price: 2650.5 };
  const { vip, bot } = makeVipWithPrice(priceRef);
  await vip.publishDue(WED);
  priceRef.price = 2690;
  const sat = new Date('2026-12-19T12:00:00Z');
  assert.equal((await vip.monitorTrades(sat)).alerts, 0);
  assert.equal(sends(bot).length, 1);
  assert.equal((await vip.monitorTrades(WED)).alerts, 5); // reabre e avisa + imagem encerrada
});

test('sem canal/token a monitorização fica desligada sem chamar a API', async () => {
  const { vip, bot } = makeVipWithPrice({ price: 2690 }, { channelId: '' });
  assert.equal((await vip.monitorTrades(WED)).skipped, 'disabled');
  assert.equal(bot.calls.length, 0);
});

test('formatTpAlert referencia a operação e não promete lucro', () => {
  const text = formatTpAlert(
    { asset: 'XAUUSD', timeframe: '30m', direction: 'BUY', entry: 2650.5, tp1: 2660.9 }, 1, 2661);
  assert.match(text, /TP1 atingido/);
  assert.match(text, /Entry 2650\.50/);
  assert.ok(!/lucro garantido|garantia de lucro/i.test(text));
});

test('BTC ao sábado dispara TP (24/7)', async () => {
  const btc = { ...fakeSignal('BTCUSD-30m-2-BUY'), asset: 'BTCUSD', direction: 'BUY',
    entry: 90000, stopLoss: 89000, takeProfit1: 91000, takeProfit2: 92000, takeProfit3: 93000 };
  const pr = { price: 90000 };
  const { vip, bot } = makeVipWithPrice(pr, { getSignal: async () => btc });
  await vip.publishDue(WED);
  pr.price = 91050;
  assert.equal((await vip.monitorTrades(new Date('2026-12-19T12:00:00Z'))).alerts, 1);
  assert.match(sends(bot).at(-1).payload.text, /TP1 atingido/);
});

// ---- Foto do gráfico real (abertura + fecho) ----
function chartCandles(start = 2650, drift = 0.35) {
  const cs = [];
  let p = start;
  const t0 = Date.UTC(2026, 11, 16, 8, 0);
  for (let i = 0; i < 80; i++) {
    const o = p;
    p = o + drift + Math.sin(i / 4) * 0.4;
    cs.push({ t: t0 + i * 900000, o, h: Math.max(o, p) + 0.5,
              l: Math.min(o, p) - 0.5, c: p });
  }
  return cs;
}
const monitorCandle = (price, anchor=2650.5) => [{ t:WED.getTime(), o:anchor,
  h:Math.max(price,anchor), l:Math.min(price,anchor), c:price }];
const photos = (bot) => bot.calls.filter((c) => c.method === 'sendPhoto');

test('foto do gráfico real na abertura e no fecho TP3, uma vez cada, com reply', async () => {
  const priceRef = { price: 2650.5 };
  const signal = { ...fakeSignal(), candles: chartCandles(),
                   createdAt: WED.toISOString() };
  const { vip, bot, q } = makeVipWithPrice(priceRef, {
    getSignal: async () => signal,
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(priceRef.price) : chartCandles(2650, 0.45), source: 'Binance pública (XAUUSDT)' }),
  });
  const pub = await vip.publishDue(WED);
  assert.equal(pub.posted, true);
  assert.equal(pub.chartPosted, true);
  assert.equal(photos(bot).length, 1);
  const opening = photos(bot)[0].payload;
  assert.equal(Number(opening.chat_id), Number(CHANNEL_ID));
  assert.equal(Number(opening.reply_to_message_id), 1); // reply à operação
  assert.match(opening.caption, /XAU\/USD · 30m · 🟢 BUY/); // legenda curta
  assert.ok(!/COMPLETO/.test(opening.caption), 'abertura sem COMPLETO');
  assert.match(opening.caption, /Entry <b>2650\.50<\/b>/);
  assert.match(opening.caption, /TP1 <b>2660\.90<\/b>/);
  assert.match(opening.caption, /TP2 <b>2671\.30<\/b>/);
  assert.match(opening.caption, /TP3 <b>2681\.70<\/b>/);
  assert.match(opening.caption, /SL <b>2640\.10<\/b>/);
  assert.match(opening.caption, /Sem garantia de lucro/);
  assert.equal(opening.photo.type, 'image/png');
  assert.ok(opening.photo.size > 5000);
  const pngHead = Buffer.from(await opening.photo.blob.arrayBuffer()).subarray(0, 8);
  assert.deepEqual([...pngHead], [137, 80, 78, 71, 13, 10, 26, 10]);

  priceRef.price = 2690; // salto para lá do TP3
  assert.equal((await vip.monitorTrades(WED)).alerts, 6); // TP1+TP2+TP3+espera+foto COMPLETO+imagem encerrada
  assert.equal(photos(bot).length, 3); // abertura + COMPLETO + encerrada
  const closing = photos(bot)[1].payload;
  assert.match(closing.caption, /Gráfico real do fecho \(✅ TP3\)/);
  assert.match(closing.caption, /COMPLETO/);
  assert.match(closing.caption, /zona verde até ao TP3/);
  assert.match(closing.caption, /Velas reais: Binance pública/);
  assert.equal(Number(closing.reply_to_message_id), 1);
  assert.equal((await q('SELECT chart_sent FROM telegram_vip_trades'))[0].chart_sent, 1);
  const resultImg = photos(bot)[2].payload;
  assert.match(resultImg.caption, /Operação encerrada.*Ganhámos/);
  assert.match(resultImg.caption, /Fecho <b>2681\.70<\/b>/);
  assert.match(resultImg.caption, /Resultado: <b>\+2\.00R<\/b>/);
  assert.equal(Number(resultImg.reply_to_message_id), 1);
  assert.equal((await q('SELECT result_image_sent FROM telegram_vip_trades'))[0].result_image_sent, 1);

  // Reinício/monitor outra vez: fotos do fecho não duplicam.
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 3);
});

test('foto do fecho SL: fonte de velas falha, tenta no ciclo seguinte sem duplicar avisos', async () => {
  const priceRef = { price: 2650.5 };
  let candlesFail = false;
  const { vip, bot, q } = makeVipWithPrice(priceRef, {
    getCandles: async (asset,tf,src,opts) => {
      if (candlesFail) throw new Error('Fonte de mercado indisponível');
      return { candles: opts?.purpose==='monitor' ? monitorCandle(priceRef.price) : chartCandles(), source: 'mock' };
    },
  });
  await vip.publishDue(WED);
  assert.equal(photos(bot).length, 1); // abertura

  candlesFail = true;
  priceRef.price = 2639; // preço pontual além do SL, sem velas: não credita nada
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 1);
  let row = (await q('SELECT status,chart_sent,result_image_sent FROM telegram_vip_trades'))[0];
  assert.equal(row.status, 'ACTIVE');

  candlesFail = false; // vela real tocou o SL: fecha uma vez, com foto+resultado
  assert.equal((await vip.monitorTrades(WED)).alerts, 4);
  assert.equal(photos(bot).length, 3);
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho \(🛑 SL\)/);
  assert.match(photos(bot)[1].payload.caption, /COMPLETO/);
  assert.match(photos(bot)[2].payload.caption, /Operação encerrada.*Perdemos/);
  row = (await q('SELECT status,chart_sent,result_image_sent FROM telegram_vip_trades'))[0];
  assert.equal(row.status, 'CLOSED');
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 3);
});

test('operação antiga ainda ativa (chart_sent=1 herdado) recebe foto do fecho', async () => {
  // Operações abertas antes de as fotos existirem ficaram com chart_sent=1
  // (DEFAULT da coluna nova) e fechavam sem foto. Ao arrancar, uma operação
  // ainda ativa tem de voltar a chart_sent=0.
  const q = memoryQ();
  const bot = mockBotApi();
  const priceRef = { price: 2650.5 };
  const opts = {
    q, token: 'token-de-teste', channelId: CHANNEL_ID,
    fetchImpl: bot.fetchImpl, logger: quiet, sleep: async () => {},
    getSignal: async () => ({ ...fakeSignal(), candles: chartCandles() }),
    getPrice: async () => ({ price: priceRef.price, source: 'mock' }),
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(priceRef.price) : chartCandles(), source: 'mock' }),
  };
  const vip1 = createTelegramVip(opts);
  await vip1.publishDue(WED);
  await q('UPDATE telegram_vip_trades SET chart_sent=1'); // estado antigo
  const vip2 = createTelegramVip(opts); // reinício com a correção
  priceRef.price = 2690; // TP3
  assert.equal((await vip2.monitorTrades(WED)).alerts, 6); // TP1+TP2+TP3+espera+foto COMPLETO+imagem encerrada
  assert.equal(photos(bot).length, 3); // abertura + COMPLETO + encerrada
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho/);
});

test('TELEGRAM_VIP_CHART desligado: sem fotos, avisos iguais', async () => {
  const priceRef = { price: 2650.5 };
  const { vip, bot } = makeVipWithPrice(priceRef, {
    chartEnabled: false,
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(priceRef.price) : chartCandles(), source: 'mock' }),
  });
  await vip.publishDue(WED);
  priceRef.price = 2690;
  assert.equal((await vip.monitorTrades(WED)).alerts, 4); // TP1+TP2+TP3+espera
  assert.equal(photos(bot).length, 0);
});

test('BTC publica à noite (24h) e o limite de 15/dia no total é respeitado', async () => {
  const asked = [];
  let n = 0;
  const q = memoryQ();
  const { vip, bot } = makeVip({
    q,
    getSignal: async (asset, timeframe) => {
      asked.push(`${asset} ${timeframe}`);
      return { ...fakeSignal(`SIG-${++n}`), asset, timeframe };
    },
  });
  // Madrugada: slot BTC publica, numerado dentro do limite do dia.
  const dawn = await vip.publishDue(new Date('2026-12-17T02:05:00Z'));
  assert.equal(dawn.posted, true);
  assert.equal(asked.at(-1), 'BTCUSD 30m'); // 02:00, rotação com 30m
  assert.match(sends(bot).at(-1).payload.text, /sinal 1\/15/);
  assert.match(sends(bot).at(-1).payload.text, /BTC\/USD/);

  // Dia seguinte cheio: dois ativos por janela diurna até bater o teto
  // de 15 publicados (08:00–14:00 = 14, às 15:00 sai o 15.º e a outra
  // tentativa já fica no limite); depois já não sai mais nesse dia.
  for (let h = 8; h <= 22; h++) {
    const r = await vip.publishDue(new Date(`2026-12-18T${String(h).padStart(2, '0')}:05:00Z`));
    if (h <= 15) assert.equal(r.posted, true, `janela ${h}:00`);
    else assert.equal(r.skipped, 'daily-limit', `janela ${h}:00`);
    // Operações anteriores fecham entretanto (teto de abertas é
    // separado do limite de 15 publicações/dia).
    await q("UPDATE telegram_vip_trades SET status='CLOSED', closed_at='2026-12-18T00:00:00.000Z'");
  }
  assert.match(sends(bot).at(-1).payload.text, /sinal 15\/15/);
  const over = await vip.publishDue(new Date('2026-12-18T23:05:00Z'));
  assert.equal(over.skipped, 'daily-limit');
  assert.equal(sends(bot).length, 16); // 1 da madrugada + 15 do dia
});


test('sem filtro qualidade: nível colado/checklist fraco não travam padrão confirmado', () => {
  const base = fakeSignal();
  const withInd = (extra) => ({ ...base,
    indicators: { ...base.indicators, ...extra },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 } });
  assert.equal(assessVipMoment(withInd({
    adx: 30, regime: 'tendência', roomToResistanceAtr: 1.2,
    volumeReliable: true, volumeRatio: 1.1, supertrend: 'bullish',
  })).ok, true);
  assert.equal(assessVipMoment(withInd({ roomToResistanceAtr: 0.1 })).ok, true);
  assert.equal(assessVipMoment(withInd({ regime: 'lateral', adx: 10 })).ok, true);
  // Volume/MFI já não vetam, nem no BTC.
  assert.equal(assessVipMoment(withInd({
    volumeReliable: true, volumeRatio: 0.1 })).ok, true);
  assert.equal(assessVipMoment({ ...withInd({
    volumeReliable: true, volumeRatio: 0.1, mfi: 95 }), asset: 'BTCUSD' }).ok, true);
  assert.equal(assessVipMoment({ ...withInd({}),
    checklistSummary: { favorable: 3, against: 2, neutral: 1 } }).ok, true);
  assert.equal(assessVipMoment({ ...withInd({}),
    checklistSummary: { favorable: 2, against: 3, neutral: 1 } }).ok, true);
});

test('5.0: exposição global, circuit breaker e journal', () => {
  const sig = fakeSignal();
  const active = Array.from({ length: 6 }, (_, i) => ({
    asset: i % 2 ? 'BTCUSD' : 'XAUUSD', direction: 'BUY' }));
  assert.equal(assessGlobalExposure(sig, active).ok, false);
  const at = new Date('2026-12-17T12:00:00Z');
  const sl = (h) => ({ outcome: 'SL', sl_hit: 1, tp1_hit: 0,
    closed_at: new Date(at.getTime() - h * 3600e3).toISOString() });
  assert.equal(assessRiskCooldown({ confidenceScore: 70 }, [sl(1)], at).ok, true,
    'uma perda não bloqueia');
  assert.equal(assessRiskCooldown({ confidenceScore: 70 }, [sl(1), sl(2)], at).ok, true,
    'sem filtro qualidade: 2 SL já não sobem fasquia');
  assert.equal(assessRiskCooldown({ confidenceScore: 90 },
    [sl(1), sl(2), sl(3)], at).ok, false, '3 SL seguidos = pausa');
  assert.equal(assessRiskCooldown({ confidenceScore: 90 }, [], at, -3).ok, false);
  const stats = tradeStats([
    { status: 'CLOSED', outcome: 'TP3', result_r: 2 },
    { status: 'CLOSED', outcome: 'SL', result_r: -1 },
    { status: 'CLOSED', outcome: 'BE', result_r: 0.33 },
  ]);
  assert.equal(stats.closed, 3);
  assert.equal(stats.avgResultR, 0.44);
});

test('5.0: TP1 move stop para breakeven e fecha BE, sem duplicar', async () => {
  let price = 2661; // acima do TP1 (2660.9)
  const { vip, bot } = makeVip({
    getPrice: async () => ({ price }),
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(price) : chartCandles(), source: 'mock' }),
  });
  await vip.publishDue(WED);
  assert.equal(photos(bot).length, 1); // foto de abertura
  assert.equal((await vip.monitorTrades(WED)).alerts, 1); // TP1
  assert.match(sends(bot).at(-1).payload.text, /breakeven/i);
  price = 2650; // volta à entrada (2650.5)
  assert.equal((await vip.monitorTrades(WED)).alerts, 4); // BE + espera + foto COMPLETO + imagem encerrada
  assert.match(sends(bot).at(-2).payload.text, /Breakeven atingido/);
  assert.match(sends(bot).at(-1).payload.text, /Breakeven/);
  assert.equal(photos(bot).length, 3);
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho \(🛡️ Breakeven\)/);
  assert.match(photos(bot)[1].payload.caption, /COMPLETO/);
  // R positivo da parcial TP1: ganhámos, com o resto em breakeven explicado.
  assert.match(photos(bot)[2].payload.caption, /Operação encerrada.*Ganhámos/);
  assert.match(photos(bot)[2].payload.caption, /resto fechou no breakeven/);
  assert.match(photos(bot)[2].payload.caption, /Resultado: <b>\+0\.33R<\/b>/);
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 3);
  const stats = await vip.getStats();
  assert.equal(stats.BE, 1);
  assert.equal(stats.avgResultR, 0.33);
});

test('5.0: TP2 protege stop no TP1 e fecha TRAIL', async () => {
  let price = 2672; // acima do TP2 (2671.3), abaixo do TP3
  const { vip, bot } = makeVip({ getPrice: async () => ({ price }) });
  await vip.publishDue(WED);
  assert.equal((await vip.monitorTrades(WED)).alerts, 2); // TP1+TP2
  assert.match(sends(bot).at(-1).payload.text, /stop protegido no TP1/i);
  price = 2660; // volta abaixo do TP1 (2660.9)
  assert.equal((await vip.monitorTrades(WED)).alerts, 3); // TRAIL + espera + imagem encerrada
  assert.match(sends(bot).at(-2).payload.text, /Stop protegido atingido/);
  assert.match(photos(bot).at(-1).payload.caption, /Operação encerrada.*Ganhámos/);
  assert.match(photos(bot).at(-1).payload.caption, /TP atingidos: <b>TP1 \+ TP2<\/b>/);
  assert.match(photos(bot).at(-1).payload.caption, /Resultado: <b>\+1\.33R<\/b>/);
  const stats = await vip.getStats();
  assert.equal(stats.TRAIL, 1);
  assert.equal(stats.avgResultR, 1.33);
});

test('5.0: blackout de notícia USD retém sem reclamar o horário', async () => {
  const { vip, bot } = makeVip({
    getBlackout: async () => ({ blocked: true,
      reason: 'blackout de notícia USD alto impacto: CPI',
      event: { title: 'CPI' } }),
  });
  const r = await vip.publishDue(WED);
  assert.equal(r.skipped, 'news-blackout');
  assert.equal(sends(bot).length, 0);
});

test('sem filtro qualidade: timeframe maior não trava padrão confirmado', () => {
  assert.equal(VIP_HTF_STRONG_SCORE, 40);
  const base = fakeSignal('SIG-CAL');
  const htf = (score, trend = 'bearish') =>
    ({ timeframe: '4h', trend, direction: trend === 'bearish' ? 'SELL' : 'BUY', score });

  // 07:00 BTC BUY: 4h contra forte (score -64) continua retido.
  const h0700 = { ...base, asset: 'BTCUSD', higherTimeframe: htf(-64) };
  assert.equal(assessVipMoment(h0700).ok, true);

  // 08:00 XAU BUY conf. 88: 4h contra fraco (-16) + volume PAXG 0.03× passa.
  const h0800 = { ...base, confidenceScore: 88, score: 75,
    indicators: { ...base.indicators, volumeReliable: true, volumeRatio: 0.03 },
    higherTimeframe: htf(-16) };
  assert.equal(assessVipMoment(h0800).ok, true);
  // Mensagem de abertura curta: sem detalhe técnico (fica no site/Admin).
  const msg = formatVipSignal(h0800, { time: '08:00', signalNumber: 3 });
  assert.match(msg, /Confiança técnica: <b>88\/100<\/b>/);
  assert.doesNotMatch(msg, /Timeframe maior|contra fraco/);

  // 09:30 BTC BUY conf. 80: 4h contra fraco (-26) passa nesta trava.
  const h0930 = { ...base, asset: 'BTCUSD', higherTimeframe: htf(-26) };
  assert.equal(assessVipMoment(h0930).ok, true);

  // HTF contra fraco exige confiança >= 75: conf. 70 retém, 75 passa.
  const weakConf = { ...base, confidenceScore: 70, score: 40,
    higherTimeframe: htf(-16) };
  assert.equal(assessVipMoment(weakConf).ok, true);
  assert.equal(assessVipMoment({ ...weakConf, confidenceScore: 75, score: 50 }).ok, true);

  // Fronteiras: -39 passa; -40 trava mesmo com conf. 90.
  assert.equal(assessVipMoment({ ...base, confidenceScore: 75, score: 50,
    higherTimeframe: htf(-39) }).ok, true);
  assert.equal(assessVipMoment({ ...base, confidenceScore: 90, score: 80,
    higherTimeframe: htf(-40) }).ok, true);
  assert.equal(assessVipMoment({ ...base,
    higherTimeframe: { timeframe: '4h', trend: 'bearish' } }).ok, true);

  // Espelho SELL: 4h bullish fraco passa com conf. forte, forte trava.
  const sell = { ...base, direction: 'SELL', score: -60,
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 },
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 42,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL', entryTrigger: 'reteste confirmado' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal'] };
  assert.equal(assessVipMoment({ ...sell,
    higherTimeframe: htf(20, 'bullish') }).ok, true);
  assert.equal(assessVipMoment({ ...sell,
    higherTimeframe: htf(55, 'bullish') }).ok, true);

  // Regressão do bug das 11:00: BOS bullish + Order Block bearish nas
  // razões NÃO é estrutura contra (só campos estruturados contam).
  const bosOb = { ...base,
    indicators: { ...base.indicators,
      structure: 'Mista / transição (possível CHOCH a vigiar)',
      bos: 'bullish', orderBlock: 'bearish', fvg: 'bullish' },
    reasons: [...base.reasons, 'Break of Structure (BOS) bullish',
              'Order Block bearish recente'] };
  assert.equal(assessVipMoment(bosOb).ok, true);
  const bosObSell = { ...sell,
    indicators: { ...sell.indicators,
      structure: 'Mista / transição (possível CHOCH a vigiar)',
      bos: 'bearish', orderBlock: 'bullish', fvg: 'bearish' },
    higherTimeframe: htf(-50),
    reasons: [...sell.reasons, 'Break of Structure (BOS) bearish',
              'Order Block bullish recente'] };
  assert.equal(assessVipMoment(bosObSell).ok, true);
  // Estrutura contra é informação; padrão confirmado abre.
  const realAgainst = { ...base,
    checklist: { ...base.checklist, structure: 'bearish' },
    checklistSummary: { favorable: 3, against: 1, neutral: 2 },
    indicators: { ...base.indicators, structure: 'Bearish LH/LL', bos: null },
    reasons: [...base.reasons, 'Break of Structure (BOS) bullish'] };
  assert.equal(assessVipMoment(realAgainst).ok, true);

  // Volume/MFI não vetam em nenhum ativo.
  assert.equal(assessVipMoment({ ...base, asset: 'BTCUSD',
    indicators: { ...base.indicators, volumeReliable: true,
                  volumeRatio: 0.03, mfi: 90 } }).ok, true);
});

test('sem filtro qualidade: padrão confirmado abre nos casos 17/12', () => {
  const base = fakeSignal('SIG-HOJE');
  // 13:00 BTC 1h BUY conf. 86: só a EMA21 um fio abaixo da EMA50 — passa.
  const h1300 = { ...base, asset: 'BTCUSD', timeframe: '1h',
    confidenceScore: 86, score: 72,
    indicators: { ...base.indicators, ema9: 100, ema21: 99.9, ema50: 100 } };
  assert.equal(assessVipMoment(h1300).ok, true);
  // 14:00 XAU 30m conf. 56/score -12: fraco a sério, continua retido.
  const h1400 = { ...base, direction: 'SELL', confidenceScore: 56, score: -12,
    indicators: { ...base.indicators, rsi: 45, ema21DistanceAtr: -0.5,
      entryTrigger: null, patternDirection: 'bearish', pattern: 'bearish engulfing' } };
  assert.equal(assessVipMoment(h1400).ok, true); // candle confirmado manda
  // 07:00: HTF contra forte + resistência colada — retido.
  const h0700 = { ...base, asset: 'BTCUSD',
    indicators: { ...base.indicators, roomToResistanceAtr: 0.09 },
    higherTimeframe: { timeframe: '4h', trend: 'bearish', score: -64 } };
  assert.equal(assessVipMoment(h0700).ok, true);
  const h1100 = { ...base, asset: 'BTCUSD', timeframe: '1h',
    indicators: { ...base.indicators, roomToResistanceAtr: 0.1 } };
  assert.equal(assessVipMoment(h1100).ok, true);
});

test('fonte do ouro: aviso PAXG na mensagem e na legenda; OKX sem aviso', () => {
  const paxg = formatVipSignal(
    { ...fakeSignal(), source: 'Kraken pública (PAXGUSD)' },
    { time: '14:00', signalNumber: 3 });
  assert.match(paxg, /fonte PAXG: níveis podem diferir ~20–25 do XAUUSD da corretora/);
  const okx = formatVipSignal(
    { ...fakeSignal(), source: 'OKX pública (XAU-USDT-SWAP)' },
    { time: '14:00', signalNumber: 3 });
  assert.doesNotMatch(okx, /Fonte:/); // mensagem curta sem fonte (só aviso PAXG)
  assert.ok(!/fonte PAXG/.test(okx));
  const trade = { asset: 'XAUUSD', timeframe: '30m', direction: 'SELL',
    entry: 3648.40, stop_loss: 3662.78, tp1: 3634.02, tp2: 3619.65, tp3: 3605.27 };
  assert.match(formatChartCaption(trade, 'OPEN', 3648.40, 'Kraken pública (PAXGUSD)'),
               /fonte PAXG: níveis podem diferir ~20–25/);
  assert.ok(!/fonte PAXG/.test(
    formatChartCaption(trade, 'OPEN', 3673.43, 'OKX pública (XAU-USDT-SWAP)')));
});

test('operação PAXG antiga não fecha com preço OKX; vigia na mesma fonte', async () => {
  const priceCalls = [];
  let price = 3673.43; // preço spot/OKX: fecharia o SELL PAXG por engano
  const signal = { ...fakeSignal('XAUUSD-30m-PAXG-SELL'), direction: 'SELL',
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 },
    score: -60, indicators: { ...fakeSignal().indicators, rsi: 45,
      ema50: 3660, macdHist: -1.2, ema21DistanceAtr: -0.5,
      structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish', score: -20 },
    entry: 3648.40, stopLoss: 3662.78, takeProfit1: 3634.02,
    takeProfit2: 3619.65, takeProfit3: 3605.27,
    source: 'Kraken pública (PAXGUSD)', candles: chartCandles(3648, -0.3) };
  const { vip, bot, q } = makeVipWithPrice({ price: 3648.40 }, {
    getSignal: async () => signal,
    getPrice: async (asset, preferredSource) => {
      priceCalls.push([asset, preferredSource]);
      return { price, source: 'Kraken pública (PAXGUSD)' };
    },
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(price,3648.40) : chartCandles(3648, -0.3),
                                source: 'Kraken pública (PAXGUSD)' }),
  });
  assert.equal((await vip.publishDue(WED)).posted, true);
  const row = (await q('SELECT source,status FROM telegram_vip_trades'))[0];
  assert.equal(row.source, 'Kraken pública (PAXGUSD)', 'fonte guardada na operação');
  assert.match(sends(bot)[0].payload.text, /fonte PAXG: níveis podem diferir/);
  // Preço PAXG continua abaixo do SL: nada fecha, apesar de o spot estar acima.
  price = 3648.40;
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.deepEqual(priceCalls.at(-1), ['XAUUSD', 'Kraken pública (PAXGUSD)']);
  // Só fecha quando o próprio PAXG bate o SL, com aviso na mensagem.
  price = 3663;
  assert.ok((await vip.monitorTrades(WED)).alerts >= 2);
  assert.ok(sends(bot).some((c) => /SL atingido/.test(c.payload.text) &&
                                   /fonte PAXG/.test(c.payload.text)));
});

test('imagem OPERAÇÃO ENCERRADA: legenda honesta win/loss/breakeven e aviso PAXG', () => {
  const trade = { asset: 'XAUUSD', timeframe: '30m', direction: 'SELL',
    entry: 3648.40, stop_loss: 3662.78, tp1: 3634.02, tp2: 3619.65, tp3: 3605.27,
    source: 'Kraken pública (PAXGUSD)' };
  const loss = formatClosedResultCaption(trade, 'SL', 3663, -1);
  assert.match(loss, /Operação encerrada.*Perdemos/);
  assert.match(loss, /Não atingiu TP1 e fechou no SL/);
  assert.match(loss, /Fecho <b>3663\.00<\/b>/);
  assert.match(loss, /Resultado: <b>-1\.00R<\/b>/);
  assert.match(loss, /fonte PAXG: níveis podem diferir ~20–25/);
  assert.ok(!/lucro garantido|ganhámos/i.test(loss));
  const be = formatClosedResultCaption({ ...trade, tp1_hit: 1 }, 'BE', 3648.40, 0);
  assert.match(be, /Operação encerrada.*Breakeven/);
  assert.match(be, /Resultado: <b>0\.00R<\/b>/);
  const win = formatClosedResultCaption(
    { ...trade, tp1_hit: 1, tp2_hit: 1, tp3_hit: 1, source: 'OKX pública (XAU-USDT-SWAP)' },
    'TP3', 3605, 2);
  assert.match(win, /Operação encerrada.*Ganhámos/);
  assert.ok(!/fonte PAXG/.test(win));
});

test('imagem OPERAÇÃO ENCERRADA: envio falha, retry no ciclo seguinte sem duplicar', async () => {
  const q = memoryQ();
  const bot = mockBotApi();
  let failResultOnce = true;
  const fetchImpl = async (url, opts = {}) => {
    const method = String(url).split('/').at(-1);
    if (method === 'sendPhoto' && opts.body instanceof FormData) {
      const caption = String(opts.body.get('caption') || '');
      if (failResultOnce && /Operação encerrada/.test(caption)) {
        failResultOnce = false;
        return { ok: false, status: 500,
                 json: async () => ({ ok: false, error_code: 500,
                                      description: 'falha temporária' }) };
      }
    }
    return bot.fetchImpl(url, opts);
  };
  let price = 2650.5;
  const vip = createTelegramVip({
    q, token: 'token-de-teste', channelId: CHANNEL_ID,
    fetchImpl, logger: quiet, sleep: async () => {},
    getSignal: async () => ({ ...fakeSignal(), candles: chartCandles() }),
    getPrice: async () => ({ price, source: 'mock' }),
    getCandles: async (asset,tf,src,opts) => ({ candles: opts?.purpose==='monitor' ? monitorCandle(price) : chartCandles(), source: 'mock' }),
  });
  await vip.publishDue(WED);
  price = 2639; // SL: foto COMPLETO sai, imagem encerrada falha 1 vez
  assert.equal((await vip.monitorTrades(WED)).alerts, 3); // SL+espera+COMPLETO
  let row = (await q('SELECT chart_sent,result_image_sent FROM telegram_vip_trades'))[0];
  assert.equal(row.chart_sent, 1);
  assert.equal(row.result_image_sent, 0, 'reclamação libertada para retry');
  assert.equal(photos(bot).filter((c) => /Operação encerrada/.test(c.payload.caption)).length, 0);

  assert.equal((await vip.monitorTrades(WED)).alerts, 1); // só a imagem encerrada
  row = (await q('SELECT chart_sent,result_image_sent FROM telegram_vip_trades'))[0];
  assert.equal(row.result_image_sent, 1);
  const resultPhotos = photos(bot).filter((c) => /Operação encerrada/.test(c.payload.caption));
  assert.equal(resultPhotos.length, 1);
  assert.match(resultPhotos[0].payload.caption, /Perdemos/);
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).filter((c) => /Operação encerrada/.test(c.payload.caption)).length, 1);
});

test('sem filtro qualidade: esticado abre com padrão; exposição 2/1 retém', () => {
  const base = fakeSignal('SIG-QUALIDADE');
  assert.equal(VIP_MAX_ACTIVE_TRADES, 2);
  assert.equal(VIP_MAX_ACTIVE_SAME_DIRECTION, 2);
  assert.equal(VIP_MAX_ACTIVE_PER_ASSET, 1);
  const stretched93 = { ...base, confidenceScore: 93, score: 86,
    indicators: { ...base.indicators, ema21DistanceAtr: 3.7 } };
  assert.equal(assessVipMoment(stretched93).ok, true);
  const aligned86 = { ...base, confidenceScore: 86, score: 72,
    indicators: { ...base.indicators, ema21DistanceAtr: 1.4 } };
  assert.equal(assessVipMoment(aligned86).ok, true);
  assert.equal(assessGlobalExposure(base, [{asset:'BTCUSD',direction:'SELL'}]).ok, true);
  const held = assessGlobalExposure(base, [
    {asset:'BTCUSD',direction:'SELL'},{asset:'XAUUSD',direction:'SELL'}]);
  assert.equal(held.ok, false);
  assert.match(held.reasons.join(';'), /2 operações abertas \(máximo 2\)/);
  assert.match(held.reasons.join(';'), /1 operações abertas em XAUUSD \(máximo 1 por ativo\)/);
});

test('VIP respeita rompimento: fraco sozinho não confirma; forte abre', () => {
  const base = fakeSignal('SIG-BREAKOUT');
  const weak = { ...base, indicators: { ...base.indicators, entryTrigger: null,
    breakoutQuality: 'weak', breakoutDirection: 'bullish',
    breakoutReasons: ['corpo pequeno (20% do range)'] } };
  assert.equal(assessVipMoment(weak).ok, false);
  assert.match(assessVipMoment(weak).reasons.join(';'), /rompimento fraco.*não entrar/);
  // Fraco no sentido contrário não trava esta entrada.
  const weakOpposite = { ...base, indicators: { ...base.indicators,
    breakoutQuality: 'weak', breakoutDirection: 'bearish' } };
  assert.equal(assessVipMoment(weakOpposite).ok, true);
  for (const q of ['strong', 'moderate', 'none']) {
    const sig = { ...base, indicators: { ...base.indicators,
      breakoutQuality: q, breakoutDirection: 'bullish', breakoutBodyRatio: 0.7 } };
    assert.equal(assessVipMoment(sig).ok, true, q);
  }
  // SELL com rompimento fraco para baixo também retém.
  const sellWeak = { ...base, direction: 'SELL', score: -60,
    indicators: { ...base.indicators, entryTrigger: null, rsi: 42, macdHist: -1.2,
      ema21DistanceAtr: -0.85, structure: 'Bearish LH/LL',
      breakoutQuality: 'weak', breakoutDirection: 'bearish' },
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' },
    reasons: ['RSI 42'] };
  assert.equal(assessVipMoment(sellWeak).ok, false);
});

test('VIP: padrão de vela contra retém; a favor abre; doji sozinho não confirma', () => {
  const base = fakeSignal('SIG-PATTERN');
  for (const pattern of ['bearish engulfing', 'bearish pin bar']) {
    const sig = { ...base, indicators: { ...base.indicators, pattern } };
    assert.equal(assessVipMoment(sig).ok, false, pattern);
    assert.match(assessVipMoment(sig).reasons.join(';'), /padrão confirmado contra/);
  }
  const favor = { ...base, indicators: { ...base.indicators, pattern: 'bullish engulfing' } };
  assert.equal(assessVipMoment(favor).ok, true);
  const dojiCalm = { ...base, indicators: { ...base.indicators, pattern: 'doji' } };
  assert.equal(assessVipMoment(dojiCalm).ok, true); // doji sem esticamento não veta
  const dojiExhausted = { ...base, indicators: { ...base.indicators,
    pattern: 'doji', ema21DistanceAtr: 1.8 } };
  assert.equal(assessVipMoment(dojiExhausted).ok, true); // outro padrão confirmado a favor
  const dojiOnly = { ...base, indicators: { ...base.indicators,
    pattern: 'doji', entryTrigger: null } };
  assert.equal(assessVipMoment(dojiOnly).ok, false); // doji sozinho não confirma
});

test('mensagem VIP curta não mostra rompimento nem padrão', () => {
  const sig = { ...fakeSignal('SIG-BRK-MSG'), indicators: {
    ...fakeSignal().indicators, breakoutQuality: 'strong',
    breakoutDirection: 'bullish', breakoutBodyRatio: 0.72,
    pattern: 'bullish engulfing' } };
  const msg = formatVipSignal(sig, { time: '10:00', signalNumber: 1 });
  assert.doesNotMatch(msg, /Rompimento|padrão/);
  assert.match(msg, /Entry:/);
});

test('VIP: padrão contra retém mesmo moderado; forte contra retém; reteste/rejeição contra retém', () => {
  const base = fakeSignal('SIG-PATTERN2');
  const moderate = { ...base, indicators: { ...base.indicators,
    pattern: 'bearish hanging man', patternDirection: 'bearish',
    patternStrength: 'moderate' } };
  assert.equal(assessVipMoment(moderate).ok, false); // momento certo: não comprar em vela de venda
  const strong = { ...base, indicators: { ...base.indicators,
    pattern: 'bearish dark cloud cover', patternDirection: 'bearish',
    patternStrength: 'strong' } };
  assert.equal(assessVipMoment(strong).ok, false);
  assert.match(assessVipMoment(strong).reasons.join(';'), /padrão confirmado contra/);
  const retestAgainst = { ...base, indicators: { ...base.indicators,
    retestDirection: 'bearish' } };
  assert.equal(assessVipMoment(retestAgainst).ok, false);
  assert.match(assessVipMoment(retestAgainst).reasons.join(';'), /reteste confirmado/);
  const rejectionAgainst = { ...base, indicators: { ...base.indicators,
    rejectionDirection: 'bearish' } };
  assert.equal(assessVipMoment(rejectionAgainst).ok, false);
  const retestFavor = { ...base, indicators: { ...base.indicators,
    retestDirection: 'bullish', entryTrigger: 'pullback + reteste do nível rompido' } };
  assert.equal(assessVipMoment(retestFavor).ok, true);
});

test('green flags 3/3 no filtro; mensagem curta sem detalhe técnico', () => {
  const sig = { ...fakeSignal('SIG-GF'), indicators: {
    ...fakeSignal().indicators, breakoutQuality: 'strong', breakoutValid: true,
    breakoutDirection: 'bullish', breakoutBodyRatio: 0.8,
    pattern: 'bullish marubozu', patternDirection: 'bullish',
    patternStrength: 'strong', roomToResistanceAtr: 1.4,
    entryTrigger: 'confirmação de rompimento', stopLossBasis: 'estrutura',
    zoneFavor: 'bullish', liquidityAbove: 2700, liquidityBelow: 2600 } };
  const gf = greenFlagsFor(sig);
  assert.equal(gf.count, 3);
  assert.equal(assessVipMoment(sig).ok, true);
  const msg = formatVipSignal(sig, { time: '10:00', signalNumber: 1 });
  assert.doesNotMatch(msg, /Green flags|Gatilho|scale out|Zona de demanda|além da estrutura/);
  assert.match(msg, /TP1:.*TP2:.*TP3:/);
});

test('padrão gráfico confirmado contra retém; mensagem curta sem detalhe', () => {
  const against = { ...fakeSignal('SIG-CHART-AGAINST'), indicators: {
    ...fakeSignal().indicators, chartPattern: 'head-and-shoulders',
    chartPatternLabel: 'cabeça e ombros', chartPatternDirection: 'bearish',
    chartPatternConfirmed: true, chartPatternNeckline: 2640,
    chartPatternMeasuredTarget: 2620 } };
  const held = assessVipMoment(against);
  assert.equal(held.ok, false);
  assert.match(held.reasons.join(';'), /padrão gráfico confirmado/);
  const favor = { ...fakeSignal('SIG-CHART-FAVOR'), indicators: {
    ...fakeSignal().indicators, chartPattern: 'double-bottom',
    chartPatternLabel: 'fundo duplo', chartPatternDirection: 'bullish',
    chartPatternConfirmed: true, chartPatternRetest: true,
    chartPatternNeckline: 2640, chartPatternMeasuredTarget: 2680,
    entryTrigger: 'quebra + reteste da neckline (fundo duplo)',
    stopLossBasis: 'estrutura' } };
  assert.equal(assessVipMoment(favor).ok, true);
  const msg = formatVipSignal(favor, { time: '10:00', signalNumber: 1 });
  assert.doesNotMatch(msg, /Padrão gráfico|objetivo medido|além da estrutura/);
});

test('base confirmada/divergência no filtro; mensagem curta; base contra retém', () => {
  const sig = fakeSignal();
  sig.indicators = { ...sig.indicators,
    basePattern: 'flat-base', basePatternLabel: 'base flat (plana)',
    basePatternDirection: 'bullish', basePatternConfirmed: true,
    basePatternMeasuredTarget: 2670,
    divergence: 'bullish', divergenceType: 'hidden',
    divergenceLabel: 'divergência RSI escondida bullish',
    divergenceContext: ['preço em mínimo mais alto, RSI em mínimo mais baixo (continuação de alta)'] };
  const text = formatVipSignal(sig, { time: '08:00', signalNumber: 1 });
  assert.doesNotMatch(text, /Base:|divergência RSI/);
  const sell = { ...sig, direction: 'SELL', score: -60,
    indicators: { ...sig.indicators, rsi: 42, macdHist: -1.2,
                  ema21DistanceAtr: -0.85, structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' } };
  assert.match(assessVipMoment(sell).reasons.join(';'),
               /base\/fundo confirmado/);
});

test('Smart Money confirmado no filtro; mensagem curta; contra retém', () => {
  const sig = fakeSignal();
  sig.indicators = { ...sig.indicators,
    smartMoneyDirection: 'bullish', smartMoneyStatus: 'confirmed',
    smartMoneyLabel: 'Smart Money bullish confirmado (liquidity equal-lows grab → BOS → displacement → regresso a FVG → vela de confirmação)',
    fvgLow: 2600, fvgHigh: 2610, fvgStatus: 'mitigated',
    orderBlockLow: 2590, orderBlockHigh: 2600, orderBlockStatus: 'unmitigated',
    liquidityGrabType: 'equal-lows' };
  const text = formatVipSignal(sig, { time: '08:00', signalNumber: 1 });
  assert.doesNotMatch(text, /Smart Money|FVG|order block/);
  const sell = { ...sig, direction: 'SELL', score: -60,
    indicators: { ...sig.indicators, rsi: 42, macdHist: -1.2,
                  ema21DistanceAtr: -0.85, structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    checklist: { trend: 'bearish', momentum: 'bearish', volatility: 'bearish',
                 volume: 'neutral', levels: 'bearish', structure: 'bearish' } };
  assert.match(assessVipMoment(sell).reasons.join(';'),
               /Smart Money confirmado/);
  const forming = { ...sell, indicators: { ...sell.indicators,
    smartMoneyStatus: 'forming' } };
  assert.doesNotMatch(assessVipMoment(forming).reasons.join(';'),
                      /Smart Money confirmado/);
});

test('etiquetas BUY/SELL vêm só do journal real (sem repaint/inventar)', async () => {
  const q = memoryQ();
  const { vip } = makeVip({ q });
  assert.deepEqual(await vip.getJournalMarkers('XAUUSD', '30m'), []);
  await q(`INSERT INTO telegram_vip_trades(signal_id,day,slot,asset,timeframe,
             direction,entry,stop_loss,tp1,tp2,tp3,status,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ['sig-buy-1', '2026-12-23', 1, 'XAUUSD', '30m', 'BUY',
           2650.5, 2640.1, 2660.9, 2671.3, 2681.7, 'ACTIVE',
           '2026-12-23T10:00:00.000Z']);
  await q(`INSERT INTO telegram_vip_trades(signal_id,day,slot,asset,timeframe,
             direction,entry,stop_loss,tp1,tp2,tp3,status,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ['sig-btc-1', '2026-12-23', 2, 'BTCUSD', '30m', 'SELL',
           90000, 91000, 89000, 88000, 87000, 'CLOSED',
           '2026-12-23T11:00:00.000Z']);
  const gold = await vip.getJournalMarkers('XAUUSD', '30m');
  assert.equal(gold.length, 1);
  assert.equal(gold[0].direction, 'BUY');
  assert.equal(gold[0].at, '2026-12-23T10:00:00.000Z');
  // Outro ativo/timeframe não mistura etiquetas.
  assert.deepEqual(await vip.getJournalMarkers('XAUUSD', '1h'), []);
  const btc = await vip.getJournalMarkers('BTCUSD', '30m');
  assert.deepEqual(btc.map((m) => m.direction), ['SELL']);
});


test('regressão BTC SELL 45222: TP1 sem toque nas velas nunca vira BE/GANHAMOS', () => {
  const trade = { direction:'SELL', entry:45222.7, stop_loss:45639.8,
    active_stop:45222.7, breakeven_hit:1, tp1:44805.5, tp2:44388.4, tp3:43971.3,
    tp1_hit:0, tp2_hit:0, tp3_hit:0 };
  const t0 = Date.UTC(2026,11,23,10,0);
  const candles = [
    {t:t0,o:45222.7,h:45300,l:44950,c:45100}, // TP1 44805.5 NÃO tocou
    {t:t0+1800000,o:45100,h:47327.4,l:45000,c:47327.4}, // atravessa entry+SL original
  ];
  const path = simulateCandlePath(trade, candles, t0);
  assert.deepEqual(path.events, []);
  assert.equal(path.terminal.outcome, 'SL');
  assert.equal(path.terminal.triggerPrice, 45639.8);
  assert.equal(path.terminal.observedPrice, 47327.4);
});

test('sequência high/low: TP validado e BE só sem atravessar SL original', () => {
  const trade = { direction:'SELL', entry:45222.7, stop_loss:45639.8,
    active_stop:45639.8, tp1:44805.5, tp2:44388.4, tp3:43971.3,
    tp1_hit:0, tp2_hit:0, tp3_hit:0 };
  const t0 = Date.UTC(2026,11,23,10,0);
  const be = simulateCandlePath(trade, [
    {t:t0,o:45222.7,h:45300,l:44800,c:44900},
    {t:t0+1800000,o:44900,h:45230,l:44850,c:45225},
  ], t0);
  assert.deepEqual(be.events.map((e)=>e.level), [1]);
  assert.equal(be.terminal.outcome, 'BE');
  const ambiguous = simulateCandlePath(trade, [
    {t:t0,o:45222.7,h:45700,l:44800,c:45650},
  ], t0);
  assert.deepEqual(ambiguous.events, []); // mesma vela TP+SL: contra a operação
  assert.equal(ambiguous.terminal.outcome, 'SL');
});

test('qualidade/reversão: fecha com confirmação e contrário só depois do filtro', async () => {
  const buy = fakeSignal('SIG-REV-BUY');
  const sellStrong = { ...fakeSignal('SIG-REV-SELL'), direction:'SELL', score:-50,
    confidenceScore:75, entry:2645, stopLoss:2655, takeProfit1:2635,
    takeProfit2:2625, takeProfit3:2615,
    checklist:{trend:'bearish',momentum:'bearish',volatility:'bearish',volume:'neutral',levels:'bearish',structure:'bearish'},
    checklistSummary:{favorable:5,against:0,neutral:1},
    indicators:{ema9:2644,ema21:2648,ema50:2652,rsi:42,macdHist:-1,atr:6.5,
      ema21DistanceAtr:-0.5,structure:'Bearish LH/LL',choch:'bearish',
      entryTrigger:'CHoCH + vela de confirmação'},
    higherTimeframe:{timeframe:'4h',trend:'bearish'} };
  const trade = {asset:'XAUUSD',timeframe:'30m',direction:'BUY'};
  assert.equal(assessConfirmedReversal(trade, sellStrong).ok, true);
  assert.equal(assessConfirmedReversal(trade,
    {...sellStrong, indicators:{...sellStrong.indicators, choch:null}}).ok, false);
  let phase = 0;
  const {vip, bot} = makeVip({getSignal: async (asset,timeframe) => {
    if (phase === 0) return {...buy, asset, timeframe};
    return {...sellStrong, id:`SIG-REV-${asset}-${timeframe}`, asset, timeframe};
  }});
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
  phase = 1;
  const next = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(next.posted, true);
  const texts = bot.calls.filter(c=>c.method==='sendMessage').map(c=>c.payload.text);
  assert.ok(texts.some(t=>/Reversão confirmada/.test(t)));
  assert.ok(texts.some(t=>/SELL/.test(t) && /Entry:/.test(t)));
});

test('padrão zona+tendência confirmado abre sem filtro qualidade; contra/em formação retém', () => {
  const base = { ...fakeSignal('SIG-ZT'), confidenceScore: 68, score: 36,
    checklistSummary: { favorable: 4, against: 1, neutral: 1 },
    indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 55, macdHist: 0.4,
                  structure: 'Mista / transição (possível CHOCH a vigiar)',
                  zoneTrendlineConfirmed: true, zoneTrendlineDirection: 'bullish',
                  zoneTrendlineLabel: 'Procura + linha de tendência (Entry Long)' } };
  // Sem entryTrigger: o padrão confirmado é o gatilho/estrutura.
  assert.equal(assessVipMoment(base).ok, true);
  // Em formação não abre por si.
  const forming = { ...base, indicators: { ...base.indicators,
    zoneTrendlineConfirmed: false } };
  assert.equal(assessVipMoment(forming).ok, false);
  // Confirmado contra retém.
  const against = { ...base, indicators: { ...base.indicators,
    zoneTrendlineDirection: 'bearish' } };
  assert.equal(assessVipMoment(against).ok, false);
  // Confiança baixa já não retém padrão confirmado.
  assert.equal(assessVipMoment({ ...base, confidenceScore: 40, score: -20 }).ok, true);
});

test('resultados da semana só do journal real, sem inventar', () => {
  const at = new Date('2026-12-23T12:00:00Z'); // quarta-feira
  const trades = [
    { status: 'CLOSED', outcome: 'TP3', result_r: 2, closed_at: '2026-12-21T10:00:00Z' },
    { status: 'CLOSED', outcome: 'SL', result_r: -1, closed_at: '2026-12-23T10:00:00Z' },
    { status: 'CLOSED', outcome: 'BE', result_r: 0.33, closed_at: '2026-12-20T10:00:00Z' }, // domingo anterior
    { status: 'ACTIVE', result_r: 5, closed_at: '2026-12-23T10:00:00Z' },
    { status: 'CLOSED', outcome: 'SL', result_r: null, closed_at: '2026-12-22T10:00:00Z' },
  ];
  const week = weeklyTradeStats(trades, at);
  assert.equal(week.weekStart, '2026-12-21');
  assert.equal(week.weekEnd, '2026-12-27');
  assert.equal(week.closed, 3);
  assert.equal(week.wins, 1);
  assert.equal(week.losses, 1);
  assert.equal(week.withoutResult, 1);
  assert.equal(week.totalResultR, 1);
  const empty = weeklyTradeStats([], at);
  assert.equal(empty.closed, 0);
  assert.equal(empty.totalResultR, null);
  assert.match(empty.note, /sem operações fechadas registadas/);
});

test('sem filtro qualidade: BTC SELL padrão confirmado abre; sem padrão não abre', () => {
  const sell = { ...fakeSignal('BTC-SELL-PADRAO'), asset: 'BTCUSD', direction: 'SELL',
    confidenceScore: 55, score: 20,
    checklistSummary: { favorable: 2, against: 3, neutral: 1 },
    indicators: { rsi: 72, roomToSupportAtr: 0.1, ema21DistanceAtr: 3,
      zoneTrendlineConfirmed: true, zoneTrendlineDirection: 'bearish',
      zoneTrendlineLabel: 'Oferta + linha de tendência (Entry Short)' },
    higherTimeframe: { timeframe: '4h', trend: 'bullish', score: 60 } };
  assert.equal(assessVipMoment(sell).ok, true);
  const noPattern = { ...sell, confidenceScore: 95,
    indicators: { rsi: 45 } };
  assert.equal(assessVipMoment(noPattern).ok, false);
  assert.match(assessVipMoment(noPattern).reasons.join(';'), /sem padrão/);
});
