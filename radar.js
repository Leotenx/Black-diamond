// BLACK DIAMOND — Radar de oportunidades, briefing macro e plano
// operacional (fotos 22 dez). Só XAU/USD e BTC/USD, só dados reais que o
// motor já calculou (indicators.js) + notícias RSS/calendário reais
// (news.js). Nada aqui inventa ativos, preços, eventos ou notícias:
// fonte em baixo = campo indisponível/null, nunca preenchido a olho.
// Confidence continua a ser pontuação técnica, não probabilidade.

import { confirmedPatternTriggers } from './indicators.js';

const ASSETS = ['XAUUSD', 'BTCUSD'];
const label = (a) => a === 'XAUUSD' ? 'XAU/USD (Ouro)' : 'BTC/USD';
const num = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
const round = (v, d = 2) => v === null ? null : +v.toFixed(d);

// Notícias que falam do ativo (etiquetas reais do RSS) nas últimas 24h.
function matchingNews(news, asset, now) {
  const tag = asset === 'XAUUSD' ? 'Ouro' : 'BTC';
  return (news?.items || []).filter((n) => (n.tags || []).includes(tag) &&
    (!n.publishedAt || now - Date.parse(n.publishedAt) <= 24 * 3600e3))
    .slice(0, 3);
}
function nextEvent(calendar, now) {
  return (calendar?.upcoming || []).find((e) => Date.parse(e.at) >= now - 30 * 60e3) || null;
}

// Relevância = só leitura dos números reais do cartão: confiança,
// checklist líquido, volatilidade (ATR%), volume relativo fiável e
// espaço até ao nível. Não é promessa de movimento nem de lucro.
export function relevanceScore(s) {
  if (!s || s.unavailable) return null;
  const ind = s.indicators || {};
  const fav = s.checklistSummary?.favorable ?? 0;
  const against = s.checklistSummary?.against ?? 0;
  let score = (s.confidenceScore ?? 50) + (fav - against) * 4;
  if (num(ind.volatilityPercentile) !== null)
    score += Math.min(10, ind.volatilityPercentile / 10);
  if (ind.volumeReliable && num(ind.volumeRatio) !== null)
    score += Math.min(8, Math.max(-4, (ind.volumeRatio - 1) * 4));
  const room = s.direction === 'BUY' ? ind.roomToResistanceAtr : ind.roomToSupportAtr;
  if (num(room) !== null) score += room >= 0.8 ? 5 : room < 0.35 ? -10 : 0;
  if (ind.entryTrigger) score += 5;
  // Escala fechada 0–100: bónus não podem criar um score impossível
  // nem ser lidos como probabilidade.
  return round(Math.max(0, Math.min(100, score)), 1);
}

export function setupBlockers(s, calendar, now = Date.now()) {
  if (!s || s.unavailable) return ['dados indisponíveis'];
  const ind = s.indicators || {};
  const fav = s.checklistSummary?.favorable ?? 0;
  const against = s.checklistSummary?.against ?? 0;
  const ev = nextEvent(calendar, now);
  const blockers = [];
  // Sem filtro de qualidade: só padrão das fotos/candles confirmado
  // conta; confiança/checklist são só informação no radar.
  const triggers = confirmedPatternTriggers(s);
  if (triggers.against.length)
    blockers.push(`padrão confirmado contra (${triggers.against.join('; ')})`);
  if (!triggers.favor.length)
    blockers.push('sem padrão das fotos/candles confirmado a favor');
  if (ev && Math.abs(Date.parse(ev.at) - now) <= 30 * 60e3)
    blockers.push(`blackout de notícia USD: ${ev.title}`);
  if (s.sourceWarning) blockers.push('fonte com desvio face à corretora');
  return blockers;
}

export function buildRadar(signals, news, calendar, now = Date.now()) {
  const usable = (signals || []).filter((s) => ASSETS.includes(s.asset));
  const setups = usable.filter((s) => !s.unavailable).map((s) => {
    const ind = s.indicators || {};
    const ev = nextEvent(calendar, now);
    const rel = matchingNews(news, s.asset, now);
    return {
      asset: s.asset, assetLabel: label(s.asset), timeframe: s.timeframe,
      direction: s.direction, confidenceScore: s.confidenceScore,
      relevance: relevanceScore(s),
      whyAttention: [
        `Confiança técnica ${s.confidenceScore}/100 · checklist ${s.checklistSummary?.favorable ?? '—'}/6 a favor, ${s.checklistSummary?.against ?? '—'} contra`,
        `Estrutura: ${ind.structure || '—'} · regime ${ind.regime || '—'} · sessão ${ind.session || '—'} (volatilidade ${ind.sessionVolatility || '—'})`,
        ind.atrPct != null ? `Volatilidade ATR ${ind.atrPct}% do preço (percentil ${ind.volatilityPercentile ?? '—'})` : null,
        ind.volumeReliable && ind.volumeRatio != null
          ? `Volume ${ind.volumeRatio}× a mediana` : 'Volume sem leitura fiável nesta fonte',
        ind.entryTrigger ? `Gatilho: ${ind.entryTrigger}` : 'Sem gatilho confirmado neste momento',
      ].filter(Boolean),
      // O que pode mexer: evento real do calendário / notícia real /
      // gatilho técnico real. Sem nenhum, diz-se que não há catalisador
      // identificado — não se inventa um.
      mover: ev ? { kind: 'calendario', text: `${ev.title} (USD, alto impacto) às ${ev.at}` }
        : rel.length ? { kind: 'noticia', text: rel[0].title, source: rel[0].source, url: rel[0].url }
        : ind.entryTrigger ? { kind: 'tecnico', text: `Confirmação do gatilho: ${ind.entryTrigger}` }
        : { kind: 'nenhum', text: 'Sem catalisador identificado nas fontes atuais' },
      monitorLevels: {
        support: ind.support ?? null, resistance: ind.resistance ?? null,
        structuralLevel: ind.structuralLevel ?? null,
        entryTrigger: ind.entryTrigger ?? null,
      },
      // Radar só VIP pago: nunca expor Entry/SL/TP bloqueados. A
      // invalidação exata só aparece depois de desbloquear o sinal.
      invalidation: 'Invalidação exata e SL só depois de desbloquear o sinal; vigiar suporte/resistência e perda do gatilho.',
      blockers: setupBlockers(s, calendar, now),
      source: s.source || null, sourceWarning: s.sourceWarning || null,
      news: rel.map((n) => ({ title: n.title, source: n.source, url: n.url, publishedAt: n.publishedAt })),
    };
  }).sort((a, b) => b.relevance - a.relevance);

  // Força relativa só entre os dois ativos reais: média do score com
  // sinal dos cartões disponíveis. Sem cartões, fica null.
  const relativeStrength = ASSETS.map((asset) => {
    const rows = usable.filter((s) => s.asset === asset && !s.unavailable);
    if (!rows.length) return { asset, assetLabel: label(asset), avgScore: null, bias: null, cards: 0 };
    const avg = rows.reduce((x, s) => x + (s.score ?? 0), 0) / rows.length;
    return { asset, assetLabel: label(asset), avgScore: round(avg, 1),
      bias: avg > 10 ? 'alta' : avg < -10 ? 'baixa' : 'neutro', cards: rows.length };
  });

  return {
    scope: 'Só XAU/USD e BTC/USD (30m/1h/4h). Não há 5 ativos: o radar ordena os setups reais dos dois ativos.',
    // Top 5 setups elegíveis (ativo+timeframe), não 5 ativos
    // inventados. Setups bloqueados ficam separados, nunca no topo.
    top: setups.filter((x) => !x.blockers.length).slice(0, 5),
    excluded: setups.filter((x) => x.blockers.length).map((x) => ({
      asset: x.asset, assetLabel: x.assetLabel, timeframe: x.timeframe,
      direction: x.direction, confidenceScore: x.confidenceScore,
      relevance: x.relevance, blockers: x.blockers,
      sourceWarning: x.sourceWarning,
    })),
    unavailable: usable.filter((s) => s.unavailable)
      .map((s) => ({ asset: s.asset, timeframe: s.timeframe, error: s.error || 'indisponível' })),
    relativeStrength,
    honesty: 'Relevância ordena atenção técnica (confiança, checklist, volatilidade, volume, espaço). Não é probabilidade de lucro nem garantia de movimento.',
  };
}

const GEO = /\b(war|geopolit|tariff|sanction|oil|opec|middle east|ukraine|russia|china|election)\b/i;
const CORP = /\b(earnings|etf|sec\b|regulation|exchange|halving|institutional|treasury company)\b/i;

export function buildMacroBriefing(news, calendar, now = Date.now()) {
  const seenTitles = new Set();
  const items = (news?.items || []).filter((n) => {
    const key = String(n.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seenTitles.has(key)) return false;
    seenTitles.add(key); return true;
  });
  const events = (calendar?.upcoming || []).slice(0, 10).map((e) => ({
    event: e.title, at: e.at,
    // Hora de Lisboa (utilizador em Portugal), não Brasília da foto.
    atLisbon: new Date(e.at).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' }),
    currency: e.currency, impact: e.impact,
    forecast: e.forecast || null, previous: e.previous || null,
    affectedAssets: ['XAU/USD', 'BTC/USD'],
    // Consequência só condicional e genérica: direção depende da
    // surpresa face à previsão — nunca prever o número nem a direção.
    possibleConsequence: 'Evento USD de alto impacto: pode aumentar a volatilidade do ouro e do BTC; a direção depende da surpresa face à previsão, não é previsível aqui.',
    blackout: Math.abs(Date.parse(e.at) - now) <= 30 * 60e3,
  }));
  const fact = (n) => ({ title: n.title, source: n.source, url: n.url,
    publishedAt: n.publishedAt, tags: n.tags || [] });
  return {
    // Factos confirmados = só o que as fontes RSS publicaram, com link.
    confirmedFacts: items.slice(0, 10).map(fact),
    geopolitical: items.filter((n) => GEO.test(`${n.title} ${n.summary || ''}`)).slice(0, 5).map(fact),
    sector: items.filter((n) => CORP.test(`${n.title} ${n.summary || ''}`)).slice(0, 5).map(fact),
    sectorNote: 'Resultados corporativos B3 não se aplicam: o BLACK DIAMOND só cobre XAU/USD e BTC/USD.',
    events,
    calendarUnavailable: Boolean(calendar?.unavailable),
    calendarStale: Boolean(calendar?.stale),
    calendarUpdatedAt: calendar?.updatedAt || null,
    calendarError: calendar?.error || null,
    calendarSource: calendar?.source || null,
    newsUnavailable: Boolean(news?.unavailable),
    sourcesOk: news?.sourcesOk || [], sourcesFailed: news?.sourcesFailed || [],
    // Expectativas separadas dos factos: previsão/anterior do calendário.
    expectations: events.filter((e) => e.forecast || e.previous)
      .map((e) => ({ event: e.event, atLisbon: e.atLisbon, forecast: e.forecast, previous: e.previous })),
    topAttention: events.slice(0, 3).map((e) => ({
      event: e.event, atLisbon: e.atLisbon,
      why: e.blackout ? 'Dentro da janela de blackout ±30 min: novos sinais VIP retidos.'
        : 'Evento USD de alto impacto próximo: vigiar volatilidade antes de operar.' })),
    honesty: 'Sem itens numa categoria = nada nas fontes atuais, não prova de que nada existe. Nunca inventamos eventos nem notícias.',
  };
}

// Plano operacional de um cartão real. capital/riskPct só se o
// utilizador os der; sem eles, tamanho fica fórmula, sem valores.
export function buildOperationalPlan(signal, options = {}) {
  const { capital = null, riskPct = null, eurUsd = null, calendar = null, now = Date.now(), revealLevels = false } = options;
  if (!signal || signal.unavailable || !ASSETS.includes(signal.asset)) {
    return { available: false, asset: signal?.asset || null,
      recommendation: 'Não operar: sem dados reais deste ativo/timeframe neste momento.' };
  }
  const ind = signal.indicators || {};
  const fav = signal.checklistSummary?.favorable ?? 0;
  const against = signal.checklistSummary?.against ?? 0;
  const ev = nextEvent(calendar, now);
  const blackout = ev && Math.abs(Date.parse(ev.at) - now) <= 30 * 60e3 ? ev : null;

  const blockers = setupBlockers(signal, calendar, now);

  const riskDist = Math.abs(signal.entry - signal.stopLoss);
  const contractSize = signal.asset === 'XAUUSD' ? 100 : 1; // contrato comum; corretora manda
  const minLot = 0.01, lotStep = 0.01;
  let position = { formula: 'risco USD = capital € × risco% × EUR/USD; lote = risco USD ÷ (distância SL × contrato)',
    capital: num(capital), riskPct: num(riskPct), eurUsd: num(eurUsd),
    riskAmount: null, riskAmountUsd: null, units: null, lot: null,
    rawLot: null, minLot, lotStep, belowMinimum: false,
    actualRiskAmount: null, notional: null, notionalUsd: null,
    note: 'Indica capital, risco % e cotação EUR/USD atual para converter o risco em euros para o ativo cotado em dólar. Sem isso não calculamos lote.' };
  if (num(capital) > 0 && num(riskPct) > 0 && riskPct <= 100 && riskDist > 0) {
    const riskAmount = capital * riskPct / 100;
    if (num(eurUsd) > 0) {
      const riskAmountUsd = riskAmount * eurUsd;
      const units = riskAmountUsd / riskDist;
      const rawLot = units / contractSize;
      // Arredondar sempre para baixo ao passo comum 0.01: arredondar
      // para cima ultrapassaria o risco escolhido.
      const lot = Math.floor((rawLot + 1e-12) / lotStep) * lotStep;
      const belowMinimum = lot < minLot;
      const actualRiskUsd = belowMinimum ? minLot * contractSize * riskDist
        : lot * contractSize * riskDist;
      position = { ...position, riskAmount: round(riskAmount),
        riskAmountUsd: round(riskAmountUsd), units: round(units, 6),
        rawLot: round(rawLot, 6), lot: belowMinimum ? null : round(lot, 2),
        belowMinimum, actualRiskAmount: round(actualRiskUsd / eurUsd),
        notionalUsd: belowMinimum ? null : round(lot * contractSize * signal.entry),
        notional: belowMinimum ? null : round(lot * contractSize * signal.entry / eurUsd),
        note: belowMinimum
          ? `Lote calculado abaixo do mínimo comum 0.01: não abrir. Com 0.01 o risco seria ≈${round(actualRiskUsd / eurUsd)} €, acima dos ${round(riskAmount)} € escolhidos. Confirmar contrato/lote mínimo na corretora.`
          : 'Lote arredondado para baixo ao passo 0.01 (contrato comum XAU 100 onças / BTC 1 BTC). Confirmar contrato, lote mínimo/passo e spread na corretora; slippage pode aumentar a perda.' };
    } else {
      position = { ...position, riskAmount: round(riskAmount) };
    }
  }

  return {
    available: true, asset: signal.asset, assetLabel: label(signal.asset),
    timeframe: signal.timeframe, direction: signal.direction,
    thesis: [
      `Direção ${signal.direction} com confiança técnica ${signal.confidenceScore}/100 (pontuação, não probabilidade)`,
      `Checklist ${fav}/6 a favor, ${against} contra · estrutura ${ind.structure || '—'} · regime ${ind.regime || '—'}`,
      ...(signal.reasons || []).slice(0, 4),
    ],
    entryCondition: ind.entryTrigger
      ? `Gatilho confirmado: ${ind.entryTrigger}.${revealLevels ? ` Entrada de referência ${signal.entry}.` : ' Entry exata só depois de desbloquear.'}`
      : 'Aguardar gatilho confirmado (rompimento forte, pullback+reteste, padrão/Smart Money confirmado). Sem gatilho, não entrar.',
    invalidation: revealLevels
      ? (ind.structuralLevel != null
        ? `Nível estrutural ${ind.structuralLevel}; stop técnico operacional em ${signal.stopLoss} (base ${ind.stopLossBasis || 'ATR'}) — é ele que invalida primeiro.`
        : `Stop técnico em ${signal.stopLoss} (base ${ind.stopLossBasis || 'ATR'}); sem nível estrutural identificado.`)
      : 'SL/invalidação exatos só depois de desbloquear o sinal.',
    levelsLocked: !revealLevels,
    entry: revealLevels ? signal.entry : null,
    stopLoss: revealLevels ? signal.stopLoss : null,
    targets: revealLevels
      ? { tp1: signal.takeProfit1, tp2: signal.takeProfit2, tp3: signal.takeProfit3 }
      : { tp1: null, tp2: null, tp3: null },
    riskReward: signal.riskReward,
    riskDistance: revealLevels ? round(riskDist, signal.asset === 'BTCUSD' ? 1 : 2) : null,
    position,
    cancelIf: [
      'Preço fechar além do nível de invalidação/SL antes da entrada',
      'Blackout de notícia USD de alto impacto (±30 min) ou evento iminente sem plano para a volatilidade',
      'Padrão confirmado virar contra ou deixar de estar confirmado na vela fechada seguinte',
      'Dados desatualizados/fonte em baixo, ou fonte PAXG com desvio face à corretora',
      'Spread/slippage da corretora comerem parte relevante do risco planeado',
    ],
    blockers,
    recommendation: blockers.length
      ? `Não operar agora: ${blockers.join('; ')}.`
      : 'Plano válido pelos critérios atuais — decisão final e risco são do utilizador; sem garantia de resultado.',
    source: signal.source || null, sourceWarning: signal.sourceWarning || null,
  };
}
