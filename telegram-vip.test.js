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
  createTelegramVip, parseVipChannelId, vipSlotFor, formatVipSignal, VIP_SLOTS,
  SLOT_WINDOW_MINUTES, assessVipMoment, assessActiveExposure,
  assessGlobalExposure, assessRiskCooldown, tradeStats,
  VIP_MIN_CONFIDENCE, VIP_DAILY_LIMIT, VIP_RSI_BUY_MAX, VIP_RSI_SELL_MIN,
  VIP_HTF_STRONG_SCORE, VIP_MIN_SCORE,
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
                structure: 'Bullish HH/HL' },
  higherTimeframe: { timeframe: '4h', trend: 'bullish' },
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

test('horários VIP: BTC 24h de hora a hora, ouro 08:00–22:00 dias úteis, limite 15/dia', () => {
  assert.equal(VIP_DAILY_LIMIT, 15);
  assert.equal(VIP_SLOTS.length, 24); // tentativas de hora a hora 24h
  assert.deepEqual(VIP_SLOTS.slice(0, 15).map((s) => s.time), [
    '08:00', '09:00', '10:00', '11:00', '12:00',
    '13:00', '14:00', '15:00', '16:00', '17:00',
    '18:00', '19:00', '20:00', '21:00', '22:00',
  ]);
  // Noite só BTC: 23:00–07:00.
  assert.deepEqual(VIP_SLOTS.slice(15).map((s) => s.time),
    ['23:00', '00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00']);
  assert.ok(VIP_SLOTS.slice(15).every((s) => s.asset === 'BTCUSD'));
  // Rotação diurna: ativos alternados (8 XAU + 7 BTC) e timeframes.
  assert.equal(VIP_SLOTS.slice(0, 15).filter((s) => s.asset === 'XAUUSD').length, 8);
  assert.equal(VIP_SLOTS.slice(0, 15).filter((s) => s.asset === 'BTCUSD').length, 7);
  assert.deepEqual(VIP_SLOTS.slice(0, 3).map((s) => `${s.asset} ${s.timeframe}`),
    ['XAUUSD 30m', 'BTCUSD 30m', 'XAUUSD 1h']);
  assert.deepEqual(VIP_SLOTS[14], { time: '22:00', asset: 'XAUUSD', timeframe: '4h' });
  // Sem 15m: rotação só 30m/1h/4h, mesmos horários e limite de 15/dia.
  // Dia 6× 30m + 5× 1h + 4× 4h; noite BTC 5× 30m + 3× 1h + 1× 4h.
  const countTf = (slots, tf) => slots.filter((s) => s.timeframe === tf).length;
  assert.equal(countTf(VIP_SLOTS, '15m'), 0);
  assert.ok(VIP_SLOTS.every((s) => ['30m', '1h', '4h'].includes(s.timeframe)));
  assert.equal(countTf(VIP_SLOTS.slice(0, 15), '30m'), 6);
  assert.equal(countTf(VIP_SLOTS.slice(0, 15), '1h'), 5);
  assert.equal(countTf(VIP_SLOTS.slice(0, 15), '4h'), 4);
  assert.equal(countTf(VIP_SLOTS.slice(15), '30m'), 5);
  assert.equal(countTf(VIP_SLOTS.slice(15), '1h'), 3);
  assert.equal(countTf(VIP_SLOTS.slice(15), '4h'), 1);
  assert.ok(VIP_SLOTS.some((s) => s.asset === 'XAUUSD' && s.timeframe === '30m'));
  assert.ok(VIP_SLOTS.some((s) => s.asset === 'BTCUSD' && s.timeframe === '30m'));
  assert.equal(SLOT_WINDOW_MINUTES, 55);
  assert.ok(SLOT_WINDOW_MINUTES < 60);
  // 16 dez 2026 = quarta, inverno em Lisboa (UTC+0).
  const s0 = vipSlotFor(new Date('2026-12-16T08:05:00Z'));
  assert.equal(s0.index, 0); assert.equal(s0.day, '2026-12-16');
  assert.equal(s0.asset, 'XAUUSD');
  assert.equal(vipSlotFor(new Date('2026-12-16T08:54:00Z')).index, 0);
  assert.equal(vipSlotFor(new Date('2026-12-16T08:55:00Z')), null); // pausa antes do seguinte
  assert.equal(vipSlotFor(new Date('2026-12-16T09:00:00Z')).index, 1);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:00:00Z')).index, 14);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:54:00Z')).index, 14);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:55:00Z')), null);
  // BTC à noite/madrugada.
  const night = vipSlotFor(new Date('2026-12-16T23:05:00Z'));
  assert.equal(night.index, 15); assert.equal(night.asset, 'BTCUSD');
  const dawn = vipSlotFor(new Date('2026-12-17T03:05:00Z'));
  assert.equal(dawn.asset, 'BTCUSD'); assert.equal(dawn.day, '2026-12-17');
  assert.equal(vipSlotFor(new Date('2026-12-17T07:54:00Z')).time, '07:00');
  assert.equal(vipSlotFor(new Date('2026-12-17T07:54:00Z')).asset, 'BTCUSD');
  // Fim de semana: horários do ouro passam a BTC (ouro fechado).
  const sat = vipSlotFor(new Date('2026-12-19T08:05:00Z')); // sábado
  assert.equal(sat.asset, 'BTCUSD'); assert.equal(sat.goldClosed, true);
  const sun = vipSlotFor(new Date('2026-12-20T22:05:00Z')); // domingo
  assert.equal(sun.asset, 'BTCUSD');
  // Sexta às 22:00 Lisboa = 17:00 Nova Iorque: ouro já fechou → BTC.
  assert.equal(vipSlotFor(new Date('2026-12-18T22:05:00Z')).asset, 'BTCUSD');
  // Segunda de manhã o ouro volta.
  assert.equal(vipSlotFor(new Date('2026-12-21T08:05:00Z')).asset, 'XAUUSD');
  // Verão (WEST, UTC+1): 07:05Z = 08:05 em Lisboa; 22:05Z = 23:05 (BTC).
  assert.equal(vipSlotFor(new Date('2026-07-16T07:05:00Z')).index, 0);
  assert.equal(vipSlotFor(new Date('2026-07-16T22:05:00Z')).asset, 'BTCUSD');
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
  const { vip, bot } = makeVip({ getSignal: async () => {
    const base = fakeSignal(`SIG-${++n}`); const off = (n - 1) * 40;
    return { ...base, entry: base.entry + off, stopLoss: base.stopLoss + off,
             takeProfit1: base.takeProfit1 + off,
             takeProfit2: base.takeProfit2 + off,
             takeProfit3: base.takeProfit3 + off };
  } });
  const first = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(first.posted, true);
  const again = await vip.publishDue(new Date('2026-12-16T08:40:00Z'));
  assert.equal(again.skipped, 'already-posted');
  const next = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(next.posted, true);

  const sends = bot.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, 2);
  for (const s of sends) {
    assert.equal(s.payload.chat_id, Number(CHANNEL_ID)); // privado, nunca o público
    assert.match(s.payload.text, /BLACK DIAMOND 5\.0 VIP/);
    assert.match(s.payload.text, /Entry/);
    assert.match(s.payload.text, /Stop Loss/);
    assert.match(s.payload.text, /TP1/);
    assert.match(s.payload.text, /não.*garantia de lucro|Não é garantia de lucro/i);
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

test('como no início: sinal fraco (confiança 53) fica retido sem reclamar o horário; bom no mesmo horário publica', async () => {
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
  assert.equal(sends.length, 1);
  assert.match(sends[0].payload.text, /Sinal decente/);
});

test('como no início: confiança 58/score 15 passa; EMA/checklist/estrutura não vetam', async () => {
  assert.equal(VIP_MIN_CONFIDENCE, 58);
  assert.equal(VIP_MIN_SCORE, 15);
  const moderate = { ...fakeSignal('SIG-MODERADO'), confidenceScore: 58, score: 15,
    indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 55, macdHist: 0.4,
                  structure: 'Mista / transição (possível CHOCH a vigiar)' } };
  assert.deepEqual(assessVipMoment(moderate), { ok: true, reasons: [] });
  // Estrutura a favor chega mesmo com MACD contra.
  const byStructure = { ...moderate, id: 'SIG-ESTRUTURA',
    indicators: { ...moderate.indicators, macdHist: -0.2, structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(byStructure).ok, true);
  const { vip } = makeVip({ getSignal: async () => moderate });
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
});

test('como no início: sem tendência EMA passa; RSI extremo ou sem confiança não', async () => {
  const noTrend = { ...fakeSignal('SIG-SEM-TENDENCIA'), confidenceScore: 90, score: 80,
    indicators: { ema9: 2630, ema21: 2645, ema50: 2655, rsi: 58, macdHist: 1.2,
                  structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(noTrend).ok, true); // EMA já não veta
  const rsiExtreme = { ...fakeSignal('SIG-RSI-EXTREMO'),
    indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 82, macdHist: 1.2,
                  structure: 'Bullish HH/HL' } };
  assert.equal(assessVipMoment(rsiExtreme).ok, false);
  const noConf = { ...fakeSignal('SIG-SEM-CONFIANCA') };
  delete noConf.confidenceScore;
  assert.equal(assessVipMoment(noConf).ok, false);
  for (const signal of [rsiExtreme, noConf]) {
    const { vip, bot } = makeVip({ getSignal: async () => signal });
    assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).skipped,
      'not-right-moment');
    assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  }
  // Fallback pelas razões técnicas (sem indicadores numéricos).
  const fromReasons = { ...fakeSignal('SIG-RAZOES'), indicators: {} };
  assert.equal(assessVipMoment(fromReasons).ok, true);
});

test('profissional: BUY com RSI 72.1 fica retido; após pullback (RSI 68) publica na mesma janela', async () => {
  assert.equal(VIP_RSI_BUY_MAX, 70);
  assert.equal(VIP_RSI_SELL_MIN, 30);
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
  assert.match(held.reasons.join(';'), /RSI 72\.1 acima de 70/);
  let signal = late;
  const { vip, bot } = makeVip({ getSignal: async () => signal });
  const r1 = await vip.publishDue(new Date('2026-12-17T05:05:00Z'));
  assert.equal(r1.skipped, 'not-right-moment');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  // Pullback dentro da janela: RSI arrefece para 68 e publica no mesmo slot.
  signal = { ...late, id: 'BTCUSD-30m-0520-BUY',
             indicators: { ...late.indicators, rsi: 68 } };
  assert.equal(assessVipMoment(signal).ok, true);
  const r2 = await vip.publishDue(new Date('2026-12-17T05:20:00Z'));
  assert.equal(r2.posted, true);
  // Limites simétricos: BUY RSI 70 passa, SELL RSI 30 passa, SELL 29 não.
  const buy70 = { ...fakeSignal('SIG-BUY70'),
    indicators: { ...fakeSignal().indicators, rsi: 70 } };
  assert.equal(assessVipMoment(buy70).ok, true);
  const sellBase = { ...fakeSignal('SIG-SELL'), direction: 'SELL',
    entry: 2650.5, stopLoss: 2660.9, takeProfit1: 2640.1,
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 30,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    score: -60, confidenceScore: 80,
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal',
              'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  assert.equal(assessVipMoment(sellBase).ok, true);
  const sell29 = { ...sellBase, indicators: { ...sellBase.indicators, rsi: 29 } };
  assert.equal(assessVipMoment(sell29).ok, false);
});

test('segurança: esticado e HTF contra travam; estrutura/vela contra já não vetam', async () => {
  const base = fakeSignal('SIG-PRO');
  const stretched = { ...base,
    indicators: { ...base.indicators, ema21DistanceAtr: 2.6 } };
  assert.match(assessVipMoment(stretched).reasons.join(';'), /esticado/);
  const atLimit = { ...base,
    indicators: { ...base.indicators, ema21DistanceAtr: 2.5 } };
  assert.equal(assessVipMoment(atLimit).ok, true);
  const against = { ...base,
    indicators: { ...base.indicators, structure: 'Bearish LH/LL', bos: 'bearish' } };
  assert.equal(assessVipMoment(against).ok, true); // estrutura fica no score
  const htfAgainst = { ...base,
    higherTimeframe: { timeframe: '4h', trend: 'bearish' } };
  assert.match(assessVipMoment(htfAgainst).reasons.join(';'), /timeframe maior \(4h\) contra/);
  const htfNeutral = { ...base,
    higherTimeframe: { timeframe: '4h', trend: 'neutral' } };
  assert.equal(assessVipMoment(htfNeutral).ok, true);
  const htfDown = { ...base,
    higherTimeframe: { timeframe: '4h', unavailable: true } };
  assert.equal(assessVipMoment(htfDown).ok, true);
  const spent = { ...base,
    indicators: { ...base.indicators, rsi: 68, candleBodyAtr: 2.1 } };
  assert.equal(assessVipMoment(spent).ok, true); // vela já não veta
  const candleAgainst = { ...base,
    indicators: { ...base.indicators, candleBodyAtr: -1.1 } };
  assert.equal(assessVipMoment(candleAgainst).ok, true);
});

test('como no início: confluência fraca passa; confiança coerente continua exigida', async () => {
  const base = fakeSignal('SIG-CONF');
  // Só MACD a favor: estrutura mista, RSI 45 (sem momentum), preço
  // abaixo da EMA50 — confluência 1/4 fica retida.
  const weakConf = { ...base, entry: 2639,
    indicators: { ...base.indicators, rsi: 45,
                  structure: 'Mista / transição (possível CHOCH a vigiar)' },
    reasons: ['EMA 9 > 21 > 50 (tendência de alta)',
              'MACD acima da linha de sinal', 'RSI 45'] };
  assert.equal(assessVipMoment(weakConf).ok, true); // confluência já não veta
  // Confiança inflacionada (90 com score 30) não passa.
  const inflated = { ...base, confidenceScore: 90, score: 30 };
  assert.match(assessVipMoment(inflated).reasons.join(';'), /incoerente/);
  // Score 20 coerente (conf. 60) passa; abaixo de 15 fica retido.
  assert.equal(assessVipMoment({ ...base, confidenceScore: 60, score: 20 }).ok, true);
  assert.equal(assessVipMoment({ ...base, confidenceScore: 57, score: 14 }).ok, false);
});

test('profissional: exposição ativa — oposta em <4h e duplicada em <2h no mesmo sítio travam', async () => {
  const at = new Date('2026-12-16T10:05:00Z');
  const activeBuy = [{ asset: 'XAUUSD', direction: 'BUY', entry: 2650.5,
                       created_at: '2026-12-16T08:05:00.000Z' }];
  const sell = { ...fakeSignal('SIG-OPP'), direction: 'SELL', score: -60,
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 42,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal',
              'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  assert.equal(assessActiveExposure(sell, activeBuy, at).ok, false);
  // 4h depois já pode abrir oposta.
  assert.equal(assessActiveExposure(sell, activeBuy,
    new Date('2026-12-16T12:05:00Z')).ok, true);
  // Mesma direção, mesmo sítio, 1h depois: duplicar risco trava.
  const dup = fakeSignal('SIG-DUP2');
  assert.equal(assessActiveExposure(dup, activeBuy,
    new Date('2026-12-16T09:05:00Z')).ok, false);
  // Entrada já afastada >1R é setup novo.
  const moved = { ...dup, entry: 2675, stopLoss: 2664.6 };
  assert.equal(assessActiveExposure(moved, activeBuy,
    new Date('2026-12-16T09:05:00Z')).ok, true);
  // Integração: publica às 08:00, duplicada às 09:00 fica retida sem
  // reclamar o horário, oposta às 12:00 (4h depois) publica.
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
  assert.equal((await vip.publishDue(new Date('2026-12-16T12:05:00Z'))).posted, true);
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 2);
});

test('mesmo sinal não se repete no mesmo dia em horários diferentes', async () => {
  const { vip, bot } = makeVip(); // getSignal devolve sempre o mesmo id
  assert.equal((await vip.publishDue(new Date('2026-12-16T08:05:00Z'))).posted, true);
  const dup = await vip.publishDue(new Date('2026-12-16T09:05:00Z'));
  assert.equal(dup.skipped, 'duplicate-signal');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 1);
});

test('formatVipSignal escapa HTML e inclui aviso de risco', () => {
  const text = formatVipSignal({ ...fakeSignal(), reasons: ['<script>alert(1)</script>'] },
    { index: 0, time: '08:00' });
  assert.match(text, /sinal 1\/15/);
  assert.ok(!text.includes('<script>'));
  assert.match(text, /&lt;script&gt;/);
  assert.match(text, /risco/i);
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
  assert.equal((await vip.monitorTrades(WED)).alerts, 3);
  const texts = sends(bot).slice(-3).map((c) => c.payload.text);
  assert.match(texts[0], /TP2 atingido/);
  assert.match(texts[1], /TP3 atingido/);
  assert.match(texts[2], /⏳ À espera do próximo sinal\./);
  assert.ok(!/sinal forte|qualidade acima/i.test(texts[2]));
  assert.equal((await q("SELECT status FROM telegram_vip_trades"))[0].status, 'CLOSED');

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
  assert.equal((await vip.monitorTrades(WED)).alerts, 2);
  const texts = sends(bot).slice(-2).map((c) => c.payload.text);
  assert.match(texts[0], /SL atingido/);
  assert.match(texts[1], /À espera do próximo sinal/);
  assert.equal((await q("SELECT status,sl_hit FROM telegram_vip_trades"))[0].status, 'CLOSED');
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);

  // Short: TP é para baixo, SL para cima.
  const short = { ...fakeSignal('BTCUSD-30m-1-SELL'), asset: 'BTCUSD', direction: 'SELL',
    entry: 90000, stopLoss: 91000, takeProfit1: 89000, takeProfit2: 88000, takeProfit3: 87000,
    score: -60,
    indicators: { ema9: 90100, ema21: 90500, ema50: 91000, rsi: 42, macdHist: -25,
                  atr: 625, ema21DistanceAtr: -0.8, candleBodyAtr: -0.3,
                  structure: 'Bearish LH/LL' },
    higherTimeframe: { timeframe: '4h', trend: 'bearish' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal', 'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  const pr2 = { price: 90000 };
  const m2 = makeVipWithPrice(pr2, { getSignal: async () => short });
  await m2.vip.publishDue(WED);
  pr2.price = 88900;
  assert.equal((await m2.vip.monitorTrades(WED)).alerts, 1);
  assert.match(sends(m2.bot).at(-1).payload.text, /TP1 atingido/);
  pr2.price = 91100;
  assert.equal((await m2.vip.monitorTrades(WED)).alerts, 2);
  // 5.0: TP1 já tinha movido o stop para breakeven — fecha BE, não SL.
  assert.match(sends(m2.bot).at(-2).payload.text, /Breakeven atingido/);
});

test('fonte indisponível não dispara TP/SL; recupera no ciclo seguinte', async () => {
  const priceRef = { price: 2650.5, fail: false };
  const { vip, bot } = makeVipWithPrice(priceRef);
  await vip.publishDue(WED);
  priceRef.price = 2690; priceRef.fail = true;
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(sends(bot).length, 1); // só a abertura
  priceRef.fail = false;
  assert.equal((await vip.monitorTrades(WED)).alerts, 4); // TP1+TP2+TP3+fecho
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
  assert.equal((await vip.monitorTrades(WED)).alerts, 4); // reabre e avisa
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
const photos = (bot) => bot.calls.filter((c) => c.method === 'sendPhoto');

test('foto do gráfico real na abertura e no fecho TP3, uma vez cada, com reply', async () => {
  const priceRef = { price: 2650.5 };
  const signal = { ...fakeSignal(), candles: chartCandles(),
                   createdAt: new Date(Date.UTC(2026, 11, 16, 8, 0) + 55 * 900000).toISOString() };
  const { vip, bot, q } = makeVipWithPrice(priceRef, {
    getSignal: async () => signal,
    getCandles: async () => ({ candles: chartCandles(2650, 0.45), source: 'Binance pública (XAUUSDT)' }),
  });
  const pub = await vip.publishDue(WED);
  assert.equal(pub.posted, true);
  assert.equal(pub.chartPosted, true);
  assert.equal(photos(bot).length, 1);
  const opening = photos(bot)[0].payload;
  assert.equal(Number(opening.chat_id), Number(CHANNEL_ID));
  assert.equal(Number(opening.reply_to_message_id), 1); // reply à operação
  assert.match(opening.caption, /Gráfico real da operação/);
  assert.ok(!/COMPLETO/.test(opening.caption), 'abertura sem COMPLETO');
  assert.match(opening.caption, /Entry <b>2650\.50<\/b>/);
  assert.match(opening.caption, /TP1 <b>2660\.90<\/b>/);
  assert.match(opening.caption, /TP2 <b>2671\.30<\/b>/);
  assert.match(opening.caption, /TP3 <b>2681\.70<\/b>/);
  assert.match(opening.caption, /SL <b>2640\.10<\/b>/);
  assert.match(opening.caption, /Não é garantia de lucro/);
  assert.equal(opening.photo.type, 'image/png');
  assert.ok(opening.photo.size > 5000);
  const pngHead = Buffer.from(await opening.photo.blob.arrayBuffer()).subarray(0, 8);
  assert.deepEqual([...pngHead], [137, 80, 78, 71, 13, 10, 26, 10]);

  priceRef.price = 2690; // salto para lá do TP3
  assert.equal((await vip.monitorTrades(WED)).alerts, 5); // TP1+TP2+TP3+espera+foto
  assert.equal(photos(bot).length, 2);
  const closing = photos(bot)[1].payload;
  assert.match(closing.caption, /Gráfico real do fecho \(✅ TP3\)/);
  assert.match(closing.caption, /COMPLETO/);
  assert.match(closing.caption, /zona verde até ao TP3/);
  assert.match(closing.caption, /Velas reais: Binance pública/);
  assert.equal(Number(closing.reply_to_message_id), 1);
  assert.equal((await q('SELECT chart_sent FROM telegram_vip_trades'))[0].chart_sent, 1);

  // Reinício/monitor outra vez: foto do fecho não duplica.
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 2);
});

test('foto do fecho SL: fonte de velas falha, tenta no ciclo seguinte sem duplicar avisos', async () => {
  const priceRef = { price: 2650.5 };
  let candlesFail = false;
  const { vip, bot, q } = makeVipWithPrice(priceRef, {
    getCandles: async () => {
      if (candlesFail) throw new Error('Fonte de mercado indisponível');
      return { candles: chartCandles(), source: 'mock' };
    },
  });
  await vip.publishDue(WED);
  assert.equal(photos(bot).length, 1); // abertura

  candlesFail = true;
  priceRef.price = 2639; // SL
  assert.equal((await vip.monitorTrades(WED)).alerts, 2); // SL + espera, sem foto
  assert.equal(photos(bot).length, 1);
  const row = (await q('SELECT status,chart_sent FROM telegram_vip_trades'))[0];
  assert.equal(row.status, 'CLOSED');
  assert.equal(row.chart_sent, 0);

  candlesFail = false;
  assert.equal((await vip.monitorTrades(WED)).alerts, 1); // só a foto
  assert.equal(photos(bot).length, 2);
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho \(🛑 SL\)/);
  assert.match(photos(bot)[1].payload.caption, /COMPLETO/);
  assert.match(photos(bot)[1].payload.caption, /zona vermelha/);
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 2);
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
    getCandles: async () => ({ candles: chartCandles(), source: 'mock' }),
  };
  const vip1 = createTelegramVip(opts);
  await vip1.publishDue(WED);
  await q('UPDATE telegram_vip_trades SET chart_sent=1'); // estado antigo
  const vip2 = createTelegramVip(opts); // reinício com a correção
  priceRef.price = 2690; // TP3
  assert.equal((await vip2.monitorTrades(WED)).alerts, 5); // TP1+TP2+TP3+espera+foto
  assert.equal(photos(bot).length, 2); // abertura + fecho
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho/);
});

test('TELEGRAM_VIP_CHART desligado: sem fotos, avisos iguais', async () => {
  const priceRef = { price: 2650.5 };
  const { vip, bot } = makeVipWithPrice(priceRef, {
    chartEnabled: false,
    getCandles: async () => ({ candles: chartCandles(), source: 'mock' }),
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

  // Dia seguinte cheio: 15 publicados 08:00–22:00, às 23:00 já não sai
  // (BTC 24h tenta, mas o total do dia fica nos 15 prometidos).
  for (let h = 8; h <= 22; h++) {
    const r = await vip.publishDue(new Date(`2026-12-18T${String(h).padStart(2, '0')}:05:00Z`));
    assert.equal(r.posted, true, `slot ${h}:00`);
    // Operações anteriores fecham entretanto (teto 5.0 de abertas é
    // separado do limite de 15 publicações/dia).
    await q("UPDATE telegram_vip_trades SET status='CLOSED', closed_at='2026-12-18T00:00:00.000Z'");
  }
  assert.match(sends(bot).at(-1).payload.text, /sinal 15\/15/);
  const over = await vip.publishDue(new Date('2026-12-18T23:05:00Z'));
  assert.equal(over.skipped, 'daily-limit');
  assert.equal(sends(bot).length, 16); // 1 da madrugada + 15 do dia
});


test('como no início: nível colado trava; lateral, volume e checklist não vetam', () => {
  const base = fakeSignal();
  const withInd = (extra) => ({ ...base,
    indicators: { ...base.indicators, ...extra },
    checklistSummary: { favorable: 5, against: 0, neutral: 1 } });
  assert.equal(assessVipMoment(withInd({
    adx: 30, regime: 'tendência', roomToResistanceAtr: 1.2,
    volumeReliable: true, volumeRatio: 1.1, supertrend: 'bullish',
  })).ok, true);
  assert.match(assessVipMoment(withInd({ roomToResistanceAtr: 0.1 })).reasons.join(' '),
    /resistência colada/);
  assert.equal(assessVipMoment(withInd({ regime: 'lateral', adx: 10 })).ok, true);
  // Volume/MFI já não vetam, nem no BTC.
  assert.equal(assessVipMoment(withInd({
    volumeReliable: true, volumeRatio: 0.1 })).ok, true);
  assert.equal(assessVipMoment({ ...withInd({
    volumeReliable: true, volumeRatio: 0.1, mfi: 95 }), asset: 'BTCUSD' }).ok, true);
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
  assert.equal(assessRiskCooldown({ confidenceScore: 70 }, [sl(1), sl(2)], at).ok, false);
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
    getCandles: async () => ({ candles: chartCandles(), source: 'mock' }),
  });
  await vip.publishDue(WED);
  assert.equal(photos(bot).length, 1); // foto de abertura
  assert.equal((await vip.monitorTrades(WED)).alerts, 1); // TP1
  assert.match(sends(bot).at(-1).payload.text, /breakeven/i);
  price = 2650; // volta à entrada (2650.5)
  assert.equal((await vip.monitorTrades(WED)).alerts, 3); // BE + espera + foto COMPLETO
  assert.match(sends(bot).at(-2).payload.text, /Breakeven atingido/);
  assert.match(sends(bot).at(-1).payload.text, /Breakeven/);
  assert.equal(photos(bot).length, 2);
  assert.match(photos(bot)[1].payload.caption, /Gráfico real do fecho \(🛡️ Breakeven\)/);
  assert.match(photos(bot)[1].payload.caption, /COMPLETO/);
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 2);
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
  assert.equal((await vip.monitorTrades(WED)).alerts, 2); // TRAIL + espera
  assert.match(sends(bot).at(-2).payload.text, /Stop protegido atingido/);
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

test('calibração 17/12: timeframe maior graduado, volume do ouro sem veto, estrutura só estruturada', () => {
  assert.equal(VIP_HTF_STRONG_SCORE, 40);
  const base = fakeSignal('SIG-CAL');
  const htf = (score, trend = 'bearish') =>
    ({ timeframe: '4h', trend, direction: trend === 'bearish' ? 'SELL' : 'BUY', score });

  // 07:00 BTC BUY: 4h contra forte (score -64) continua retido.
  const h0700 = { ...base, asset: 'BTCUSD', higherTimeframe: htf(-64) };
  assert.equal(assessVipMoment(h0700).ok, false);
  assert.match(assessVipMoment(h0700).reasons.join(';'),
    /timeframe maior \(4h\) contra forte \(score -64\)/);

  // 08:00 XAU BUY conf. 88: 4h contra fraco (-16) + volume PAXG 0.03× passa.
  const h0800 = { ...base, confidenceScore: 88, score: 75,
    indicators: { ...base.indicators, volumeReliable: true, volumeRatio: 0.03 },
    higherTimeframe: htf(-16) };
  assert.deepEqual(assessVipMoment(h0800), { ok: true, reasons: [] });
  // Mensagem honesta: mostra o 4h contra fraco e a fasquia de confiança.
  const msg = formatVipSignal(h0800, { time: '08:00', signalNumber: 3 });
  assert.match(msg, /Timeframe maior \(4h\): tendência de baixa \(score -16\)/);
  assert.match(msg, /contra fraco \(não veta; só o contra forte trava\)/);

  // 09:30 BTC BUY conf. 80: 4h contra fraco (-26) passa nesta trava.
  const h0930 = { ...base, asset: 'BTCUSD', higherTimeframe: htf(-26) };
  assert.equal(assessVipMoment(h0930).ok, true);

  // HTF contra fraco já não exige confiança 75: conf. 70 passa.
  const weakConf = { ...base, confidenceScore: 70, score: 40,
    higherTimeframe: htf(-16) };
  assert.equal(assessVipMoment(weakConf).ok, true);

  // Fronteiras: -39 passa; -40 trava mesmo com conf. 90.
  assert.equal(assessVipMoment({ ...base, confidenceScore: 58, score: 15,
    higherTimeframe: htf(-39) }).ok, true);
  assert.equal(assessVipMoment({ ...base, confidenceScore: 90, score: 80,
    higherTimeframe: htf(-40) }).ok, false);
  // Sem score a força é desconhecida: retém por precaução, sem inventar.
  assert.match(assessVipMoment({ ...base,
    higherTimeframe: { timeframe: '4h', trend: 'bearish' } })
    .reasons.join(';'), /força desconhecida/);

  // Espelho SELL: 4h bullish fraco passa com conf. forte, forte trava.
  const sell = { ...base, direction: 'SELL', score: -60,
    indicators: { ema9: 2652, ema21: 2656, ema50: 2662, rsi: 42,
                  macdHist: -1.2, atr: 6.5, ema21DistanceAtr: -0.85,
                  candleBodyAtr: -0.3, structure: 'Bearish LH/LL' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal'] };
  assert.equal(assessVipMoment({ ...sell,
    higherTimeframe: htf(20, 'bullish') }).ok, true);
  assert.equal(assessVipMoment({ ...sell,
    higherTimeframe: htf(55, 'bullish') }).ok, false);

  // Regressão do bug das 11:00: BOS bullish + Order Block bearish nas
  // razões NÃO é estrutura contra (só campos estruturados contam).
  const bosOb = { ...base,
    indicators: { ...base.indicators,
      structure: 'Mista / transição (possível CHOCH a vigiar)',
      bos: 'bullish', orderBlock: 'bearish', fvg: 'bullish' },
    reasons: [...base.reasons, 'Break of Structure (BOS) bullish',
              'Order Block bearish recente'] };
  assert.deepEqual(assessVipMoment(bosOb), { ok: true, reasons: [] });
  const bosObSell = { ...sell,
    indicators: { ...sell.indicators,
      structure: 'Mista / transição (possível CHOCH a vigiar)',
      bos: 'bearish', orderBlock: 'bullish', fvg: 'bearish' },
    higherTimeframe: htf(-50),
    reasons: [...sell.reasons, 'Break of Structure (BOS) bearish',
              'Order Block bullish recente'] };
  assert.equal(assessVipMoment(bosObSell).ok, true);
  // Estrutura contra real já não veta sozinha (fica no score/razões).
  const realAgainst = { ...base,
    indicators: { ...base.indicators, structure: 'Bearish LH/LL', bos: null },
    reasons: [...base.reasons, 'Break of Structure (BOS) bullish'] };
  assert.equal(assessVipMoment(realAgainst).ok, true);

  // Volume/MFI não vetam em nenhum ativo.
  assert.equal(assessVipMoment({ ...base, asset: 'BTCUSD',
    indicators: { ...base.indicators, volumeReliable: true,
                  volumeRatio: 0.03, mfi: 90 } }).ok, true);
});

test('como no início: casos de hoje 17/12 (13:00 passa; 14:00/07:00/11:00 retidos)', () => {
  const base = fakeSignal('SIG-HOJE');
  // 13:00 BTC 1h BUY conf. 86: só a EMA21 um fio abaixo da EMA50 — passa.
  const h1300 = { ...base, asset: 'BTCUSD', timeframe: '1h',
    confidenceScore: 86, score: 72,
    indicators: { ...base.indicators, ema9: 100, ema21: 99.9, ema50: 100 } };
  assert.deepEqual(assessVipMoment(h1300), { ok: true, reasons: [] });
  // 14:00 XAU 30m conf. 56/score -12: fraco a sério, continua retido.
  const h1400 = { ...base, direction: 'SELL', confidenceScore: 56, score: -12,
    indicators: { ...base.indicators, rsi: 45, ema21DistanceAtr: -0.5 } };
  assert.equal(assessVipMoment(h1400).ok, false);
  // 07:00: HTF contra forte + resistência colada — retido.
  const h0700 = { ...base, asset: 'BTCUSD',
    indicators: { ...base.indicators, roomToResistanceAtr: 0.09 },
    higherTimeframe: { timeframe: '4h', trend: 'bearish', score: -64 } };
  assert.equal(assessVipMoment(h0700).ok, false);
  assert.match(assessVipMoment(h0700).reasons.join(';'), /contra forte/);
  assert.match(assessVipMoment(h0700).reasons.join(';'), /resistência colada/);
  // 11:00: resistência colada — retido só por isso.
  const h1100 = { ...base, asset: 'BTCUSD', timeframe: '1h',
    indicators: { ...base.indicators, roomToResistanceAtr: 0.1 } };
  assert.deepEqual(assessVipMoment(h1100).reasons.length, 1);
  assert.match(assessVipMoment(h1100).reasons[0], /resistência colada/);
});
