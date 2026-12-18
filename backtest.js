// Backtest walk-forward honesto com histórico público gratuito (mesmas
// fontes do site: OKX/Binance/Kraken públicas). Sem lookahead: em cada
// vela fechada analisa só até essa vela, aplica o mesmo filtro VIP
// (assessVipMoment) e simula a gestão real (parciais em terços,
// breakeven no TP1, protegido no TP1 após TP2). Custos estimados de
// spread+slippage entram no resultado líquido. Limites declarados no
// relatório: passado não garante futuro, sem order flow/spread real da
// corretora, ambiguidade intra-vela resolve-se contra nós (SL primeiro).
import { analyze } from './indicators.js';
import { assessVipMoment } from './telegram-vip.js';
import { costInR } from './trading-costs.js';

export function simulateTrade(signal, future, maxHold = 96) {
  const s = signal.direction === 'BUY' ? 1 : -1;
  const entry = Number(signal.entry), sl0 = Number(signal.stopLoss);
  const tps = [signal.takeProfit1, signal.takeProfit2, signal.takeProfit3].map(Number);
  const risk = Math.abs(entry - sl0);
  if (!(risk > 0) || !tps.every(Number.isFinite)) return null;
  let activeStop = sl0, tpHit = 0, grossR = 0, remaining = 1, outcome = 'TIMEOUT';
  let closedAt = null, closedPrice = null;
  const bars = future.slice(0, maxHold);
  for (const bar of bars) {
    // Conservador: se SL e TP tocam na mesma vela, assume SL primeiro.
    const stopTouched = s > 0 ? bar.l <= activeStop : bar.h >= activeStop;
    if (stopTouched) {
      const finalR = s * (activeStop - entry) / risk;
      grossR += remaining * finalR; remaining = 0;
      outcome = tpHit >= 2 ? 'TRAIL' : tpHit >= 1 ? 'BE' : 'SL';
      closedAt = bar.t; closedPrice = activeStop; break;
    }
    while (tpHit < 3 && (s > 0 ? bar.h >= tps[tpHit] : bar.l <= tps[tpHit])) {
      tpHit++;
      grossR += (1 / 3) * tpHit; remaining -= 1 / 3;
      if (tpHit === 1) activeStop = entry;
      if (tpHit === 2) activeStop = tps[0];
      if (tpHit === 3) { outcome = 'TP3'; remaining = 0; closedAt = bar.t; closedPrice = tps[2]; }
    }
    if (remaining <= 0) break;
  }
  if (remaining > 0 && bars.length) {
    const lastBar = bars.at(-1);
    grossR += remaining * s * (lastBar.c - entry) / risk;
    closedAt = lastBar.t; closedPrice = lastBar.c;
  }
  const cost = costInR(signal.asset, signal.createdAt ? Date.parse(signal.createdAt) : (future[0]?.t ?? Date.now()), risk);
  const costR = cost ? cost.costR : 0;
  return { asset: signal.asset, timeframe: signal.timeframe, direction: signal.direction,
    entry, stopLoss: sl0, tp1: tps[0], tp2: tps[1], tp3: tps[2], outcome, tpHit,
    grossR: +grossR.toFixed(3), costR, netR: +(grossR - costR).toFixed(3),
    costEstimate: cost, openedAt: signal.createdAt || null,
    closedAt: closedAt ? new Date(closedAt).toISOString() : null, closedPrice };
}

export function runBacktest({ asset, timeframe, candles, source = null,
                              minHistory = 120, maxHold = 96, step = 1 } = {}) {
  const cs = (candles || []).filter((c) => c && [c.t, c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t);
  const trades = [];
  let openUntil = -1, attempts = 0, retained = 0;
  for (let i = minHistory; i < cs.length - 1; i += step) {
    if (i <= openUntil) continue;
    attempts++;
    let signal;
    try { signal = analyze(asset, timeframe, cs.slice(0, i + 1), { now: cs[i].t }); }
    catch { retained++; continue; }
    const verdict = assessVipMoment(signal);
    if (!verdict.ok) { retained++; continue; }
    const trade = simulateTrade(signal, cs.slice(i + 1), maxHold);
    if (!trade) { retained++; continue; }
    trades.push(trade);
    const heldBars = Math.max(1, cs.findIndex((c) => c.t === Date.parse(trade.closedAt)) - i);
    openUntil = i + heldBars;
  }
  const net = trades.map((t) => t.netR), gross = trades.map((t) => t.grossR);
  const sum = (a) => +a.reduce((x, y) => x + y, 0).toFixed(2);
  let equity = 0, peak = 0, maxDrawdownR = 0;
  for (const r of net) { equity += r; peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity); }
  const wins = net.filter((r) => r > 0), losses = net.filter((r) => r < 0);
  return {
    asset, timeframe, source,
    period: cs.length ? { from: new Date(cs[0].t).toISOString(),
                          to: new Date(cs.at(-1).t).toISOString(), candles: cs.length } : null,
    attempts, retained, trades: trades.length,
    wins: wins.length, losses: losses.length, breakeven: net.length - wins.length - losses.length,
    winRate: trades.length ? +(wins.length / trades.length * 100).toFixed(1) : null,
    grossR: sum(gross), costR: +trades.reduce((x, t) => x + t.costR, 0).toFixed(2),
    netR: sum(net),
    avgNetR: trades.length ? +(sum(net) / trades.length).toFixed(3) : null,
    profitFactor: losses.length ? +(sum(wins) / Math.abs(sum(losses))).toFixed(2) : null,
    maxDrawdownR: +maxDrawdownR.toFixed(2),
    outcomes: trades.reduce((m, t) => ((m[t.outcome] = (m[t.outcome] || 0) + 1), m), {}),
    sampleTrades: trades.slice(-10),
    honesty: [
      'Histórico público gratuito da mesma fonte do site; período curto pode não representar o mercado.',
      'Walk-forward sem lookahead, mesmo filtro VIP, gestão em terços com breakeven/protegido.',
      'Custos de spread+slippage são ESTIMATIVAS por ativo/hora, não o spread real de uma corretora.',
      'Ambiguidade intra-vela (SL e TP na mesma vela) resolvida contra a operação (SL primeiro).',
      'Sem order flow, sem notícias/blackout históricos, sem execução real. Passado não garante futuro.',
    ],
  };
}
