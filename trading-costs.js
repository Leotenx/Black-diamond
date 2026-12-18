// Estimativa HONESTA de spread + slippage (ida e volta), por ativo e
// hora/sessão. Não é o spread real de nenhuma corretora — é um custo
// estimado aplicado ao journal e ao backtest para os resultados em R
// não fingirem execução perfeita. Sem corretora ligada, o custo real
// pode ser maior ou menor.
import { sessionContext } from './indicators.js';

export function estimateTradingCost(asset, timestamp = Date.now()) {
  const sess = sessionContext(timestamp, asset);
  const d = new Date(Number(timestamp));
  const weekend = [0, 6].includes(d.getUTCDay());
  let spread, slippage;
  if (asset === 'XAUUSD') {
    if (weekend) { spread = 1.2; slippage = 0.4; }
    else if (sess.overlap) { spread = 0.25; slippage = 0.08; }
    else if (sess.london || sess.newYork) { spread = 0.35; slippage = 0.12; }
    else { spread = 0.7; slippage = 0.25; }
  } else { // BTCUSD
    if (sess.overlap || sess.newYork) { spread = 18; slippage = 8; }
    else if (sess.london) { spread = 22; slippage = 10; }
    else { spread = 30; slippage = 15; }
  }
  return { asset, spread, slippage, total: +(spread + slippage).toFixed(4),
           session: sess.label, volatility: sess.volatility, weekend,
           note: 'estimativa de spread+slippage ida e volta, não é cotação de corretora' };
}

// Custo em R: custo total estimado / distância de risco (entry→SL).
export function costInR(asset, timestamp, riskDistance) {
  const risk = Math.abs(Number(riskDistance));
  if (!Number.isFinite(risk) || risk <= 0) return null;
  const cost = estimateTradingCost(asset, timestamp);
  return { ...cost, riskDistance: risk, costR: +(cost.total / risk).toFixed(4) };
}

export function netResultR(grossR, asset, timestamp, riskDistance) {
  const c = costInR(asset, timestamp, riskDistance);
  if (c === null || !Number.isFinite(Number(grossR))) return null;
  return +(Number(grossR) - c.costR).toFixed(4);
}
