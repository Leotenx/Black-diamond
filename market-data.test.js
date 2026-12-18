// Testes da fonte do ouro: OKX XAU-USDT-SWAP primária, PAXG só fallback
// com aviso obrigatório. Sem rede: fetch mockado com fixtures no formato
// real de cada API.
import test from 'node:test';
import assert from 'node:assert';
import {
  createMarketData, parseOkxCandles, sourceClassFor,
  PAXG_SOURCE_WARNING, OKX_GOLD_SOURCE,
} from './market-data.js';
import { analyze } from './indicators.js';

const NOW = Date.UTC(2026, 11, 17, 14, 35);
const TF_MS = { '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };

function series(tf, { endPrice = 3673.43, n = 80, endAt = NOW } = {}) {
  const step = TF_MS[tf];
  const lastT = Math.floor(endAt / step) * step;
  const cs = [];
  let p = endPrice - n * 0.4;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = i === n - 1 ? endPrice : o + 0.4 + Math.sin(i / 5) * 0.3;
    cs.push({ t: lastT - (n - 1 - i) * step, o,
              h: Math.max(o, p) + 0.7, l: Math.min(o, p) - 0.7,
              c: p, v: 100 + i });
  }
  return cs;
}
// Formato real OKX: code/msg/data, velas da mais recente p/ a mais antiga,
// [ts,o,h,l,c,vol(contratos),volCcy,volCcyQuote,confirm] como strings.
const okxPayload = (cs) => ({
  code: '0', msg: '',
  data: [...cs].reverse().map((c) => [
    String(c.t), String(c.o), String(c.h), String(c.l), String(c.c),
    String(c.v * 100), String(c.v), String(c.v * c.c), '1',
  ]),
});
const binancePayload = (cs) => cs.map((c) => [
  c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v),
]);
const krakenPayload = (cs) => ({
  error: [],
  result: { PAXGUSD: cs.map((c) => [
    c.t / 1000, String(c.o), String(c.h), String(c.l), String(c.c),
    String(c.c), String(c.v), 10,
  ]) },
});
const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
const httpErr = (status) => ({ ok: false, status, json: async () => ({}) });

test('parseOkxCandles: formato real OKX, ordena e usa volCcy', () => {
  const cs = series('30m');
  const parsed = parseOkxCandles(okxPayload(cs));
  assert.equal(parsed.length, 80);
  assert.ok(parsed[0].t < parsed.at(-1).t, 'ordenadas da antiga p/ recente');
  assert.equal(parsed.at(-1).c, 3673.43);
  assert.equal(parsed.at(-1).v, cs.at(-1).v, 'volume = volCcy, não contratos');
  assert.throws(() => parseOkxCandles({ code: '51001', msg: 'instId error', data: [] }),
                /OKX indisponível/);
  assert.throws(() => parseOkxCandles(null), /OKX indisponível/);
});

test('ouro primário OKX: mapeamento 30m/1h/4h/1d, sem aviso PAXG', async () => {
  const urls = [];
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => {
      urls.push(String(url));
      const bar = new URL(url).searchParams.get('bar');
      const tf = { '30m': '30m', '1H': '1h', '4H': '4h', '1Dutc': '1d' }[bar];
      return okJson(okxPayload(series(tf)));
    },
  });
  for (const tf of ['30m', '1h', '4h', '1d']) {
    const out = await md.candles('XAUUSD', tf);
    assert.equal(out.source, OKX_GOLD_SOURCE);
    assert.equal(out.sourceClass, 'OKX');
    assert.equal(out.sourceWarning, null);
    assert.equal(out.candles.at(-1).c, 3673.43);
  }
  assert.deepEqual(urls.map((u) => new URL(u).searchParams.get('bar')),
                   ['30m', '1H', '4H', '1Dutc']);
  assert.ok(urls.every((u) => u.includes('instId=XAU-USDT-SWAP')));
});

test('níveis coerentes com a fonte OKX (não com PAXG ~25 abaixo)', async () => {
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async () => okJson(okxPayload(series('30m'))),
  });
  const { candles: cs, source } = await md.candles('XAUUSD', '30m');
  const sig = analyze('XAUUSD', '30m', cs, { now: NOW });
  assert.equal(source, OKX_GOLD_SOURCE);
  assert.equal(sig.entry, 3673.43, 'entry = preço real OKX atual');
  const dist = Math.abs(sig.entry - sig.stopLoss);
  assert.ok(dist > 0 && dist < 100);
  assert.ok(Math.abs(Math.abs(sig.takeProfit1 - sig.entry) - dist) < 0.02);
  assert.ok(Math.abs(Math.abs(sig.takeProfit3 - sig.entry) - 3 * dist) < 0.02);
  if (sig.direction === 'SELL') assert.ok(sig.stopLoss > sig.entry);
  else assert.ok(sig.stopLoss < sig.entry);
});

test('OKX falha -> fallback Binance PAXG com aviso obrigatório', async () => {
  const urls = [];
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (url.includes('okx.com')) return httpErr(451);
      return okJson(binancePayload(series('30m', { endPrice: 3648.40 })));
    },
  });
  const out = await md.candles('XAUUSD', '30m');
  assert.match(out.source, /Binance pública \(PAXGUSDT\)/);
  assert.equal(out.sourceClass, 'PAXG');
  assert.equal(out.sourceWarning, PAXG_SOURCE_WARNING);
  assert.match(out.sourceWarning, /fonte PAXG: níveis podem diferir ~20–25/);
  assert.ok(urls[0].includes('okx.com'), 'OKX tentada primeiro');
  assert.ok(!urls.some((u) => u.includes('XAUUSDT')),
            'XAUUSDT spot (inexistente) nunca é pedido');
});

test('OKX e Binance falham -> fallback Kraken PAXG com aviso', async () => {
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => {
      if (url.includes('kraken.com')) {
        return okJson(krakenPayload(series('30m', { endPrice: 3648.40 })));
      }
      return httpErr(451);
    },
  });
  const out = await md.candles('XAUUSD', '30m');
  assert.match(out.source, /Kraken pública \(PAXGUSD\)/);
  assert.equal(out.sourceWarning, PAXG_SOURCE_WARNING);
});

test('classe forçada não mistura fontes (preço/foto da operação)', async () => {
  const urls = [];
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (url.includes('okx.com')) return httpErr(503);
      return okJson(binancePayload(series('30m', { endPrice: 3648.40 })));
    },
  });
  // Operação antiga PAXG: só PAXG, nem tenta OKX.
  const paxg = await md.candles('XAUUSD', '30m', { sourceClass: 'PAXG' });
  assert.equal(paxg.sourceClass, 'PAXG');
  assert.ok(!urls.some((u) => u.includes('okx.com')));
  // Operação OKX com OKX em baixo: lança, nunca cai para PAXG.
  await assert.rejects(
    () => md.candles('XAUUSD', '30m', { sourceClass: 'OKX' }),
    /Fonte de mercado indisponível/);
});

test('OKX stale não abre sinal: cai para PAXG fresco com aviso; foto aceita stale', async () => {
  const stale = series('30m', { endAt: NOW - 6 * 3600e3 });
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => url.includes('okx.com')
      ? okJson(okxPayload(stale))
      : okJson(binancePayload(series('30m', { endPrice: 3648.40 }))),
  });
  const out = await md.candles('XAUUSD', '30m');
  assert.equal(out.sourceClass, 'PAXG');
  assert.equal(out.sourceWarning, PAXG_SOURCE_WARNING);

  const md2 = createMarketData({
    now: () => NOW,
    fetchImpl: async () => okJson(okxPayload(stale)),
  });
  const photo = await md2.candles('XAUUSD', '30m', { allowStale: true });
  assert.equal(photo.source, OKX_GOLD_SOURCE, 'foto de fecho pode usar velas reais antigas');
});

test('BTC mantém Binance/Kraken e nunca chama OKX', async () => {
  const urls = [];
  const md = createMarketData({
    now: () => NOW,
    fetchImpl: async (url) => {
      urls.push(String(url));
      return okJson(binancePayload(series('30m', { endPrice: 90000 })));
    },
  });
  const out = await md.candles('BTCUSD', '30m');
  assert.match(out.source, /Binance pública \(BTCUSDT\)/);
  assert.equal(out.sourceWarning, null);
  assert.ok(!urls.some((u) => u.includes('okx.com')));
  assert.equal(sourceClassFor('OKX pública (XAU-USDT-SWAP)'), 'OKX');
  assert.equal(sourceClassFor('Kraken pública (PAXGUSD)'), 'PAXG');
  assert.equal(sourceClassFor('Binance pública (BTCUSDT)'), null);
});
