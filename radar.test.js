import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildRadar, buildMacroBriefing, buildOperationalPlan, relevanceScore } from './radar.js';

const NOW = Date.parse('2026-12-22T19:00:00Z');
const sig = (asset, tf, over = {}) => ({
  asset, timeframe: tf, direction: 'BUY', confidenceScore: 80, score: 60,
  entry: 100, stopLoss: 90, takeProfit1: 110, takeProfit2: 120, takeProfit3: 130,
  riskReward: '1:1 / 1:2 / 1:3', checklistSummary: { favorable: 5, against: 0, neutral: 1 },
  reasons: ['Checklist 5.0: tendência alta'], source: 'fonte pública', sourceWarning: null,
  indicators: { structure: 'Bullish HH/HL', regime: 'tendência', session: 'Nova Iorque',
    sessionVolatility: 'média-alta', atrPct: 0.4, volatilityPercentile: 70,
    volumeReliable: true, volumeRatio: 1.5, entryTrigger: 'pullback + reteste do nível rompido',
    support: 95, resistance: 115, structuralLevel: 92, stopLossBasis: 'estrutura',
    roomToResistanceAtr: 1.2, roomToSupportAtr: 0.4 },
  ...over,
});
const news = { items: [
  { title: 'Bitcoin ETF inflows rise', summary: '', url: 'https://example.com/btc',
    source: 'CoinDesk', publishedAt: '2026-12-22T18:00:00Z', tags: ['BTC'] },
  { title: 'Gold steady before CPI', summary: '', url: 'https://example.com/xau',
    source: 'FXStreet', publishedAt: '2026-12-22T17:00:00Z', tags: ['Ouro', 'Macro'] },
], sourcesOk: ['CoinDesk'], sourcesFailed: [], unavailable: false };
const calendar = { upcoming: [
  { title: 'CPI m/m', currency: 'USD', impact: 'High', at: '2026-12-22T20:00:00Z',
    forecast: '0.2%', previous: '0.1%' },
], unavailable: false, source: 'Forex Factory / Fair Economy (gratuito, não oficial)' };

test('radar: só XAU/BTC, top setups ordenados, sem 5 ativos inventados', () => {
  const r = buildRadar([
    sig('BTCUSD', '1h'), sig('XAUUSD', '30m', { confidenceScore: 70 }),
    sig('EURUSD', '1h'), { asset: 'BTCUSD', timeframe: '4h', unavailable: true, error: 'down' },
  ], news, calendar, NOW);
  assert.equal(r.top.length, 2);
  assert.equal(r.top[0].asset, 'BTCUSD', 'maior relevância primeiro');
  assert.match(r.scope, /Não há 5 ativos/);
  assert.equal(r.unavailable.length, 1);
  assert.match(r.top[0].mover.text, /CPI/);
  assert.doesNotMatch(r.top[0].invalidation, /90|92/, 'radar público não revela SL/invalidação exata');
  assert.equal(r.relativeStrength.length, 2);
  assert.ok(relevanceScore(sig('BTCUSD', '1h')) > relevanceScore(sig('BTCUSD', '1h', { confidenceScore: 55 })));
});

test('briefing macro: factos com fonte, expectativas separadas, hora Lisboa, top 3', () => {
  const b = buildMacroBriefing(news, calendar, NOW);
  assert.equal(b.confirmedFacts.length, 2);
  assert.equal(b.sector.length, 1, 'ETF é setor BTC');
  assert.equal(b.events[0].affectedAssets.join(','), 'XAU/USD,BTC/USD');
  assert.equal(b.expectations[0].forecast, '0.2%');
  assert.match(b.events[0].atLisbon, /22\/12\/2026/);
  assert.equal(b.topAttention.length, 1);
  assert.match(b.sectorNote, /só cobre XAU/);
  const down = buildMacroBriefing({ items: [], unavailable: true },
    { upcoming: [], unavailable: true }, NOW);
  assert.equal(down.calendarUnavailable, true);
  assert.deepEqual(down.events, [], 'sem eventos inventados');
  assert.deepEqual(down.confirmedFacts, []);
});

test('plano operacional: tese, gatilho, invalidação, posição só com capital/risco dados', () => {
  const semCapital = buildOperationalPlan(sig('BTCUSD', '1h'), { calendar, now: NOW });
  assert.equal(semCapital.position.units, null, 'sem capital não inventa tamanho');
  assert.match(semCapital.recommendation, /Plano válido/);
  const comCapital = buildOperationalPlan(sig('BTCUSD', '1h'),
    { capital: 1000, riskPct: 1, eurUsd: 1.05, calendar, now: NOW });
  assert.equal(comCapital.position.riskAmount, 10);
  assert.equal(comCapital.position.riskAmountUsd, 10.5);
  assert.equal(comCapital.position.units, 1.05, 'risco EUR convertido a USD / distância');
  assert.equal(comCapital.position.lot, 1.05);
  assert.equal(comCapital.entry, null, 'níveis bloqueados sem unlock');
  assert.equal(comCapital.stopLoss, null);
  assert.doesNotMatch(comCapital.invalidation, /90|92/);
  const unlocked = buildOperationalPlan(sig('BTCUSD', '1h'),
    { capital: 1000, riskPct: 1, eurUsd: 1.05, calendar, now: NOW, revealLevels: true });
  assert.equal(unlocked.entry, 100); assert.match(unlocked.invalidation, /92/);
  assert.ok(comCapital.cancelIf.length >= 4);
});

test('plano: sem padrão confirmado/blackout/PAXG recomenda não operar', () => {
  const fraco = sig('XAUUSD', '30m', { confidenceScore: 55,
    indicators: { ...sig('XAUUSD', '30m').indicators, entryTrigger: null },
    sourceWarning: 'fonte PAXG: níveis podem diferir ~20–25' });
  const p = buildOperationalPlan(fraco, { calendar, now: Date.parse('2026-12-22T19:45:00Z') });
  assert.match(p.recommendation, /Não operar agora/);
  assert.ok(p.blockers.length >= 3);
  assert.equal(buildOperationalPlan({ asset: 'BTCUSD', unavailable: true }).available, false);
  assert.equal(buildOperationalPlan(sig('EURUSD', '1h')).available, false, 'fora do âmbito');
});

test('server/UI: /api/radar e /api/plan ligados, secção no site', () => {
  const server = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');
  assert.match(server, /\/api\/radar/);
  assert.match(server, /\/api\/plan/);
  assert.match(server, /buildRadar\(/);
  const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(html, /Radar de oportunidades/);
  assert.match(html, /Briefing macro/);
  assert.match(html, /Plano operacional/);
});

test('radar: score fechado 0-100 e bloqueados excluídos do top', () => {
  const forte = sig('XAUUSD', '4h', { confidenceScore: 95 });
  assert.ok(relevanceScore(forte) <= 100);
  const fraco = sig('BTCUSD', '30m', { confidenceScore: 55,
    indicators: { ...sig('BTCUSD', '30m').indicators, entryTrigger: null } });
  const r = buildRadar([forte, fraco], news, calendar, NOW);
  assert.deepEqual(r.top.map(x => x.asset), ['XAUUSD']);
  assert.equal(r.excluded.length, 1);
  assert.match(r.excluded[0].blockers.join(' '), /sem padrão/);
  assert.equal(JSON.stringify(r).includes('"stopLoss"'), false);
});

test('plano: lote mínimo, arredonda para baixo e EUR/USD obrigatório no cálculo', () => {
  const ouro = sig('XAUUSD', '1h', { entry: 3600, stopLoss: 3585,
    takeProfit1: 3615, takeProfit2: 3630, takeProfit3: 3645 });
  const pequeno = buildOperationalPlan(ouro,
    { capital: 100, riskPct: 1, eurUsd: 1.05, calendar, now: NOW });
  assert.equal(pequeno.position.belowMinimum, true);
  assert.equal(pequeno.position.lot, null);
  assert.ok(pequeno.position.actualRiskAmount > pequeno.position.riskAmount);
  const maior = buildOperationalPlan(ouro,
    { capital: 10000, riskPct: 1, eurUsd: 1.05, calendar, now: NOW });
  assert.equal(maior.position.lot, 0.07, '0.07 = 105 USD/(15*100), passo 0.01');
  const semFx = buildOperationalPlan(ouro,
    { capital: 10000, riskPct: 1, calendar, now: NOW });
  assert.equal(semFx.position.lot, null);
});

test('radar só VIP pago: gate no servidor e no site, FREE sem radar', () => {
  const server = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');
  // Gate antes de buscar sinais/notícias: anónimo 401, FREE 403.
  const radarGate = server.indexOf("if(p==='/api/radar'){");
  const radarFetch = server.indexOf('buildRadar(all', radarGate);
  assert.ok(radarGate > 0 && radarFetch > radarGate);
  const gateBlock = server.slice(radarGate, radarFetch);
  assert.match(gateBlock, /401/);
  assert.match(gateBlock, /403/);
  assert.match(gateBlock, /role!=='VIP'&&u\.role!=='ADMIN'/);
  assert.match(gateBlock, /sem radar/);
  // Plano operacional (mesmo pacote do radar) também só VIP.
  assert.match(server, /Radar e plano operacional só para VIP pago/);
  const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(html, /id="radarLocked"/);
  assert.match(html, /id="radarVip" class="hidden"/, 'radar escondido por defeito');
  assert.match(html, /FREE não tem radar/);
  assert.match(html, /2 sinais por dia/);
  assert.match(html, /Tenxinvestpublic/, 'grupo grátis continua para FREE');
  assert.match(html, /if\(!isVip\(\)\)\{applyRadarAccess\(\);return\}/, 'FREE/anon não chama /api/radar');
});
