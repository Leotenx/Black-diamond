// Testes da foto do gráfico real — PNG gerado no servidor, sem dependências.
import test from 'node:test';
import assert from 'node:assert';
import zlib from 'node:zlib';
import {
  renderTradeChartPng, renderClosedResultPng, closedResultSummary,
  cleanCandles, normalizeTrade, chartFooterLines,
  CHART_WIDTH, CHART_HEIGHT,
} from './trade-chart.js';

function sampleCandles(n = 80, start = 3606, drift = -0.3) {
  const cs = [];
  let p = start;
  const t0 = Date.UTC(2026, 11, 16, 8, 0);
  for (let i = 0; i < n; i++) {
    const o = p;
    p = o + drift + Math.sin(i / 4) * 1.2;
    cs.push({ t: t0 + i * 900000, o, h: Math.max(o, p) + 0.8,
              l: Math.min(o, p) - 0.8, c: p });
  }
  return cs;
}

const sellTrade = {
  asset: 'XAUUSD', timeframe: '30m', direction: 'SELL',
  entry: 3606.45, stop_loss: 3616.28, tp1: 3596.62, tp2: 3586.79, tp3: 3576.96,
  created_at: new Date(Date.UTC(2026, 11, 16, 8, 0) + 55 * 900000).toISOString(),
};

function decodePngPixels(png) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let off = 8, width = 0, height = 0;
  const idat = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.subarray(off + 4, off + 8).toString('ascii');
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = 1 + width * 3;
  assert.equal(raw.length, height * stride);
  const px = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * stride], 0);
    px.set(raw.subarray(y * stride + 1, (y + 1) * stride), y * width * 3);
  }
  return { width, height, px };
}

const hasColor = ({ px }, [r, g, b]) => {
  for (let i = 0; i < px.length; i += 3) {
    if (px[i] === r && px[i + 1] === g && px[i + 2] === b) return true;
  }
  return false;
};

test('PNG válido 1200x760 com velas verdes e vermelhas e zonas', () => {
  const png = renderTradeChartPng({
    trade: sellTrade, candles: sampleCandles(), outcome: 'SL',
    currentPrice: 3616.37, source: 'Kraken pública (PAXGUSD)',
  });
  assert.ok(Buffer.isBuffer(png) && png.length > 5000);
  const img = decodePngPixels(png);
  assert.equal(img.width, CHART_WIDTH);
  assert.equal(img.height, CHART_HEIGHT);
  assert.ok(hasColor(img, [22, 199, 132]), 'velas/linhas verdes (TP)');
  assert.ok(hasColor(img, [234, 57, 67]), 'velas/linhas vermelhas (SL)');
  assert.ok(hasColor(img, [212, 175, 55]), 'dourado BLACK DIAMOND');
});

test('BUY e SELL, abertura e TP3 desenham sem erro e são determinísticos', () => {
  const buy = { ...sellTrade, direction: 'BUY', entry: 2650.5, stop_loss: 2640.1,
                tp1: 2660.9, tp2: 2671.3, tp3: 2681.7 };
  const cs = sampleCandles(80, 2650, 0.35);
  const a = renderTradeChartPng({ trade: buy, candles: cs, outcome: 'TP3', currentPrice: 2682 });
  const b = renderTradeChartPng({ trade: buy, candles: cs, outcome: 'TP3', currentPrice: 2682 });
  assert.ok(a.equals(b));
  const open = renderTradeChartPng({ trade: sellTrade, candles: sampleCandles(), outcome: 'OPEN' });
  assert.ok(open.length > 5000);
  // Formato do sinal do site (stopLoss/takeProfitN) também é aceite.
  const fromSignal = normalizeTrade({ asset: 'BTCUSD', timeframe: '1h', direction: 'BUY',
    entry: 90000, stopLoss: 89000, takeProfit1: 91000, takeProfit2: 92000, takeProfit3: 93000 });
  assert.equal(fromSignal.tp3, 93000);
});

test('fecho leva seta COMPLETO (cor própria); abertura não leva', () => {
  const complete = [255, 215, 0];
  const open = decodePngPixels(renderTradeChartPng({
    trade: sellTrade, candles: sampleCandles(), outcome: 'OPEN', currentPrice: 3600,
  }));
  assert.equal(hasColor(open, complete), false, 'abertura sem seta COMPLETO');
  for (const [outcome, price] of [['TP3', 3576.9], ['SL', 3616.3],
                                  ['BE', 3606.45], ['TRAIL', 3596.62]]) {
    const img = decodePngPixels(renderTradeChartPng({
      trade: sellTrade, candles: sampleCandles(), outcome, currentPrice: price,
    }));
    assert.ok(hasColor(img, complete), `fecho ${outcome} com seta COMPLETO`);
  }
});

test('sem velas reais válidas ou sem níveis, lança (nunca gráfico inventado)', () => {
  assert.throws(() => renderTradeChartPng({ trade: sellTrade, candles: [] }),
                /velas reais insuficientes/);
  assert.throws(() => renderTradeChartPng({ trade: sellTrade, candles: sampleCandles(5) }),
                /velas reais insuficientes/);
  assert.throws(() => renderTradeChartPng({
    trade: { ...sellTrade, tp3: null }, candles: sampleCandles(),
  }), /níveis da operação em falta/);
  // Velas inválidas são filtradas; as boas chegam.
  const dirty = [...sampleCandles(20), { t: 1, o: NaN, h: 1, l: 1, c: 1 },
                 { t: 2, o: 10, h: 5, l: 20, c: 10 }];
  assert.equal(cleanCandles(dirty).length, 20);
});

test('foto com fonte PAXG leva aviso ~20-25 no rodapé; OKX não leva', () => {
  assert.deepEqual(chartFooterLines('Kraken pública (PAXGUSD)', false), [
    'VELAS REAIS: KRAKEN PUBLICA (PAXGUSD)',
    'FONTE PAXG: NIVEIS PODEM DIFERIR ~20-25 DO XAUUSD DA CORRETORA',
  ]);
  assert.match(chartFooterLines('OKX pública (XAU-USDT-SWAP)', false)[1],
               /SELL: TP ABAIXO/);
  const paxg = renderTradeChartPng({
    trade: sellTrade, candles: sampleCandles(), outcome: 'OPEN',
    source: 'Kraken pública (PAXGUSD)',
  });
  const okx = renderTradeChartPng({
    trade: sellTrade, candles: sampleCandles(), outcome: 'OPEN',
    source: 'OKX pública (XAU-USDT-SWAP)',
  });
  assert.ok(!paxg.equals(okx), 'aviso PAXG desenhado na foto');
});

test('imagem OPERAÇÃO ENCERRADA: ganhámos/perdemos/breakeven só pelo R real', () => {
  const win = closedResultSummary({ trade: { ...sellTrade, tp1_hit: 1, tp2_hit: 1, tp3_hit: 1 },
    outcome: 'TP3', closedPrice: 3576.9, resultR: 2 });
  assert.equal(win.verdict, 'GANHAMOS');
  assert.equal(win.resultLabel, '+2.00R');
  assert.equal(win.tpLabel, 'TP1 + TP2 + TP3');
  const loss = closedResultSummary({ trade: sellTrade,
    outcome: 'SL', closedPrice: 3616.37, resultR: -1 });
  assert.equal(loss.verdict, 'PERDEMOS');
  assert.equal(loss.resultLabel, '-1.00R');
  assert.equal(loss.tpLabel, 'Nenhum TP');
  const be = closedResultSummary({ trade: { ...sellTrade, tp1_hit: 1 },
    outcome: 'BE', closedPrice: 3606.45, resultR: 0 });
  assert.equal(be.verdict, 'BREAKEVEN');
  assert.equal(be.resultLabel, '0.00R');
  // Sem R registado não se inventa veredito.
  assert.equal(closedResultSummary({ trade: sellTrade, outcome: 'SL' }).verdict,
               'SEM RESULTADO REGISTADO');

  for (const [outcome, price, r, color] of [
    ['TP3', 3576.9, 2, [22, 199, 132]],
    ['SL', 3616.37, -1, [234, 57, 67]],
    ['BE', 3606.45, 0, [245, 214, 120]],
  ]) {
    const png = renderClosedResultPng({ trade: { ...sellTrade, tp1_hit: 1 },
      outcome, closedPrice: price, resultR: r,
      source: 'Kraken pública (PAXGUSD)' });
    const img = decodePngPixels(png);
    assert.equal(img.width, CHART_WIDTH);
    assert.equal(img.height, CHART_HEIGHT);
    assert.ok(hasColor(img, color), `veredito ${outcome} com a cor certa`);
    assert.ok(hasColor(img, [139, 92, 246]), 'roxo BLACK DIAMOND');
    assert.ok(hasColor(img, [212, 175, 55]), 'dourado BLACK DIAMOND');
  }
});

test('etiquetas BUY/SELL só de momentos reais do journal, sem repaint', async () => {
  const { journalMarkers } = await import('./trade-chart.js');
  const cs = sampleCandles(80);
  const t0 = cs[0].t;
  const markers = [
    { signalId: 'a', direction: 'BUY', at: new Date(t0 + 10 * 900000).toISOString(), entry: 3600 },
    { signalId: 'b', direction: 'SELL', at: new Date(t0 + 40 * 900000).toISOString(), entry: 3610 },
    { signalId: 'a', direction: 'BUY', at: new Date(t0 + 10 * 900000).toISOString() }, // duplicado
    { direction: 'BUY' }, // sem hora registada: fora
    { direction: 'LONG', at: new Date(t0 + 20 * 900000).toISOString() }, // direção inválida
    { direction: 'SELL', at: new Date(t0 - 900000).toISOString() }, // antes da janela
    { direction: 'BUY', at: new Date(t0 + 200 * 900000).toISOString() }, // depois da janela
  ];
  const got = journalMarkers(markers, cs);
  assert.deepEqual(got.map((m) => [m.direction, m.candleIndex]),
                   [['BUY', 10], ['SELL', 40]]);
  assert.deepEqual(journalMarkers(null, cs), []);
  assert.deepEqual(journalMarkers(markers, []), []);

  // Com marcadores reais a foto muda (etiquetas desenhadas); sem
  // marcadores nem hora da operação, nenhuma etiqueta é inventada.
  const withLabels = renderTradeChartPng({
    trade: sellTrade, candles: cs, outcome: 'OPEN', markers,
  });
  const noTime = { ...sellTrade, created_at: null };
  const without = renderTradeChartPng({
    trade: noTime, candles: cs, outcome: 'OPEN', markers: [],
  });
  assert.ok(!withLabels.equals(without));
  // A própria operação confirmada ganha a sua etiqueta mesmo sem lista.
  const own = renderTradeChartPng({ trade: sellTrade, candles: cs, outcome: 'OPEN' });
  assert.ok(!own.equals(without));
});
