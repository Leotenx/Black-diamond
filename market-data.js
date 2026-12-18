// Fontes públicas gratuitas de mercado — sem preços inventados.
//
// Ouro: OKX pública XAU-USDT-SWAP é a fonte primária (preço alinhado com
// o XAUUSD spot/corretora). PAXG (Binance/Kraken) é só fallback: o token
// PAXG negoceia ~19–20 abaixo do spot e a Kraken acrescenta ~3–4, por
// isso qualquer sinal/preço/foto vindo de PAXG leva aviso obrigatório.
// BTC mantém Binance pública com fallback Kraken.
import { validateCandles } from './indicators.js';

export const PAXG_SOURCE_WARNING =
  'fonte PAXG: níveis podem diferir ~20–25 do XAUUSD da corretora';
export const OKX_GOLD_SOURCE = 'OKX pública (XAU-USDT-SWAP)';

// Classe de fonte para nunca misturar níveis de uma com preço de outra
// (ex.: operação aberta em PAXG não pode fechar com preço OKX, ~25 acima).
export function sourceClassFor(source) {
  const s = String(source || '').toUpperCase();
  if (s.includes('OKX') || s.includes('XAU-USDT-SWAP')) return 'OKX';
  if (s.includes('PAXG')) return 'PAXG';
  return null;
}
export const isPaxgSource = (source) => sourceClassFor(source) === 'PAXG';
export const sourceWarningFor = (source) =>
  isPaxgSource(source) ? PAXG_SOURCE_WARNING : null;

// Qualidade de dados 5.0: ordena, remove duplicados e velas incoerentes.
export function cleanMarketCandles(raw) {
  const byT = new Map();
  for (const k of raw || []) {
    const c = { t: Number(k.t), o: Number(k.o), h: Number(k.h),
                l: Number(k.l), c: Number(k.c), v: Number(k.v) };
    if ([c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) && c.c > 0 &&
        c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c) && c.h >= c.l) {
      byT.set(c.t, c);
    }
  }
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

// OKX v5 pública, sem chave:
// GET /api/v5/market/candles?instId=XAU-USDT-SWAP&bar=30m&limit=200
// -> { code:"0", msg:"", data:[[ts,o,h,l,c,vol,volCcy,volCcyQuote,confirm],...] }
// Velas da mais recente para a mais antiga; bar: 30m, 1H, 4H, 1Dutc.
export const OKX_BAR_FOR_TIMEFRAME = {
  '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1Dutc',
};
export function parseOkxCandles(payload) {
  if (!payload || String(payload.code) !== '0' || !Array.isArray(payload.data)) {
    throw new Error(`OKX indisponível${payload?.msg ? `: ${payload.msg}` : ''}`);
  }
  return cleanMarketCandles(payload.data.map((k) => ({
    t: Number(k?.[0]), o: Number(k?.[1]), h: Number(k?.[2]),
    l: Number(k?.[3]), c: Number(k?.[4]),
    // volCcy (quantidade do subjacente) é mais comparável que contratos.
    v: Number.isFinite(Number(k?.[6])) ? Number(k[6]) : Number(k?.[5]),
  })));
}

export function parseBinanceCandles(raw) {
  if (!Array.isArray(raw)) throw new Error('Binance indisponível');
  return cleanMarketCandles(raw.map((k) => ({
    t: Number(k?.[0]), o: Number(k?.[1]), h: Number(k?.[2]),
    l: Number(k?.[3]), c: Number(k?.[4]), v: Number(k?.[5]),
  })));
}

export function parseKrakenCandles(payload) {
  const raw = Object.values(payload?.result || {}).find(Array.isArray);
  if (!raw) throw new Error('Kraken indisponível');
  return cleanMarketCandles(raw.map((k) => ({
    t: Number(k?.[0]) * 1000, o: Number(k?.[1]), h: Number(k?.[2]),
    l: Number(k?.[3]), c: Number(k?.[4]), v: Number(k?.[6]),
  })));
}

export function createMarketData({ fetchImpl = fetch, now = Date.now,
                                   cacheMs = 60000 } = {}) {
  const cache = new Map();

  function assertCandles(cs, tf) {
    const v = validateCandles(cs, tf, now());
    if (!v.ok) {
      throw new Error('Dados de mercado inválidos/desatualizados: ' +
                      v.issues.join('; '));
    }
  }

  async function fetchJson(url) {
    const r = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  function finish(data, source, tf, opts) {
    if (data.length < 60) throw new Error('poucos dados');
    // Velas antigas reais só servem para foto de fecho (allowStale), nunca
    // para abrir sinal nem disparar TP/SL.
    if (!opts.allowStale) assertCandles(data, tf);
    return { candles: data, source, sourceClass: sourceClassFor(source),
             sourceWarning: sourceWarningFor(source) };
  }

  async function fromOkxGold(tf, opts) {
    const bar = OKX_BAR_FOR_TIMEFRAME[tf];
    if (!bar) throw new Error(`timeframe sem mapeamento OKX: ${tf}`);
    const limit = Math.min(300, Math.max(60, Number(opts.limit) || 200));
    const after = opts.before ? `&after=${Number(opts.before)}` : '';
    const url = 'https://www.okx.com/api/v5/market/candles' +
      `?instId=XAU-USDT-SWAP&bar=${encodeURIComponent(bar)}&limit=${limit}${after}`;
    return finish(parseOkxCandles(await fetchJson(url)), OKX_GOLD_SOURCE, tf, opts);
  }

  async function fromBinance(asset, tf, opts) {
    const interval = { '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d' }[tf];
    const sym = asset === 'BTCUSD' ? 'BTCUSDT' : 'PAXGUSDT';
    // api/fapi dão 451 a partir do Render; data-api é o espelho público.
    const bases = asset === 'BTCUSD'
      ? ['https://api.binance.com/api/v3/klines',
         'https://fapi.binance.com/fapi/v1/klines',
         'https://data-api.binance.vision/api/v3/klines']
      : ['https://data-api.binance.vision/api/v3/klines',
         'https://api.binance.com/api/v3/klines',
         'https://fapi.binance.com/fapi/v1/klines'];
    let lastErr;
    for (const base of bases) {
      try {
        const raw = await fetchJson(
          `${base}?symbol=${sym}&interval=${interval}&limit=${Math.min(1000, Math.max(60, Number(opts.limit) || 200))}` +
          (opts.before ? `&endTime=${Number(opts.before)}` : ''));
        return finish(parseBinanceCandles(raw),
                      `Binance pública (${sym})`, tf, opts);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Binance indisponível');
  }

  async function fromKraken(asset, tf, opts) {
    const pair = asset === 'BTCUSD' ? 'XBTUSD' : 'PAXGUSD';
    const mins = { '30m': 30, '1h': 60, '4h': 240, '1d': 1440 }[tf];
    const j = await fetchJson(
      `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${mins}`);
    return finish(parseKrakenCandles(j), `Kraken pública (${pair})`, tf, opts);
  }

  // opts.sourceClass ('OKX'|'PAXG') força a mesma classe da operação/sinal
  // (preço TP/SL, foto do fecho, timeframe maior): nunca mistura fontes.
  async function candles(asset, tf, opts = {}) {
    const wanted = asset === 'XAUUSD' ? sourceClassFor(opts.sourceClass) : null;
    const key = `${asset}|${tf}|${wanted || 'auto'}|${opts.limit || ''}|${opts.before || ''}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < cacheMs) {
      if (opts.allowStale) return hit.data;
      try { assertCandles(hit.data.candles, tf); return hit.data; }
      catch { cache.delete(key); } // stale em cache: refetch, não serve
    }

    const attempts = asset === 'XAUUSD'
      ? wanted === 'OKX' ? [() => fromOkxGold(tf, opts)]
        : wanted === 'PAXG' ? [() => fromBinance(asset, tf, opts),
                               () => fromKraken(asset, tf, opts)]
        : [() => fromOkxGold(tf, opts),
           () => fromBinance(asset, tf, opts),
           () => fromKraken(asset, tf, opts)]
      : [() => fromBinance(asset, tf, opts),
         () => fromKraken(asset, tf, opts)];

    let lastErr;
    for (const attempt of attempts) {
      try {
        const out = await attempt();
        cache.set(key, { at: now(), data: out });
        return out;
      } catch (e) { lastErr = e; }
    }
    throw new Error('Fonte de mercado indisponível neste momento' +
                    (lastErr ? ` (${lastErr.message})` : ''));
  }

  // Histórico público gratuito paginado para backtest (allowStale: velas
  // antigas reais, nunca para abrir sinal). Páginas para trás no tempo.
  async function history(asset, tf, pages = 4) {
    let all = [], before = null, source = null, sourceWarning = null;
    for (let page = 0; page < pages; page++) {
      const out = await candles(asset, tf, { allowStale: true,
        limit: asset === 'XAUUSD' ? 300 : 1000, before });
      source = out.source; sourceWarning = out.sourceWarning;
      const fresh = out.candles.filter((c) => !all.some((x) => x.t === c.t));
      if (!fresh.length) break;
      all = [...fresh, ...all].sort((a, b) => a.t - b.t);
      before = all[0].t - 1;
      if (out.candles.length < 60) break;
    }
    return { candles: all, source, sourceWarning };
  }
  return { candles, history };
}
