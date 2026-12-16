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
  SLOT_WINDOW_MINUTES, VIP_MIN_CONFIDENCE, assessVipStrength,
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

const fakeSignal = (id = 'XAUUSD-15m-1-BUY') => ({
  id, asset: 'XAUUSD', timeframe: '15m', direction: 'BUY',
  entry: 2650.5, stopLoss: 2640.1, takeProfit1: 2660.9,
  takeProfit2: 2671.3, takeProfit3: 2681.7, riskReward: '1:1 / 1:2 / 1:3',
  confidenceScore: 80, score: 60,
  indicators: { ema9: 2649, ema21: 2645, ema50: 2640, rsi: 58.2, macdHist: 1.2,
                structure: 'Bullish HH/HL' },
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

test('horários VIP: 15 slots de hora a hora 08:00–22:00, janela de 55 min (Europe/Lisbon)', () => {
  assert.equal(VIP_SLOTS.length, 15);
  assert.deepEqual(VIP_SLOTS.map((s) => s.time), [
    '08:00', '09:00', '10:00', '11:00', '12:00',
    '13:00', '14:00', '15:00', '16:00', '17:00',
    '18:00', '19:00', '20:00', '21:00', '22:00',
  ]);
  // Rotação: ativos alternados (8 XAU + 7 BTC) e timeframes pela ordem.
  assert.equal(VIP_SLOTS.filter((s) => s.asset === 'XAUUSD').length, 8);
  assert.equal(VIP_SLOTS.filter((s) => s.asset === 'BTCUSD').length, 7);
  assert.deepEqual(
    ['15m', '1h', '4h'].map((tf) => VIP_SLOTS.filter((s) => s.timeframe === tf).length),
    [6, 6, 3]);
  assert.deepEqual(VIP_SLOTS.slice(0, 3).map((s) => `${s.asset} ${s.timeframe}`),
    ['XAUUSD 15m', 'BTCUSD 15m', 'XAUUSD 1h']);
  assert.deepEqual(VIP_SLOTS.at(-1), { time: '22:00', asset: 'XAUUSD', timeframe: '4h' });
  // Janela de retry menor que o espaçamento: nunca sobrepõe o slot seguinte.
  assert.equal(SLOT_WINDOW_MINUTES, 55);
  assert.ok(SLOT_WINDOW_MINUTES < 60);
  // 16 dez = inverno em Lisboa (UTC+0): 08:05Z = 08:05 locais
  const s0 = vipSlotFor(new Date('2026-12-16T08:05:00Z'));
  assert.equal(s0.index, 0); assert.equal(s0.day, '2026-12-16');
  assert.equal(vipSlotFor(new Date('2026-12-16T07:59:00Z')), null);
  assert.equal(vipSlotFor(new Date('2026-12-16T08:54:00Z')).index, 0);
  assert.equal(vipSlotFor(new Date('2026-12-16T08:55:00Z')), null); // pausa antes do seguinte
  assert.equal(vipSlotFor(new Date('2026-12-16T09:00:00Z')).index, 1);
  assert.equal(vipSlotFor(new Date('2026-12-16T12:35:00Z')).index, 4);
  assert.equal(vipSlotFor(new Date('2026-12-16T17:00:00Z')).index, 9);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:00:00Z')).index, 14);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:54:00Z')).index, 14);
  assert.equal(vipSlotFor(new Date('2026-12-16T22:55:00Z')), null);
  assert.equal(vipSlotFor(new Date('2026-12-16T23:00:00Z')), null);
  assert.equal(vipSlotFor(new Date('2026-12-16T03:00:00Z')), null);
  // Verão (WEST, UTC+1): 07:05Z = 08:05 em Lisboa; 21:05Z = 22:05.
  assert.equal(vipSlotFor(new Date('2026-07-16T07:05:00Z')).index, 0);
  assert.equal(vipSlotFor(new Date('2026-07-16T21:05:00Z')).index, 14);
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
  const { vip, bot } = makeVip({ getSignal: async () => fakeSignal(`SIG-${++n}`) });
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
    assert.match(s.payload.text, /BLACK DIAMOND VIP/);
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

test('sinal fraco (confiança abaixo de 75) fica retido: não publica nem reclama o horário; ao subir publica no mesmo slot', async () => {
  assert.equal(VIP_MIN_CONFIDENCE, 75);
  let score = 74;
  const q = memoryQ();
  const logs = [];
  const { vip, bot } = makeVip({
    q,
    logger: { log: (...a) => logs.push(a.join(' ')), error() {} },
    getSignal: async () => ({ ...fakeSignal(), confidenceScore: score }),
  });
  const held = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(held.skipped, 'not-strong');
  assert.equal(held.confidenceScore, 74);
  assert.equal(held.minConfidence, 75);
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  // Horário não reclamado: nada gravado para este slot.
  assert.equal((await q('SELECT * FROM telegram_vip_posts')).length, 0);
  assert.match(logs.join('\n'), /retido \(não está forte\).*confiança 74 abaixo de 75/);
  assert.match(logs.join('\n'), /volto a tentar dentro da janela do slot/);

  // A confiança sobe ainda dentro da janela: publica no mesmo horário.
  score = 80;
  const posted = await vip.publishDue(new Date('2026-12-16T08:20:00Z'));
  assert.equal(posted.posted, true);
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 1);
});

test('score em falta/inválido fica retido; exatamente 75 publica', async () => {
  let signal = fakeSignal();
  delete signal.confidenceScore;
  const q = memoryQ();
  const { vip, bot } = makeVip({ q, getSignal: async () => signal });
  const held = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(held.skipped, 'not-strong');
  assert.equal(held.confidenceScore, null);
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  assert.equal((await q('SELECT * FROM telegram_vip_posts')).length, 0);

  // Exatamente no mínimo já sai (mesmo slot, ainda na janela).
  signal = { ...fakeSignal(), confidenceScore: 75 };
  const posted = await vip.publishDue(new Date('2026-12-16T08:20:00Z'));
  assert.equal(posted.posted, true);
  const sends = bot.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, 1);
  assert.match(sends[0].payload.text, /Confidence score técnico: <b>75\/100<\/b>/);
});

test('confiança alta não chega: sem confluência (EMA/MACD/RSI/estrutura) fica retido', async () => {
  const variants = [
    ['EMA desalinhadas', { indicators: { ...fakeSignal().indicators, ema9: 2630 } }],
    ['preço do lado errado da EMA 50', { entry: 2635 }],
    ['MACD contra', { indicators: { ...fakeSignal().indicators, macdHist: -0.5 } }],
    ['RSI em extremo (sobrecompra)', { indicators: { ...fakeSignal().indicators, rsi: 78 } }],
    ['RSI contra a direção', { indicators: { ...fakeSignal().indicators, rsi: 38 } }],
    ['estrutura mista/contra', { indicators: { ...fakeSignal().indicators, structure: 'Mista / transição (possível CHOCH a vigiar)' },
                                 reasons: ['EMA 9 > 21 > 50 (tendência de alta)'] }],
    ['score bruto fraco apesar da confiança', { score: 20 }],
  ];
  for (const [name, patch] of variants) {
    const signal = { ...fakeSignal(), confidenceScore: 90, ...patch };
    const verdict = assessVipStrength(signal);
    assert.equal(verdict.strong, false, name);
    assert.ok(verdict.failures.length >= 1, name);
    const q = memoryQ();
    const { vip, bot } = makeVip({ q, getSignal: async () => signal });
    const held = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
    assert.equal(held.skipped, 'not-strong', name);
    assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0, name);
    assert.equal((await q('SELECT * FROM telegram_vip_posts')).length, 0, name);
  }
});

test('sinal forte SELL (confluência bearish completa) publica; fraco no slot, forte depois publica', async () => {
  let signal = { ...fakeSignal('XAUUSD-15m-9-SELL'), direction: 'SELL', confidenceScore: 53, score: -6 };
  const { vip, bot } = makeVip({ getSignal: async () => signal });
  const held = await vip.publishDue(new Date('2026-12-16T08:05:00Z'));
  assert.equal(held.skipped, 'not-strong');
  assert.equal(bot.calls.filter((c) => c.method === 'sendMessage').length, 0);
  signal = { ...signal, confidenceScore: 82, score: -64, entry: 3606.45,
    stopLoss: 3616.28, takeProfit1: 3596.62, takeProfit2: 3586.79, takeProfit3: 3576.96,
    indicators: { ema9: 3610, ema21: 3615, ema50: 3625, rsi: 41, macdHist: -0.8,
                  structure: 'Bearish LH/LL' },
    reasons: ['EMA 9 < 21 < 50 (tendência de baixa)', 'Preço abaixo da EMA 50',
              'MACD abaixo da linha de sinal', 'Estrutura bearish: máximos e mínimos descendentes (LH/LL)'] };
  assert.equal(assessVipStrength(signal).strong, true);
  const posted = await vip.publishDue(new Date('2026-12-16T08:30:00Z'));
  assert.equal(posted.posted, true);
  const sends = bot.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, 1);
  assert.match(sends[0].payload.text, /Sinal forte/);
});

test('assessVipStrength aceita razões técnicas quando faltam indicadores numéricos', () => {
  const signal = { ...fakeSignal() };
  delete signal.indicators;
  assert.equal(assessVipStrength(signal).strong, true);
  const weak = { ...signal, reasons: ['RSI 58.2 em força compradora'] };
  assert.equal(assessVipStrength(weak).strong, false);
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
  assert.match(texts[2], /À espera de novo sinal/);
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
  assert.match(texts[1], /À espera de novo sinal/);
  assert.equal((await q("SELECT status,sl_hit FROM telegram_vip_trades"))[0].status, 'CLOSED');
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);

  // Short: TP é para baixo, SL para cima.
  const short = { ...fakeSignal('BTCUSD-15m-1-SELL'), asset: 'BTCUSD', direction: 'SELL',
    entry: 90000, stopLoss: 91000, takeProfit1: 89000, takeProfit2: 88000, takeProfit3: 87000,
    score: -60,
    indicators: { ema9: 90100, ema21: 90500, ema50: 91000, rsi: 42, macdHist: -25,
                  structure: 'Bearish LH/LL' },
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
  assert.match(sends(m2.bot).at(-2).payload.text, /SL atingido/);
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
    { asset: 'XAUUSD', timeframe: '15m', direction: 'BUY', entry: 2650.5, tp1: 2660.9 }, 1, 2661);
  assert.match(text, /TP1 atingido/);
  assert.match(text, /Entry 2650\.50/);
  assert.ok(!/lucro garantido|garantia de lucro/i.test(text));
});

test('BTC ao sábado dispara TP (24/7)', async () => {
  const btc = { ...fakeSignal('BTCUSD-15m-2-BUY'), asset: 'BTCUSD', direction: 'BUY',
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
  assert.match(opening.caption, /Entry <b>2650\.50<\/b>/);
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
  assert.match(photos(bot)[1].payload.caption, /zona vermelha/);
  assert.equal((await vip.monitorTrades(WED)).alerts, 0);
  assert.equal(photos(bot).length, 2);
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
