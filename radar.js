// BLACK DIAMOND — Radar de oportunidades, briefing macro e plano
// operacional (fotos 22 dez). Só XAU/USD e BTC/USD, só dados reais que o
// motor já calculou (indicators.js) + notícias RSS/calendário reais
// (news.js). Nada aqui inventa ativos, preços, eventos ou notícias:
// fonte em baixo = campo indisponível/null, nunca preenchido a olho.
// Confidence continua a ser pontuação técnica, não probabilidade.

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
  return round(score, 1);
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
      invalidation: ind.structuralLevel != null
        ? `Nível estrutural ${ind.structuralLevel}; o SL do plano (${s.stopLoss}) é a invalidação operacional que dispara primeiro`
        : `SL do plano em ${s.stopLoss} (${ind.stopLossBasis || 'ATR'}); sem nível estrutural mais próximo identificado`,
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
    // Top 5 setups (ativo+timeframe), não 5 ativos inventados.
    top: setups.slice(0, 5),
    unavailable: usable.filter((s) => s.unavailable)
      .map((s) => ({ asset: s.asset, timeframe: s.timeframe, error: s.error || 'indisponível' })),
    relativeStrength,
    honesty: 'Relevância ordena atenção técnica (confiança, checklist, volatilidade, volume, espaço). Não é probabilidade de lucro nem garantia de movimento.',
  };
}

const GEO = /\b(war|geopolit|tariff|sanction|oil|opec|middle east|ukraine|russia|china|election)\b/i;
const CORP = /\b(earnings|etf|sec\b|regulation|exchange|halving|institutional|treasury company)\b/i;

export function buildMacroBriefing(news, calendar, now = Date.now()) {
  const items = news?.items || [];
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
  const { capital = null, riskPct = null, calendar = null, now = Date.now() } = options;
  if (!signal || signal.unavailable || !ASSETS.includes(signal.asset)) {
    return { available: false, asset: signal?.asset || null,
      recommendation: 'Não operar: sem dados reais deste ativo/timeframe neste momento.' };
  }
  const ind = signal.indicators || {};
  const fav = signal.checklistSummary?.favorable ?? 0;
  const against = signal.checklistSummary?.against ?? 0;
  const ev = nextEvent(calendar, now);
  const blackout = ev && Math.abs(Date.parse(ev.at) - now) <= 30 * 60e3 ? ev : null;

  const blockers = [];
  if (signal.confidenceScore < 62) blockers.push(`confiança ${signal.confidenceScore} abaixo do mínimo 62`);
  if (fav < 3) blockers.push(`checklist só ${fav}/6 a favor (mínimo 3/6)`);
  if (against > 2) blockers.push(`checklist ${against} contra (máximo 2)`);
  if (!ind.entryTrigger) blockers.push('sem gatilho de entrada confirmado');
  if (blackout) blockers.push(`blackout de notícia USD: ${blackout.title}`);
  if (signal.sourceWarning) blockers.push(`fonte com desvio: ${signal.sourceWarning}`);

  const riskDist = Math.abs(signal.entry - signal.stopLoss);
  let position = { formula: 'unidades = (capital × risco%) ÷ |Entry − SL|',
    capital: num(capital), riskPct: num(riskPct),
    riskAmount: null, units: null, notional: null,
    note: 'Sem capital/risco dados pelo utilizador não calculamos tamanho. Unidades = onças (XAU) ou BTC; converter para lotes exige o tamanho de contrato da corretora — não inventamos.' };
  if (num(capital) > 0 && num(riskPct) > 0 && riskPct <= 100 && riskDist > 0) {
    const riskAmount = capital * riskPct / 100;
    const units = riskAmount / riskDist;
    position = { ...position, riskAmount: round(riskAmount),
      units: round(units, 6), notional: round(units * signal.entry),
      note: 'Unidades = onças (XAU) ou BTC ao risco definido. Confirmar tamanho de contrato/lote mínimo na corretora antes de abrir; spread/slippage reais podem aumentar a perda além do risco planeado.' };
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
      ? `Gatilho confirmado: ${ind.entryTrigger}. Entrada de referência ${signal.entry} só com o filtro completo a passar.`
      : 'Aguardar gatilho confirmado (rompimento forte, pullback+reteste, padrão/Smart Money confirmado). Sem gatilho, não entrar.',
    invalidation: ind.structuralLevel != null
      ? `Nível estrutural ${ind.structuralLevel}; stop técnico operacional em ${signal.stopLoss} (base ${ind.stopLossBasis || 'ATR'}) — é ele que invalida primeiro.`
      : `Stop técnico em ${signal.stopLoss} (base ${ind.stopLossBasis || 'ATR'}); sem nível estrutural identificado.`,
    entry: signal.entry, stopLoss: signal.stopLoss,
    targets: { tp1: signal.takeProfit1, tp2: signal.takeProfit2, tp3: signal.takeProfit3 },
    riskReward: signal.riskReward, riskDistance: round(riskDist, signal.asset === 'BTCUSD' ? 1 : 2),
    position,
    cancelIf: [
      'Preço fechar além do nível de invalidação/SL antes da entrada',
      'Blackout de notícia USD de alto impacto (±30 min) ou evento iminente sem plano para a volatilidade',
      'Checklist virar contra ou gatilho deixar de estar confirmado na vela fechada seguinte',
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
