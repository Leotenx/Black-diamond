import test from 'node:test';
import assert from 'node:assert/strict';
import { runBacktest, simulateTrade } from './backtest.js';
import { estimateTradingCost, costInR, netResultR } from './trading-costs.js';
import { createExecutionBridge } from './execution-bridge.js';
import fs from 'node:fs';

test('custos estimados por ativo/hora: sobreposição mais barata que fora de sessão', () => {
  const overlap = estimateTradingCost('XAUUSD', Date.UTC(2026, 11, 18, 15, 0));
  const calm = estimateTradingCost('XAUUSD', Date.UTC(2026, 11, 18, 3, 0));
  assert.ok(overlap.total < calm.total);
  assert.ok(estimateTradingCost('BTCUSD', Date.UTC(2026, 11, 18, 15, 0)).total > 0);
  const c = costInR('XAUUSD', Date.UTC(2026, 11, 18, 15, 0), 10);
  assert.ok(c.costR > 0 && c.costR < 0.1);
  assert.ok(netResultR(1, 'XAUUSD', Date.UTC(2026, 11, 18, 15, 0), 10) < 1);
});

test('simulateTrade: parciais/BE e custo líquido; SL primeiro na mesma vela', () => {
  const sig = { asset: 'XAUUSD', timeframe: '1h', direction: 'BUY', entry: 100,
    stopLoss: 90, takeProfit1: 110, takeProfit2: 120, takeProfit3: 130,
    createdAt: new Date(Date.UTC(2026, 11, 18, 15, 0)).toISOString() };
  const bar = (h, l, c) => ({ t: Date.UTC(2026, 11, 18, 16, 0), o: c, h, l, c, v: 1 });
  const tp3 = simulateTrade(sig, [bar(111, 99, 110), bar(121, 109, 120), bar(131, 119, 130)]);
  assert.equal(tp3.outcome, 'TP3');
  assert.ok(tp3.grossR > 1.9 && tp3.netR < tp3.grossR && tp3.costR > 0);
  const both = simulateTrade(sig, [bar(115, 85, 100)]);
  assert.equal(both.outcome, 'SL'); // conservador
  assert.ok(both.netR < -1);
});

test('backtest walk-forward honesto com relatório e limites', () => {
  const cs = Array.from({ length: 260 }, (_, i) => {
    const c = 100 + i * 0.22 + Math.sin(i / 5) * 2;
    return { t: Date.UTC(2026, 11, 1) + i * 3600e3, o: c, h: c + 0.8, l: c - 0.8, c, v: 100 + i };
  });
  const r = runBacktest({ asset: 'BTCUSD', timeframe: '1h', candles: cs, source: 'teste' });
  assert.equal(r.period.candles, 260);
  assert.ok(r.attempts > 0 && r.retained + r.trades <= r.attempts + r.trades);
  assert.ok(r.honesty.some((x) => /não garante futuro/.test(x)));
  assert.ok(r.costR >= 0 && Math.abs(r.netR - (r.grossR - r.costR)) < 0.05);
});

test('ponte webhook desligada por defeito; só envia com env completa e HMAC', async () => {
  const off = createExecutionBridge({ env: {}, fetchImpl: async () => { throw new Error('não devia chamar'); } });
  assert.equal(off.enabled, false);
  assert.deepEqual(await off.send({ event: 'open' }), { ok: false, skipped: 'disabled' });
  let seen = null;
  const on = createExecutionBridge({
    env: { EXECUTION_WEBHOOK_ENABLED: 'true', EXECUTION_WEBHOOK_URL: 'https://example.com/hook',
           EXECUTION_WEBHOOK_SECRET: 'segredo-de-teste' },
    fetchImpl: async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200 }; },
  });
  assert.equal(on.enabled, true);
  assert.equal((await on.send({ event: 'open', asset: 'XAUUSD' })).ok, true);
  assert.match(seen.opts.headers['X-BlackDiamond-Signature'], /^sha256=[0-9a-f]{64}$/);
  assert.ok(!seen.opts.body.includes('segredo-de-teste'));
  const httpOnly = createExecutionBridge({ env: { EXECUTION_WEBHOOK_ENABLED: 'true',
    EXECUTION_WEBHOOK_URL: 'http://example.com/hook', EXECUTION_WEBHOOK_SECRET: 'x' } });
  assert.equal(httpOnly.enabled, false); // só HTTPS
});

test('EA MT5 demo presente: demo por defeito, magic, WebRequest, sem credenciais', () => {
  const ea = fs.readFileSync(new URL('./BlackDiamondDemoEA.mq5', import.meta.url), 'utf8');
  assert.match(ea, /InpAllowReal\s*=\s*false/);
  assert.match(ea, /ACCOUNT_TRADE_MODE_DEMO/);
  assert.match(ea, /WebRequest/);
  assert.match(ea, /InpMagic/);
  assert.match(ea, /PositionClosePartial/);
  assert.ok(!/password|senha|api[_-]?key/i.test(ea));
  const guide = fs.readFileSync(new URL('./GUIA-EA-MT5-DEMO.md', import.meta.url), 'utf8');
  assert.match(guide, /Permitir WebRequest/);
  assert.match(guide, /Conta demo/);
});
