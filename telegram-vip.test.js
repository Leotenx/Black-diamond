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
  SLOT_WINDOW_MINUTES,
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
    const payload = JSON.parse(opts.body || '{}');
    calls.push({ method, payload });
    let result = true;
    if (method === 'createChatInviteLink') {
      result = { invite_link: `https://t.me/+convite-unico-${++inviteN}`, member_limit: payload.member_limit };
    }
    if (method === 'sendMessage') result = { message_id: calls.length };
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
  return { calls, fetchImpl };
}

const fakeSignal = (id = 'XAUUSD-15m-1-BUY') => ({
  id, asset: 'XAUUSD', timeframe: '15m', direction: 'BUY',
  entry: 2650.5, stopLoss: 2640.1, takeProfit1: 2660.9,
  takeProfit2: 2671.3, takeProfit3: 2681.7, riskReward: '1:1 / 1:2 / 1:3',
  confidenceScore: 72, reasons: ['EMA 9 > 21 > 50 (tendência de alta)', 'RSI 58.2 em força compradora'],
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
    entry: 90000, stopLoss: 91000, takeProfit1: 89000, takeProfit2: 88000, takeProfit3: 87000 };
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
