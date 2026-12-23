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
    sig('BTCUSD', '1h'), sig('XAUUSD', '30m', { confidenceScore: 65 }),
    sig('EURUSD', '1h'), { asset: 'BTCUSD', timeframe: '4h', unavailable: true, error: 'down' },
  ], news, calendar, NOW);
  assert.equal(r.top.length, 2);
  assert.equal(r.top[0].asset, 'BTCUSD', 'maior relevância primeiro');
  assert.match(r.scope, /Não há 5 ativos/);
  assert.equal(r.unavailable.length, 1);
  assert.match(r.top[0].mover.text, /CPI/);
  assert.match(r.top[0].invalidation, /92/);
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
    { capital: 1000, riskPct: 1, calendar, now: NOW });
  assert.equal(comCapital.position.riskAmount, 10);
  assert.equal(comCapital.position.units, 1, '10€ risco / 10 distância = 1 unidade');
  assert.match(comCapital.invalidation, /92/);
  assert.ok(comCapital.cancelIf.length >= 4);
});

test('plano: sem gatilho/confiança baixa/blackout/PAXG recomenda não operar', () => {
  const fraco = sig('XAUUSD', '30m', { confidenceScore: 55,
    indicators: { ...sig('XAUUSD', '30m').indicators, entryTrigger: null },
    sourceWarning: 'fonte PAXG: níveis podem diferir ~20–25' });
  const p = buildOperationalPlan(fraco, { calendar, now: Date.parse('2026-12-22T19:45:00Z') });
  assert.match(p.recommendation, /Não operar agora/);
  assert.ok(p.blockers.length >= 4);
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
