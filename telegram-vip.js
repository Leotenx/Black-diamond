// BLACK DIAMOND 5.0 — canal VIP privado no Telegram.
//
// Duas funções, ambas só com TELEGRAM_BOT_TOKEN + TELEGRAM_VIP_CHANNEL_ID
// definidos no Render (Environment). Sem qualquer um deles, fica desligado
// e o site funciona exatamente igual. O token nunca vai no código/GitHub/chat.
//
// 1) Convite único: quando o admin aceita um pedido VIP, gera um link de
//    convite de uso único (createChatInviteLink, member_limit=1) para o
//    canal privado e guarda-o associado ao utilizador (dashboard + admin).
//    Sem aceitação/pagamento confirmado, nenhum link é gerado.
// 2) Sinais VIP automáticos: até 15/dia NO TOTAL (teto, não promessa),
//    tentativas de hora a hora 24h (Europe/Lisbon) — BTC decorre 24h;
//    ouro só 08:00–22:00 em dias úteis com o mercado aberto. Nas janelas
//    diurnas tenta os DOIS ativos (ouro + BTC), cada um com rotação
//    própria 30m/1h/4h, para poder chegar a poucas operações de qualidade (máx. 2 abertas)
//    quando o mercado der, sem repetir a mesma operação ativa
//    ativo+timeframe+direção. Gerados pelo motor do site a partir de
//    dados reais, com entrada cedo e não tarde (confiança >= 68,
//    |score| >= 36, checklist >= 4/6 a favor e <= 1 contra, confluência
//    3/4 ou estrutura a favor, estrutura não contra, rompimento da vela
//    fechada não fraco e sem padrão forte contra; padrões sempre com
//    contexto/localização/confirmação, gatilho por confirmação de
//    rompimento ou pullback+reteste quando existirem, 3 green flags
//    como checklist/confluência), com travas de
//    segurança a vetar (ver assessVipMoment): RSI BUY 35–68 /
//    SELL 32–65, preço esticado >2,0× ATR da EMA21 retém (entrada
//    tardia), resistência/suporte colado, timeframe maior contra forte
//    (|score| >= 40; fraco só com confiança >= 75), blackout USD, dados
//    válidos e limites de exposição (2 abertas / 2 mesma direção /
//    1 por ativo) e cooldown. Nada garante quantidade, TP3 nem lucro.
//    Os fracos óbvios ficam retidos sem reclamar o horário (tenta outra
//    vez dentro da janela de 55 min). O confidence score real do motor
//    vai na mensagem, nunca alterado; nada garante resultado positivo.
//    Se a fonte de mercado falhar, não publica nada inventado — tenta outra
//    vez dentro da janela do horário. Deduplicação persistente na mesma BD
//    (Neon/SQLite): cada horário publica uma vez só, mesmo após reinícios.
//    O canal público continua só com FREE (copiador); os VIP nunca vão lá.
// 3) Avisos TP/SL: cada operação VIP publicada fica guardada (entrada, SL,
//    TP1/TP2/TP3, message_id) e o preço real é vigiado (mesmas fontes do
//    site). Ao tocar TP1/TP2/TP3 avisa uma única vez por nível, em reply à
//    operação original; TP3 ou SL fecham com "à espera do próximo sinal".
//    Estado persistente: reinícios não duplicam avisos. Fim de semana o
//    ouro está fechado (não dispara com preço parado); BTC é 24/7.
// 4) Foto do gráfico real: sempre na abertura e depois de qualquer fecho
//    (TP3, SL, breakeven ou stop protegido), o bot manda um PNG desenhado
//    no servidor (trade-chart.js, sem dependências) com as velas
//    verdes/vermelhas reais da mesma fonte pública, zona verde
//    Entry→TP3, zona vermelha Entry→SL e linhas Entry/TP1/TP2/TP3/SL com
//    preços — para explicar de onde veio o resultado. A foto do fecho leva
//    uma seta bem visível a dizer COMPLETO, a apontar para o ponto de
//    fecho real. A foto do fecho é
//    reclamada na BD antes de enviar (reinícios não duplicam); se a fonte
//    de velas falhar, tenta outra vez no ciclo seguinte, nunca inventa
//    velas. Depois dela sai sempre a imagem final OPERAÇÃO ENCERRADA a
//    dizer se ganhámos ou não, com Entry, fecho real, TP atingidos e o
//    resultado em R do journal (ganhámos só com R>0, perdemos com R<0,
//    breakeven com R~0; sem lucro em euros inventado nem promessas),
//    também uma única vez por fecho, com retry se o envio falhar.
//    TELEGRAM_VIP_CHART=0 desliga só as fotos.

// Tentativas por janela horária: de dia (08:00–22:00, dias úteis com
// ouro aberto) tenta os dois ativos, cada um com rotação própria
// 30m/1h/4h desfasada (ouro 30m→1h→4h, BTC 1h→4h→30m), para poder
// acumular até poucas operações de qualidade (máx. 2 abertas) sem duplicar a mesma operação
// ativa ativo+timeframe+direção. À noite (23:00–07:00) e com o ouro
// fechado só BTC, também só 30m/1h/4h. Sem 15m.
import { renderTradeChartPng, renderClosedResultPng, closedResultSummary } from './trade-chart.js';
import { costInR } from './trading-costs.js';
import { createExecutionBridge } from './execution-bridge.js';
import { PAXG_SOURCE_WARNING, sourceClassFor, sourceWarningFor } from './market-data.js';

const VIP_DAY_TIMEFRAMES = {
  XAUUSD: ['30m', '1h', '4h'],
  BTCUSD: ['1h', '4h', '30m'],
};
const VIP_NIGHT_BTC_TIMEFRAMES = [
  '30m', // 23:00
  '1h',  // 00:00
  '30m', // 01:00
  '30m', // 02:00
  '1h',  // 03:00
  '4h',  // 04:00
  '30m', // 05:00
  '1h',  // 06:00
  '30m', // 07:00
];
// Limite honesto da oferta: até 15 sinais VIP publicados por dia no
// total (dia Europe/Lisbon), mesmo com duas tentativas por janela.
export const VIP_DAILY_LIMIT = 15;
// Tentativas possíveis num dia útil completo: 15 janelas diurnas × 2
// ativos + 9 noturnas BTC = 39 tentativas; publicar continua limitado
// a VIP_DAILY_LIMIT/dia e às travas de qualidade/exposição. O postSlot
// leva offset +100 para não colidir com os slots antigos (0–23) já
// gravados na BD no dia do deploy; duplicados reais são travados pelo
// signal_id e pela regra ativo+timeframe+direção ativa.
export const VIP_SLOTS = [
  ...Array.from({ length: 15 }, (_, i) => {
    const time = `${String(8 + i).padStart(2, '0')}:00`;
    return [
      { time, asset: 'XAUUSD', timeframe: VIP_DAY_TIMEFRAMES.XAUUSD[i % 3] },
      { time, asset: 'BTCUSD', timeframe: VIP_DAY_TIMEFRAMES.BTCUSD[i % 3] },
    ];
  }).flat(),
  ...VIP_NIGHT_BTC_TIMEFRAMES.map((timeframe, i) => ({
    time: `${String((23 + i) % 24).padStart(2, '0')}:00`,
    asset: 'BTCUSD', timeframe,
  })),
];
// Janela de retry de cada horário: 55 min (< espaçamento de 60 min), para
// nunca sobrepor o horário seguinte nem criar rajadas de sinais atrasados.
export const SLOT_WINDOW_MINUTES = 55;
// Calibração "máx. 2 abertas, entrada cedo" (18/12/2026, escolha do
// Leomonde): abrir mais cedo e acumular até 10 a decorrer, sem entrar
// tarde atrás do preço.
export const VIP_MIN_CONFIDENCE = 68;
export const VIP_MIN_SCORE = 36;
export const VIP_MIN_CHECKLIST_FAVORABLE = 4;
export const VIP_MAX_CHECKLIST_AGAINST = 1;
export const VIP_MIN_CONFLUENCE = 3;
export const VIP_HTF_WEAK_MIN_CONFIDENCE = 75;
export function parseVipChannelId(value) {
  const s = String(value ?? '').trim();
  return /^-100\d{5,}$/.test(s) ? s : null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Data/hora no fuso configurado (Europe/Lisbon por defeito).
export function zonedParts(date, timeZone = 'Europe/Lisbon') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, weekday: 'short', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const hour = Number(get('hour')) % 24;
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: get('weekday'),
    minutes: hour * 60 + Number(get('minute')),
  };
}

// Tentativas VIP da janela horária atual (55 min): de dia com ouro
// aberto são duas (ouro + BTC, rotação própria por ativo); à noite ou
// com o ouro fechado (fim de semana, sexta depois do fecho) só BTC —
// nunca ouro com preço parado. Fora da janela devolve [] (pausa de
// 5 min antes da hora seguinte; sem rajadas atrasadas).
export function vipAttemptsFor(date, timeZone = 'Europe/Lisbon') {
  const { day, weekday, minutes } = zonedParts(date, timeZone);
  const hour = Math.floor(minutes / 60);
  if (minutes - hour * 60 >= SLOT_WINDOW_MINUTES) return [];
  const time = `${String(hour).padStart(2, '0')}:00`;
  // Índice da janela na ordem antiga (08:00=0 … 22:00=14, 23:00=15 …
  // 07:00=23), só para referência/ordenação.
  const index = hour >= 8 ? hour - 8 : hour + 16;
  const goldWindow = hour >= 8 && hour <= 22 &&
    weekday !== 'Sat' && weekday !== 'Sun' && isGoldMarketOpen(date);
  const attempts = [];
  if (goldWindow) {
    const i = hour - 8;
    attempts.push({ day, index, time, asset: 'XAUUSD',
                    timeframe: VIP_DAY_TIMEFRAMES.XAUUSD[i % 3],
                    postSlot: 100 + index * 2 });
    attempts.push({ day, index, time, asset: 'BTCUSD',
                    timeframe: VIP_DAY_TIMEFRAMES.BTCUSD[i % 3],
                    postSlot: 100 + index * 2 + 1 });
  } else {
    const timeframe = hour >= 8 && hour <= 22
      ? VIP_DAY_TIMEFRAMES.BTCUSD[(hour - 8) % 3]
      : VIP_NIGHT_BTC_TIMEFRAMES[hour >= 23 ? hour - 23 : hour + 1];
    attempts.push({ day, index, time, asset: 'BTCUSD', timeframe,
                    postSlot: 100 + index * 2 + 1,
                    ...(hour >= 8 && hour <= 22 ? { goldClosed: true } : {}) });
  }
  return attempts;
}

// Compatibilidade: primeira tentativa da janela (ouro de dia, BTC à
// noite) ou null fora da janela.
export function vipSlotFor(date, timeZone = 'Europe/Lisbon') {
  return vipAttemptsFor(date, timeZone)[0] || null;
}

// Calibração "máx. 2 abertas, entrada cedo" (18/12/2026): o Leomonde
// quer até poucas operações de qualidade (máx. 2 abertas), mas com entrada antes do tempo —
// não tarde atrás do preço. Só retém:
//   - confiança técnica >= 62 coerente com o score (score na direção,
//     |score| >= 36, confiança ≈ 50+|score|/2 — sem inflacionar);
//   - checklist 5.0 pelo menos 4/6 a favor e no máximo 1 contra;
//   - confluência pelo menos 3/4 (preço vs EMA50, MACD, RSI momentum,
//     estrutura) OU estrutura a favor;
//   - estrutura não contra (checklist/BOS/CHoCH/estrutura estruturada);
//   - rompimento respeitado (regra da foto do Leomonde): tentativa de
//     rompimento na direção classificada FRACA pelo motor (corpo <35%
//     do range, fecho colado/de volta dentro do nível, pavio de
//     rejeição >35%, doji no nível ou padrão contra) retém — não
//     entrar; rompimento FORTE (corpo >=55%, fecho >=0,10× ATR além
//     do nível, pavio <=25%) confirma e conta como estrutura a favor;
//     moderado ou sem rompimento é neutro e não veta (não fechar demais);
//   - padrão engulfing/pin bar contra a direção retém; doji com preço
//     já esticado >=1,5× ATR na direção é exaustão e também retém;
//   - RSI de entrada cedo: BUY 35–68, SELL 32–65 (acima/abaixo disso
//     já é perseguir o movimento);
//   - preço não esticado: distância à EMA21 > 2,0× ATR na direção
//     retém — esperar pullback em vez de entrar tarde;
//   - resistência/suporte não colado (< 0.35× ATR retém);
//   - timeframe maior contra FORTE (|score| >= 40) trava; contra fraco
//     só passa com confiança >= 75; força desconhecida retém;
//   - dados de mercado inválidos/desatualizados retêm.
// Blackout USD, exposição (10/6/5), duplicado ativo
// ativo+timeframe+direção, cooldown e limite diário (15/dia é teto,
// não promessa) são aplicados fora daqui. Nada garante quantidade,
// TP3 nem lucro. Devolve {ok, reasons[]}.
export const VIP_RSI_BUY_MIN = 40, VIP_RSI_BUY_MAX = 65;
export const VIP_RSI_SELL_MIN = 35, VIP_RSI_SELL_MAX = 60;
export const VIP_MAX_EMA21_EXTENSION_ATR = 1.5;
export const VIP_HTF_STRONG_SCORE = 40;

// Regra "3 green flags" (foto do Leomonde) como checklist/confluência,
// sem virar trava 3/3 que fecharia demais: (1) suporte/resistência com
// espaço (ou nível já rompido/retestado/zona a favor), (2) tendência do
// timeframe maior a favor, (3) vela forte/rejeição a favor (padrão forte,
// rompimento forte, rejeição S/R, reteste ou força+volume fiável).
// A exigência continua a ser pelo menos 3 confirmações no total já
// existente (confluência 3/4 E estrutura a favor, tendência EMA50/MACD e timeframe maior alinhados, gatilho de vela fechada ou 3 green flags).
export function greenFlagsFor(signal) {
  const buy = signal?.direction === 'BUY';
  const ind = signal?.indicators || {};
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const favorWord = buy ? 'bullish' : 'bearish';
  const room = buy ? num(ind.roomToResistanceAtr) : num(ind.roomToSupportAtr);
  const strongBreakoutFavor = ind.breakoutQuality === 'strong' &&
    ind.breakoutDirection === favorWord;
  const levelSpace = (room !== null && room >= 0.8) || strongBreakoutFavor ||
    ind.retestDirection === favorWord || ind.zoneFavor === favorWord ||
    (ind.zoneTrendlineConfirmed && ind.zoneTrendlineDirection === favorWord);
  const htf = signal?.higherTimeframe;
  const htfTrend = Boolean(htf && !htf.unavailable && htf.trend === favorWord);
  const strongCandle = (ind.patternDirection === favorWord &&
                        ind.patternStrength === 'strong') ||
    (ind.chartPatternDirection === favorWord && ind.chartPatternConfirmed) ||
    (ind.basePatternDirection === favorWord && ind.basePatternConfirmed) ||
    strongBreakoutFavor || ind.rejectionDirection === favorWord ||
    (ind.smartMoneyStatus === 'confirmed' && ind.smartMoneyDirection === favorWord) ||
    ind.retestDirection === favorWord || ind.volumeConfirmation === favorWord ||
    (ind.zoneTrendlineConfirmed && ind.zoneTrendlineDirection === favorWord);
  const flags = [
    { key: 'level', label: 'suporte/resistência com espaço', ok: levelSpace },
    { key: 'htf', label: 'tendência do timeframe maior', ok: htfTrend },
    { key: 'candle', label: 'vela forte/rejeição a favor', ok: strongCandle },
  ];
  return { count: flags.filter((f) => f.ok).length, total: 3, flags };
}

export function assessVipMoment(signal) {
  const reasons = [];
  const buy = signal?.direction === 'BUY';
  const sell = signal?.direction === 'SELL';
  if (!buy && !sell) return { ok: false, reasons: ['direção inválida'] };
  const ind = signal.indicators || {};
  const text = (signal.reasons || []).join(' | ');
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const entry = num(signal.entry);

  const conf = num(signal.confidenceScore);
  if (conf === null) reasons.push('confiança em falta');
  else if (conf < VIP_MIN_CONFIDENCE) reasons.push(`confiança ${conf} < ${VIP_MIN_CONFIDENCE}`);
  const score = num(signal.score);
  if (score !== null) {
    if ((buy && score <= 0) || (sell && score >= 0)) {
      reasons.push('score contra a direção');
    } else if (Math.abs(score) < VIP_MIN_SCORE) {
      reasons.push(`score ${score} fraco (mínimo ${VIP_MIN_SCORE})`);
    }
    const expected = Math.min(95, Math.round(50 + Math.abs(score) / 2));
    if (conf !== null && Math.abs(conf - expected) > 1) {
      reasons.push(`confiança ${conf} incoerente com o score ${score}`);
    }
  }

  let rsi = num(ind.rsi);
  if (rsi === null) {
    const m = text.match(/RSI\s+(\d+(?:\.\d+)?)/);
    if (m) rsi = Number(m[1]);
  }
  if (rsi !== null) {
    if (buy && rsi > VIP_RSI_BUY_MAX) reasons.push(`RSI ${rsi} acima de ${VIP_RSI_BUY_MAX} — entrada tardia, esperar pullback`);
    else if (buy && rsi < VIP_RSI_BUY_MIN) reasons.push(`RSI ${rsi} abaixo de ${VIP_RSI_BUY_MIN} — momentum contra a compra`);
    if (sell && rsi < VIP_RSI_SELL_MIN) reasons.push(`RSI ${rsi} abaixo de ${VIP_RSI_SELL_MIN} — entrada tardia, esperar pullback`);
    else if (sell && rsi > VIP_RSI_SELL_MAX) reasons.push(`RSI ${rsi} acima de ${VIP_RSI_SELL_MAX} — momentum contra a venda`);
  } else if (/RSI .*zona extrema/.test(text)) {
    reasons.push('RSI em zona extrema');
  }

  const e21 = num(ind.ema21), atr = num(ind.atr);
  let extension = num(ind.ema21DistanceAtr);
  if (extension === null && entry !== null && e21 !== null && atr) {
    extension = (entry - e21) / atr;
  }
  if (extension !== null) {
    const dirExtension = buy ? extension : -extension;
    if (dirExtension > VIP_MAX_EMA21_EXTENSION_ATR) {
      reasons.push(`preço esticado ${dirExtension.toFixed(1)}× ATR da EMA21 (> ${VIP_MAX_EMA21_EXTENSION_ATR.toFixed(1)}×) — entrada tardia, esperar pullback`);
    }
  }

  const htf = signal.higherTimeframe;
  if (!htf || htf.unavailable || !htf.trend || htf.trend === 'neutral') {
    reasons.push('timeframe maior sem tendência a favor confirmada — modo qualidade retém');
  } else if (htf && !htf.unavailable && htf.trend) {
    if ((buy && htf.trend === 'bearish') || (sell && htf.trend === 'bullish')) {
      const htfScore = num(htf.score);
      const htfName = htf.timeframe || 'superior';
      if (htfScore === null) {
        reasons.push(`timeframe maior (${htfName}) contra a direção (força desconhecida — retido por precaução)`);
      } else if (Math.abs(htfScore) >= VIP_HTF_STRONG_SCORE) {
        reasons.push(`timeframe maior (${htfName}) contra forte (score ${htfScore}) — retido`);
      } else if (conf === null || conf < VIP_HTF_WEAK_MIN_CONFIDENCE) {
        reasons.push(`timeframe maior (${htfName}) contra fraco (score ${htfScore}) — só passa com confiança >= ${VIP_HTF_WEAK_MIN_CONFIDENCE}`);
      }
    }
  }

  // Checklist 5.0: >=3/6 a favor, <=2 contra. Sem checklist do
  // motor não se inventa qualidade — retém por precaução.
  let checklistSummary = signal.checklistSummary || null;
  if (!checklistSummary && signal.checklist && typeof signal.checklist === 'object') {
    const dirWord = buy ? 'bullish' : 'bearish';
    const againstWord = buy ? 'bearish' : 'bullish';
    const values = Object.values(signal.checklist);
    checklistSummary = {
      favorable: values.filter((x) => x === dirWord).length,
      against: values.filter((x) => x === againstWord).length,
      neutral: values.filter((x) => x === 'neutral').length,
    };
  }
  const fav = num(checklistSummary?.favorable);
  const againstCount = num(checklistSummary?.against);
  if (fav === null || againstCount === null) {
    reasons.push('checklist 5.0 em falta — VIP qualidade retém sem qualidade confirmada');
  } else if (fav < VIP_MIN_CHECKLIST_FAVORABLE || againstCount > VIP_MAX_CHECKLIST_AGAINST) {
    reasons.push(`checklist ${fav}/6 a favor e ${againstCount} contra — VIP qualidade exige >= ${VIP_MIN_CHECKLIST_FAVORABLE}/6 e <= ${VIP_MAX_CHECKLIST_AGAINST} contra`);
  }

  // Estrutura não contra, só de campos estruturados (nunca regex das
  // razões, que já deu falso "estrutura contra").
  const structureWord = signal.checklist?.structure || null;
  const structureAgainst =
    (buy && (structureWord === 'bearish' || ind.bos === 'bearish' ||
             ind.choch === 'bearish' || /^Bearish\b/.test(String(ind.structure || '')))) ||
    (sell && (structureWord === 'bullish' || ind.bos === 'bullish' ||
              ind.choch === 'bullish' || /^Bullish\b/.test(String(ind.structure || ''))));
  if (structureAgainst) reasons.push('estrutura contra a direção — VIP qualidade retém');

  // Confluência 3/4: preço vs EMA50, MACD, RSI momentum, estrutura.
  const e50 = num(ind.ema50);
  const macdHist = num(ind.macdHist);
  const breakoutQuality = ind.breakoutQuality || signal.breakout?.quality || null;
  const breakoutDirection = ind.breakoutDirection || signal.breakout?.direction || null;
  const strongBreakoutFavor =
    (buy && breakoutQuality === 'strong' && breakoutDirection === 'bullish') ||
    (sell && breakoutQuality === 'strong' && breakoutDirection === 'bearish');
  const favorWord = buy ? 'bullish' : 'bearish';
  const retestFavor = ind.retestDirection === favorWord;
  const rejectionFavor = ind.rejectionDirection === favorWord;
  const zoneFavor = ind.zoneFavor === favorWord;
  const chartFavor = ind.chartPatternDirection === favorWord && ind.chartPatternConfirmed;
  const baseFavor = ind.basePatternDirection === favorWord && ind.basePatternConfirmed;
  const smcFavor = ind.smartMoneyStatus === 'confirmed' &&
    ind.smartMoneyDirection === favorWord;
  const zoneTrendlineFavor = Boolean(ind.zoneTrendlineConfirmed) &&
    ind.zoneTrendlineDirection === favorWord;
  const structureFavor = strongBreakoutFavor || retestFavor || rejectionFavor || chartFavor || baseFavor || smcFavor || zoneTrendlineFavor ||
    zoneFavor || ind.breakoutValid === true ||
    (buy && (structureWord === 'bullish' || ind.bos === 'bullish' ||
             ind.choch === 'bullish' || /^Bullish\b/.test(String(ind.structure || '')) ||
             /Estrutura bullish/.test(text))) ||
    (sell && (structureWord === 'bearish' || ind.bos === 'bearish' ||
              ind.choch === 'bearish' || /^Bearish\b/.test(String(ind.structure || '')) ||
              /Estrutura bearish/.test(text)));
  const confluence = [
    entry !== null && e50 !== null ? (buy ? entry > e50 : entry < e50)
      : /Preço acima da EMA 50/.test(text) ? buy
      : /Preço abaixo da EMA 50/.test(text) ? sell : false,
    macdHist !== null ? (buy ? macdHist > 0 : macdHist < 0)
      : /MACD acima da linha de sinal/.test(text) ? buy
      : /MACD abaixo da linha de sinal/.test(text) ? sell : false,
    rsi !== null ? (buy ? rsi > 50 : rsi < 50) : false,
    structureFavor,
  ].filter(Boolean).length;
  const greenFlags = greenFlagsFor(signal);
  if (confluence < VIP_MIN_CONFLUENCE || !structureFavor) {
    reasons.push(`confluência ${confluence}/4${structureFavor ? '' : ' sem estrutura a favor'} — modo qualidade exige >= ${VIP_MIN_CONFLUENCE}/4 E estrutura a favor`);
  }
  const emaTrendFavor = entry !== null && e50 !== null && (buy ? entry > e50 : entry < e50);
  const macdFavor = macdHist !== null && (buy ? macdHist > 0 : macdHist < 0);
  if (!emaTrendFavor || !macdFavor) {
    reasons.push('tendência não alinhada (preço/EMA50 e MACD têm de estar a favor) — modo qualidade retém');
  }

  // Rompimento fraco na direção = NÃO entrar (esperar confirmação).
  const weakBreakoutAgainstEntry =
    (buy && breakoutQuality === 'weak' && breakoutDirection === 'bullish') ||
    (sell && breakoutQuality === 'weak' && breakoutDirection === 'bearish');
  if (weakBreakoutAgainstEntry) {
    const why = (ind.breakoutReasons || signal.breakout?.reasons || []).join('; ');
    reasons.push(`rompimento fraco ${buy ? 'para cima' : 'para baixo'} — não entrar${why ? `: ${why}` : ''}`);
  }
  // Padrão FORTE contra a direção veta (com contexto/confirmação do
  // motor); padrão moderado/sem contexto não veta isolado. Sinais
  // antigos sem patternStrength tratam engulfing/pin bar como fortes.
  const pattern = ind.pattern || null;
  const patternStrong = ind.patternStrength === 'strong' ||
    (ind.patternStrength === undefined && pattern !== null && pattern !== 'doji');
  if (patternStrong &&
      ((buy && pattern?.startsWith('bearish')) || (sell && pattern?.startsWith('bullish')))) {
    reasons.push(`padrão forte contra a direção (${pattern}) — retido`);
  }
  // Padrão gráfico CONFIRMADO contra a direção (quebra da neckline/
  // linha no fecho) retém; em formação nunca conta — não antecipar.
  if (ind.chartPatternConfirmed && ind.chartPatternDirection &&
      ind.chartPatternDirection !== favorWord) {
    reasons.push(`padrão gráfico confirmado contra a direção (${ind.chartPatternLabel || ind.chartPattern}) — retido`);
  }
  // Base de continuação confirmada por rompimento do pivot contra a
  // direção retém; base em formação nunca conta.
  if (ind.basePatternConfirmed && ind.basePatternDirection &&
      ind.basePatternDirection !== favorWord) {
    reasons.push(`base confirmada contra a direção (${ind.basePatternLabel || ind.basePattern}) — retido`);
  }
  // Smart Money CONFIRMADO contra (sweep -> BOS/CHoCH -> regresso a
  // FVG/order block + confirmação) retém; a formar não veta.
  if (ind.smartMoneyStatus === 'confirmed' && ind.smartMoneyDirection &&
      ind.smartMoneyDirection !== favorWord) {
    reasons.push(`Smart Money confirmado contra a direção (${ind.smartMoneyLabel || ind.smartMoneyDirection}) — retido`);
  }
  // Padrão zona+tendência CONFIRMADO contra (oferta/procura + linha +
  // rejeição + Fibonacci) retém; em formação não veta nem abre.
  if (ind.zoneTrendlineConfirmed && ind.zoneTrendlineDirection &&
      ind.zoneTrendlineDirection !== favorWord) {
    reasons.push(`padrão zona+tendência confirmado contra a direção (${ind.zoneTrendlineLabel || ind.zoneTrendlinePattern}) — retido`);
  }
  // Reteste confirmado ou rejeição S/R contra a direção: estrutura
  // fresca contra a entrada — retém (simétrico compra/venda).
  if (ind.retestDirection && ind.retestDirection !== favorWord) {
    reasons.push(`pullback + reteste confirmado contra a direção (${ind.retestDirection}) — retido`);
  }
  if (ind.rejectionDirection && ind.rejectionDirection !== favorWord) {
    reasons.push(`rejeição de ${buy ? 'resistência' : 'suporte'} com confirmação contra a direção — retido`);
  }
  // Doji de exaustão: indecisão com o preço já esticado na direção.
  if (pattern === 'doji' && extension !== null &&
      (buy ? extension : -extension) >= 1.5) {
    reasons.push('doji de exaustão com preço esticado na direção — retido');
  }

  // Momento certo (candles/padrões das fotos): só entra com gatilho de
  // vela fechada a favor — entryTrigger do motor, padrão a favor,
  // rompimento forte, reteste/rejeição ou pullback confirmado. Padrão
  // contra, mesmo moderado, retém: não comprar em vela de venda nem
  // vender em vela de compra só porque o score está alto.
  if (ind.patternDirection && ind.patternDirection !== favorWord) {
    reasons.push(`padrão de vela contra a direção (${ind.pattern || ind.patternDirection}) — esperar confirmação`);
  }
  const candleTriggerFavor = Boolean(ind.entryTrigger) ||
    ind.patternDirection === favorWord || strongBreakoutFavor ||
    retestFavor || rejectionFavor || zoneTrendlineFavor || ind.pullbackConfirmed === favorWord ||
    (ind.smartMoneyStatus === 'confirmed' && ind.smartMoneyDirection === favorWord);
  if (!candleTriggerFavor) {
    reasons.push('sem gatilho de vela fechada a favor — momento ainda não confirmado');
  }

  if (signal.dataQuality && signal.dataQuality.ok === false) {
    reasons.push(`dados de mercado inválidos/desatualizados: ${(signal.dataQuality.issues || []).join('; ')}`);
  }
  const room = buy ? num(ind.roomToResistanceAtr) : num(ind.roomToSupportAtr);
  if (room !== null && room < 0.8) {
    reasons.push(buy
      ? `resistência colada (${room}× ATR) — pouco espaço para TP1`
      : `suporte colado (${room}× ATR) — pouco espaço para TP1`);
  }

  return { ok: reasons.length === 0, reasons };
}

// Exposição ativa local: nunca repetir a mesma operação ativa
// ativo+timeframe+direção (duplicado absurdo), nem abrir oposta no
// mesmo ativo+timeframe nas 4h seguintes a uma ainda aberta
// (mensagens contraditórias no mesmo gráfico). Timeframes diferentes
// do mesmo ativo podem coexistir — é assim que se chega a 10 a
// decorrer — dentro dos tetos globais 10/6/5.
export function assessActiveExposure(signal, activeTrades = [], at = new Date()) {
  const reasons = [];
  const now = at instanceof Date ? at.getTime() : Number(at);
  for (const trade of activeTrades || []) {
    if (!trade || trade.asset !== signal?.asset) continue;
    if (!trade.timeframe || trade.timeframe !== signal?.timeframe) continue;
    if (trade.direction === signal.direction) {
      reasons.push(`já há operação ativa ${signal.asset} ${signal.timeframe} ${signal.direction} — não duplicar`);
      continue;
    }
    const opened = Date.parse(trade.created_at || '');
    if (!Number.isFinite(opened) || !Number.isFinite(now)) continue;
    const ageH = Math.max(0, now - opened) / 3600e3;
    if (trade.direction && trade.direction !== signal.direction && ageH < 4) {
      reasons.push(`operação ${trade.direction} ${trade.asset} ${trade.timeframe} ainda aberta há ${ageH.toFixed(1)}h — não abrir oposta já no mesmo timeframe`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export const VIP_MAX_ACTIVE_TRADES = 2;
export const VIP_MAX_ACTIVE_PER_ASSET = 1;
export const VIP_MAX_ACTIVE_SAME_DIRECTION = 2;
// Exposição qualidade: máximo 2 abertas no total, 2 na mesma
// direção e 1 por ativo, para acumular sem empilhar risco absurdo na
// mesma direção/ativo. Junta-se à regra local de não duplicar a mesma
// operação ativa ativo+timeframe+direção.
export function assessGlobalExposure(signal, activeTrades = []) {
  const reasons = [];
  const active = (activeTrades || []).filter(Boolean);
  if (active.length >= VIP_MAX_ACTIVE_TRADES) {
    reasons.push(`já há ${active.length} operações abertas (máximo ${VIP_MAX_ACTIVE_TRADES})`);
  }
  const sameAsset = active.filter((t) => t.asset === signal?.asset).length;
  if (sameAsset >= VIP_MAX_ACTIVE_PER_ASSET) {
    reasons.push(`já há ${sameAsset} operações abertas em ${signal?.asset} (máximo ${VIP_MAX_ACTIVE_PER_ASSET} por ativo)`);
  }
  const sameDir = active.filter((t) => t.direction === signal?.direction).length;
  if (sameDir >= VIP_MAX_ACTIVE_SAME_DIRECTION) {
    reasons.push(`já há ${sameDir} operações ${signal?.direction} abertas — risco correlacionado`);
  }
  return { ok: reasons.length === 0, reasons };
}

// Circuit breaker profissional: 2 SL completos recentes sobem a fasquia
// (confiança >= 75); 3 SL seguidos fazem pausa de 4h; -3R no dia pausa
// o resto do dia. Uma perda sozinha nunca bloqueia o dia.
export function assessRiskCooldown(signal, recentClosed = [], at = new Date(), dayResultR = null) {
  const reasons = [];
  const now = at instanceof Date ? at.getTime() : Number(at);
  const closed = [...(recentClosed || [])]
    .filter((t) => t && t.closed_at && Number.isFinite(Date.parse(t.closed_at)))
    .sort((a, b) => Date.parse(b.closed_at) - Date.parse(a.closed_at));
  const isFullSl = (t) => t.outcome === 'SL' ||
    (Number(t.sl_hit) === 1 && !Number(t.tp1_hit) && !t.outcome);
  let streak = 0;
  for (const t of closed) { if (isFullSl(t)) streak++; else break; }
  const lastSl = closed.find(isFullSl);
  if (streak >= 3 && lastSl && now - Date.parse(lastSl.closed_at) < 4 * 3600e3) {
    reasons.push(`${streak} SL seguidos — pausa de risco de 4h`);
  }
  const recentSls = closed.filter((t) => isFullSl(t) &&
    now - Date.parse(t.closed_at) < 6 * 3600e3).length;
  if (recentSls >= 2 && Number(signal?.confidenceScore) < 75) {
    reasons.push(`${recentSls} SL nas últimas 6h — só sinais com confiança >= 75`);
  }
  if (dayResultR !== null && Number.isFinite(Number(dayResultR)) && Number(dayResultR) <= -3) {
    reasons.push(`limite de risco do dia atingido (${Number(dayResultR).toFixed(1)}R) — pausa até amanhã`);
  }
  return { ok: reasons.length === 0, reasons, streak };
}

// Reversão CONFIRMADA contra uma operação ativa: direção oposta tem de
// passar no filtro de qualidade completo, confiança >=72 e trazer prova
// estrutural fresca (CHoCH, Smart Money confirmado, ou estrutura oposta
// com vela/rompimento/rejeição forte). Um toque contra ou uma vela
// isolada nunca fecha nem vira a operação. Sem promessa sem perdas.
export const VIP_REVERSAL_MIN_CONFIDENCE = 72;
export function assessConfirmedReversal(trade, signal) {
  const reasons = [];
  if (!trade || !signal || trade.asset !== signal.asset ||
      trade.timeframe !== signal.timeframe) reasons.push('ativo/timeframe diferente');
  if (!trade?.direction || !signal?.direction || trade.direction === signal.direction) {
    reasons.push('sem direção oposta');
  }
  if (Number(signal?.confidenceScore) < VIP_REVERSAL_MIN_CONFIDENCE) {
    reasons.push(`confiança oposta ${signal?.confidenceScore ?? '—'} < ${VIP_REVERSAL_MIN_CONFIDENCE}`);
  }
  const moment = signal ? assessVipMoment(signal) : { ok:false, reasons:['sem sinal'] };
  if (!moment.ok) reasons.push(...moment.reasons);
  const ind = signal?.indicators || {};
  const favorWord = signal?.direction === 'BUY' ? 'bullish' : 'bearish';
  const structuralProof = ind.choch === favorWord ||
    (ind.smartMoneyStatus === 'confirmed' && ind.smartMoneyDirection === favorWord) ||
    ((signal?.checklist?.structure === favorWord || ind.bos === favorWord) &&
     ((ind.patternDirection === favorWord && ind.patternStrength === 'strong') ||
      (ind.breakoutQuality === 'strong' && ind.breakoutDirection === favorWord) ||
      ind.rejectionDirection === favorWord || ind.retestDirection === favorWord));
  if (!structuralProof) reasons.push('sem prova estrutural fresca de reversão');
  return { ok: reasons.length === 0, reasons };
}

export function formatReversalAlert(trade, signal) {
  return [
    `🔄 <b>Reversão confirmada</b> — ${tradeRef(trade)}`,
    `Fechar ${dirName(trade.direction)}. Nova tendência: <b>${dirName(signal.direction)}</b> · confiança ${esc(signal.confidenceScore)}/100.`,
    'Contrário só abre se passar no filtro de qualidade. Sem garantia de resultado.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
}

// Journal honesto a partir das operações fechadas guardadas. result_r é
// ponderado por parciais em terços (TP1/TP2/TP3); sem amostra, sem números.
export function tradeStats(trades = []) {
  // Journal líquido: result_r bruto menos custo estimado guardado
  // (cost_r) quando existe; operações antigas sem custo ficam brutas
  // e são contadas em withoutCost para o relatório ser honesto.
  const closed = (trades || []).filter((t) => t &&
    (t.status === 'CLOSED' || t.outcome || Number(t.tp3_hit) || Number(t.sl_hit)));
  const outcomeOf = (t) => t.outcome || (Number(t.tp3_hit) ? 'TP3' : 'SL');
  const counts = { TP3: 0, SL: 0, BE: 0, TRAIL: 0, REVERSAL: 0 };
  let resultSum = 0, resultN = 0, netSum = 0, netN = 0, costSum = 0, withoutCost = 0;
  for (const t of closed) {
    const o = outcomeOf(t);
    if (counts[o] !== undefined) counts[o]++;
    if (Number.isFinite(Number(t.result_r)) && t.result_r !== null) {
      resultSum += Number(t.result_r); resultN++;
      if (Number.isFinite(Number(t.net_result_r)) && t.net_result_r !== null) {
        netSum += Number(t.net_result_r); netN++; costSum += Number(t.cost_r) || 0;
      } else withoutCost++;
    }
  }
  return {
    closed: closed.length, ...counts,
    avgResultR: resultN ? +(resultSum / resultN).toFixed(2) : null,
    totalResultR: resultN ? +resultSum.toFixed(2) : null,
    netAvgResultR: netN ? +(netSum / netN).toFixed(2) : null,
    netTotalResultR: netN ? +netSum.toFixed(2) : null,
    totalCostR: netN ? +costSum.toFixed(2) : null,
    withCost: netN, withoutCost,
    costNote: 'líquido = bruto − spread/slippage ESTIMADO por ativo/hora; operações antigas sem custo ficam só no bruto',
  };
}

// Resultados da semana (segunda–domingo, Europe/Lisbon) só do journal
// real guardado: operações CLOSED com closed_at dentro da semana.
// Sem operações registadas devolve zeros/null e a nota explícita —
// nunca números inventados nem lucro em euros.
export function weeklyTradeStats(trades = [], at = new Date()) {
  const lisbonDate = (d) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(d);
    const get = (t) => parts.find((x) => x.type === t)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  };
  const today = lisbonDate(at instanceof Date ? at : new Date(at));
  const [yy, mm, dd] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay(); // 0=domingo
  const monday = new Date(Date.UTC(yy, mm - 1, dd - ((dow + 6) % 7)));
  const sunday = new Date(monday.getTime() + 6 * 86400e3);
  const iso = (d) => d.toISOString().slice(0, 10);
  const weekStart = iso(monday), weekEnd = iso(sunday);
  const inWeek = (trades || []).filter((t) => {
    if (!t || !(t.status === 'CLOSED' || t.outcome)) return false;
    const closed = Date.parse(t.closed_at || '');
    if (!Number.isFinite(closed)) return false;
    const day = lisbonDate(new Date(closed));
    return day >= weekStart && day <= weekEnd;
  });
  const stats = tradeStats(inWeek);
  let wins = 0, losses = 0, breakevens = 0, withoutResult = 0;
  for (const t of inWeek) {
    const r = Number(t.result_r);
    if (t.result_r === null || t.result_r === undefined || !Number.isFinite(r)) {
      withoutResult++;
    } else if (r > 0.005) wins++;
    else if (r < -0.005) losses++;
    else breakevens++;
  }
  return {
    weekStart, weekEnd, ...stats, wins, losses, breakevens, withoutResult,
    note: inWeek.length
      ? 'resultados reais do journal VIP desta semana (R, parciais em terços); passado não garante futuro'
      : 'sem operações fechadas registadas no journal VIP esta semana — sem números inventados',
  };
}

// Mensagem de abertura VIP curta (pedido do Leomonde, 23/12/2026):
// só ativo/timeframe, direção, confiança e níveis + foto a seguir.
// Sem razões técnicas, green flags, journal nem texto de gestão —
// isso fica no site/Admin. Mantém-se o aviso PAXG (níveis desalinhados
// da corretora não se copiam diretamente) e uma linha curta de risco.
export function formatVipSignal(signal, slot) {
  const pair = signal.asset === 'XAUUSD' ? '🥇 XAU/USD' : '₿ BTC/USD';
  const dir = signal.direction === 'BUY' ? '🟢 BUY' : '🔴 SELL';
  const warning = signal.sourceWarning || sourceWarningFor(signal.source);
  return [
    `💎 <b>BLACK DIAMOND VIP</b> · sinal ${slot?.signalNumber ?? Math.min((slot?.index ?? 0) + 1, VIP_DAILY_LIMIT)}/${VIP_DAILY_LIMIT}`,
    `<b>${pair} · ${esc(signal.timeframe)} · ${dir}</b>`,
    `Confiança técnica: <b>${esc(signal.confidenceScore)}/100</b>`,
    `🎯 Entry: <b>${esc(signal.entry)}</b>`,
    `🛑 SL: <b>${esc(signal.stopLoss)}</b>`,
    `✅ TP1: <b>${esc(signal.takeProfit1)}</b> · TP2: <b>${esc(signal.takeProfit2)}</b> · TP3: <b>${esc(signal.takeProfit3)}</b>`,
    warning ? `⚠️ <b>${esc(warning)}</b>` : '',
    '⚠️ Risco: pode perder capital. Sem garantia de lucro.',
  ].filter(Boolean).join('\n');
}


const pairName = (asset) => asset === 'XAUUSD' ? '🥇 XAU/USD' : '₿ BTC/USD';
const dirName = (d) => d === 'BUY' ? '🟢 BUY' : '🔴 SELL';
const fmtPrice = (asset, v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(asset === 'BTCUSD' ? 1 : 2) : esc(v);
};

// Referência à operação de onde vem o aviso (quem está no VIP vê a
// operação do início ao fim).
function tradeRef(trade) {
  return `${pairName(trade.asset)} · ${esc(trade.timeframe || '')} · ${dirName(trade.direction)}` +
    ` · Entry ${fmtPrice(trade.asset, trade.entry)}`;
}

export function formatTpAlert(trade, level, price, source = null) {
  const target = trade[`tp${level}`];
  return [
    `✅ <b>TP${level} atingido</b> — ${tradeRef(trade)}`,
    `🎯 TP${level}: <b>${fmtPrice(trade.asset, target)}</b>` +
      (Number.isFinite(Number(price)) ? ` · Preço atual: <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    level === 1
      ? `Gestão 5.0 (scale out): parcial de 1/3 sugerida e stop movido para breakeven (${fmtPrice(trade.asset, trade.entry)}). Continua para o TP2.`
      : level === 2
        ? `Gestão 5.0 (scale out/trailing): parcial de 1/3 sugerida e trailing stop protegido no TP1 (${fmtPrice(trade.asset, trade.tp1)}). Continua para o TP3.`
        : 'Último alvo atingido. Gestão 5.0 (scale out): fechar o resto.',
    sourceWarningFor(source || trade.source) ? `⚠️ ${PAXG_SOURCE_WARNING}` : '',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n');
}

export function formatSlAlert(trade, price, source = null) {
  return [
    `🛑 <b>SL atingido</b> — ${tradeRef(trade)}`,
    `🛑 Stop Loss: <b>${fmtPrice(trade.asset, trade.stop_loss)}</b>` +
      (Number.isFinite(Number(price)) ? ` · Preço atual: <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    'Operação fechada no stop loss. Gestão de risco sempre — operar envolve risco.',
    sourceWarningFor(source || trade.source) ? `⚠️ ${PAXG_SOURCE_WARNING}` : '',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n');
}

export function formatProtectedAlert(trade, outcome, price, source = null) {
  const stop = outcome === 'BE' ? trade.entry : trade.tp1;
  return [
    outcome === 'BE'
      ? `🛡️ <b>Breakeven atingido</b> — ${tradeRef(trade)}`
      : `🛡️ <b>Stop protegido atingido</b> — ${tradeRef(trade)}`,
    `🛡️ Stop ativo: <b>${fmtPrice(trade.asset, stop)}</b>` +
      (Number.isFinite(Number(price)) ? ` · Preço atual: <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    outcome === 'BE'
      ? 'TP1 já tinha sido atingido; o resto fechou na entrada. Capital protegido.'
      : 'TP2 já tinha sido atingido; o resto fechou no TP1. Lucro parcial protegido.',
    sourceWarningFor(source || trade.source) ? `⚠️ ${PAXG_SOURCE_WARNING}` : '',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n');
}

const outcomeLabel = (outcome) => outcome === 'TP3' ? '✅ TP3'
  : outcome === 'BE' ? '🛡️ Breakeven'
  : outcome === 'TRAIL' ? '🛡️ Stop protegido'
  : outcome === 'REVERSAL' ? '🔄 Reversão confirmada' : '🛑 SL';
export function formatWaitingAlert(trade, outcome, source = null) {
  return [
    `🏁 <b>Operação fechada</b> (${outcomeLabel(outcome)}) — ${tradeRef(trade)}`,
    outcome === 'REVERSAL'
      ? '🔄 Tendência virou com confirmação. Contrário só abre se passar no filtro de qualidade.'
      : '⏳ À espera do próximo sinal. O próximo sinal VIP sai quando estiver certo.',
    sourceWarningFor(source || trade.source) ? `⚠️ ${PAXG_SOURCE_WARNING}` : '',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n');
}

// Legenda da foto do gráfico real (abertura e fecho). Curta, com os níveis
// reais da operação e aviso de risco — nunca promessa de lucro.
export function formatChartCaption(trade, outcome = 'OPEN', price = null, source = null, sourceWarning = null, observedPrice = null) {
  const entry = trade.entry;
  const sl = trade.stop_loss ?? trade.stopLoss;
  const tp1 = trade.tp1 ?? trade.takeProfit1;
  const tp2 = trade.tp2 ?? trade.takeProfit2;
  const tp3 = trade.tp3 ?? trade.takeProfit3;
  if (outcome === 'OPEN') {
    const warning = sourceWarning || sourceWarningFor(source || trade.source);
    return [
      `📊 <b>${pairName(trade.asset)} · ${esc(trade.timeframe || '')} · ${dirName(trade.direction)}</b>`,
      `🎯 Entry <b>${fmtPrice(trade.asset, entry)}</b> · 🛑 SL <b>${fmtPrice(trade.asset, sl)}</b>`,
      `✅ TP1 <b>${fmtPrice(trade.asset, tp1)}</b> · TP2 <b>${fmtPrice(trade.asset, tp2)}</b> · TP3 <b>${fmtPrice(trade.asset, tp3)}</b>`,
      warning ? `⚠️ <b>${esc(warning)}</b>` : '',
      '⚠️ Risco: pode perder capital. Sem garantia de lucro.',
      'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
    ].filter(Boolean).join('\n').slice(0, 1024);
  }
  const head = `📊 <b>Gráfico real do fecho (${outcomeLabel(outcome)})</b> — ${tradeRef(trade)}`;
  const result = outcome === 'OPEN'
    ? 'É deste gráfico que saem os níveis: zona verde Entry→TP3, zona vermelha Entry→SL.'
    : outcome === 'TP3'
      ? 'Resultado: o preço atravessou a zona verde até ao TP3. É daqui que vem o resultado.'
      : outcome === 'BE'
        ? 'Resultado: TP1 validado nas velas, stop no breakeven e o preço voltou à entrada sem atravessar o SL original. Capital protegido.'
        : outcome === 'TRAIL'
          ? 'Resultado: TP2 atingido, stop protegido no TP1 e o preço voltou aí. Lucro parcial protegido.'
          : outcome === 'REVERSAL'
            ? 'Resultado: reversão confirmada contra a operação; fecho para não lutar contra a tendência.'
            : 'Resultado: o preço voltou à zona vermelha e bateu no SL. Gestão de risco sempre.';
  return [
    head,
    outcome === 'OPEN' ? '' : '🏁 <b>COMPLETO</b> — a seta na foto aponta para o ponto de fecho.',
    result,
    `🎯 Entry <b>${fmtPrice(trade.asset, entry)}</b> · TP1 <b>${fmtPrice(trade.asset, tp1)}</b> · ` +
    `TP2 <b>${fmtPrice(trade.asset, tp2)}</b> · TP3 <b>${fmtPrice(trade.asset, tp3)}</b> · ` +
    `🛑 SL <b>${fmtPrice(trade.asset, sl)}</b>` +
    (Number.isFinite(Number(price)) && price !== null
      ? ` · Fecho <b>${fmtPrice(trade.asset, price)}</b>` : '') +
    (Number.isFinite(Number(observedPrice)) && observedPrice !== null &&
     Number(observedPrice) !== Number(price)
      ? ` · Atual <b>${fmtPrice(trade.asset, observedPrice)}</b>` : ''),
    source ? `Velas reais: ${esc(source)}` : '',
    (sourceWarning || sourceWarningFor(source || trade.source))
      ? `⚠️ <b>${esc(sourceWarning || PAXG_SOURCE_WARNING)}</b>` : '',
    '⚠️ Análise educacional. Operar envolve risco e pode resultar em perda ' +
    'de capital. Não é garantia de lucro.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n').slice(0, 1024);
}

// Legenda da imagem final OPERAÇÃO ENCERRADA: veredito só do result_r
// real do journal. Ganhámos só com R>0, perdemos com R<0, breakeven
// com R~0. Sem lucro em euros inventado, sem promessas.
export function formatClosedResultCaption(trade, outcome, price = null,
                                          resultR = null, source = null) {
  const s = closedResultSummary({ trade, outcome, closedPrice: price, resultR });
  const verdict = s.verdict === 'GANHAMOS' ? '✅ <b>Ganhámos</b>'
    : s.verdict === 'PERDEMOS' ? '🛑 <b>Perdemos</b>'
    : s.verdict === 'BREAKEVEN' ? '🛡️ <b>Breakeven</b>'
    : '🏁 <b>Resultado por registar</b>';
  const explanation = outcome === 'TP3'
    ? 'O preço atravessou TP1, TP2 e TP3. Operação completa.'
    : outcome === 'TRAIL'
      ? 'TP1 e TP2 atingidos; o resto fechou no stop protegido do TP1.'
      : outcome === 'BE'
        ? 'TP1 atingido; o resto fechou no breakeven, na entrada.'
        : outcome === 'REVERSAL'
          ? 'Reversão confirmada; operação fechada antes de lutar contra a nova tendência.'
          : s.tpHit.length
          ? `Atingiu ${s.tpLabel}, mas o resto fechou no SL.`
          : 'Não atingiu TP1 e fechou no SL. Gestão de risco sempre.';
  return [
    `🏁 <b>Operação encerrada</b> — ${verdict} — ${tradeRef(trade)}`,
    explanation,
    `🎯 Entry <b>${fmtPrice(trade.asset, trade.entry)}</b> · Fecho ` +
    (s.closedPrice === null ? '<b>não registado</b>'
      : `<b>${fmtPrice(trade.asset, s.closedPrice)}</b>`) +
    ` · TP atingidos: <b>${esc(s.tpLabel)}</b> · Resultado: <b>${esc(s.resultLabel)}</b>`,
    'Resultado em R do journal (parciais em terços), sem lucro em euros prometido.',
    sourceWarningFor(source || trade.source) ? `⚠️ <b>${PAXG_SOURCE_WARNING}</b>` : '',
    '⚠️ Análise educacional. Operar envolve risco e pode resultar em perda ' +
    'de capital. Não é garantia de lucro.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].filter(Boolean).join('\n').slice(0, 1024);
}

// Ouro (spot/forex) fecha ao fim de semana: sexta 17:00 Nova Iorque até
// domingo 17:00 Nova Iorque. Nesse período não se dispara TP/SL com o
// preço parado da fonte pública. BTC negoceia 24/7.
export function isGoldMarketOpen(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t) => parts.find((x) => x.type === t)?.value;
  const day = get('weekday');
  const minutes = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
  if (day === 'Sat') return false;
  if (day === 'Sun') return minutes >= 17 * 60;
  if (day === 'Fri') return minutes < 17 * 60;
  return true;
}

class VipBotError extends Error {
  constructor(message, { code = 0, retryAfter = 0 } = {}) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}


// Reconstrói eventos só por extremos reais das velas (30m), em ordem.
// Preço pontual nunca cria TP: se a vela não tocou, não houve TP.
// Ambiguidade na mesma vela resolve contra a operação: se tocou TP e
// stop, não credita TP; se atravessou o SL original, nunca é BE/TRAIL.
export function simulateCandlePath(trade, candles, sinceMs = 0) {
  const long = trade.direction === 'BUY';
  const entry = Number(trade.entry), originalSl = Number(trade.stop_loss ?? trade.stopLoss);
  let activeStop = Number.isFinite(Number(trade.active_stop)) && trade.active_stop !== null
    ? Number(trade.active_stop) : originalSl;
  const tpHit = [1,2,3].map((n) => Boolean(Number(trade[`tp${n}_hit`])));
  let breakeven = Boolean(Number(trade.breakeven_hit)) && tpHit[0];
  let trailing = Boolean(Number(trade.trailing_hit)) && tpHit[1];
  if (!breakeven && !trailing) activeStop = originalSl;
  else if (trailing) activeStop = Number(trade.tp1);
  else if (breakeven) activeStop = entry;
  const events = [];
  let favorableExtreme = null, adverseExtreme = null, lastCandleAt = null;
  const touchesFav = (extreme, level) => long ? extreme >= level : extreme <= level;
  const touchesAdv = (extreme, level) => long ? extreme <= level : extreme >= level;
  const sorted = [...(candles || [])]
    .filter((c) => [c?.t,c?.o,c?.h,c?.l,c?.c].every((v) => Number.isFinite(Number(v))))
    .map((c) => ({t:Number(c.t),o:Number(c.o),h:Number(c.h),l:Number(c.l),c:Number(c.c)}))
    .filter((c) => c.t + 30*60000 > sinceMs)
    .sort((a,b) => a.t-b.t);
  for (const c of sorted) {
    lastCandleAt = c.t + 30*60000;
    const fav = long ? c.h : c.l;
    const adv = long ? c.l : c.h;
    favorableExtreme = favorableExtreme === null ? fav :
      (long ? Math.max(favorableExtreme,fav) : Math.min(favorableExtreme,fav));
    adverseExtreme = adverseExtreme === null ? adv :
      (long ? Math.min(adverseExtreme,adv) : Math.max(adverseExtreme,adv));
    const nextTp = [1,2,3].find((n) => !tpHit[n-1]);
    const favTouched = nextTp ? touchesFav(fav, Number(trade[`tp${nextTp}`])) : false;
    if (touchesAdv(adv, activeStop)) {
      const beyondOriginal = touchesAdv(adv, originalSl);
      const gapOpen = touchesAdv(c.o, originalSl);
      const outcome = beyondOriginal ? 'SL' : trailing ? 'TRAIL' : breakeven ? 'BE' : 'SL';
      return { events, terminal: { outcome,
        triggerPrice: gapOpen ? c.o : beyondOriginal ? originalSl : activeStop,
        observedPrice: adv, gapThroughStop: gapOpen,
        crossedOriginalSl: beyondOriginal, at: c.t },
        favorableExtreme, adverseExtreme, lastCandleAt, tpHit, activeStop, breakeven, trailing };
    }
    if (favTouched) {
      for (const n of [1,2,3]) {
        if (tpHit[n-1] || !touchesFav(fav, Number(trade[`tp${n}`]))) continue;
        // Sequencial: só credita se anteriores já estavam/ficaram validados.
        if (n > 1 && !tpHit[n-2]) break;
        tpHit[n-1] = true;
        events.push({ type:'TP', level:n, triggerPrice:Number(trade[`tp${n}`]), at:c.t });
        if (n === 1) { activeStop = entry; breakeven = true; }
        if (n === 2) { activeStop = Number(trade.tp1); trailing = true; }
        if (n === 3) return { events, terminal:{ outcome:'TP3',
          triggerPrice:Number(trade.tp3), observedPrice:fav, at:c.t },
          favorableExtreme, adverseExtreme, lastCandleAt, tpHit, activeStop, breakeven, trailing };
      }
    }
  }
  return { events, terminal:null, favorableExtreme, adverseExtreme,
           lastCandleAt, tpHit, activeStop, breakeven, trailing };
}

export function createTelegramVip(options = {}) {
  const env = options.env || process.env;
  const q = options.q;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;
  const sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const apiBase = (options.apiBase || env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
  const timeZone = options.timeZone || env.TIMEZONE || 'Europe/Lisbon';
  const checkSeconds = Math.max(15, Number(options.checkSeconds) ||
    Number(env.TELEGRAM_VIP_MONITOR_SECONDS) || 60);
  const getSignal = options.getSignal;
  const getPrice = options.getPrice;
  const getCandles = options.getCandles;
  const getBlackout = options.getBlackout;
  const executionBridge = options.executionBridge || createExecutionBridge({ env, fetchImpl, logger });
  const chartEnabled = options.chartEnabled ??
    !['0', 'off', 'false'].includes(String(env.TELEGRAM_VIP_CHART ?? '').trim().toLowerCase());
  const nowFn = options.now || (() => new Date());

  const token = String(options.token ?? env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const channelId = parseVipChannelId(options.channelId ?? env.TELEGRAM_VIP_CHANNEL_ID);
  const publishEnabled = options.publishEnabled ??
    !['0', 'off', 'false'].includes(String(env.TELEGRAM_VIP_PUBLISH ?? '').trim().toLowerCase());
  const enabled = Boolean(token && channelId && typeof q === 'function');

  let timer = null;
  let stopped = false;
  let publishing = false;
  let monitoring = false;

  const sanitize = (msg) => token
    ? String(msg ?? '').split(token).join('[token escondido]') : String(msg ?? '');
  const log = (...a) => logger.log('[vip-telegram]', ...a.map(sanitize));
  const logError = (...a) => (logger.error || logger.log)('[vip-telegram]', ...a.map(sanitize));

  let tablesReady = null;
  function ensureTables() {
    if (!tablesReady) {
      tablesReady = (async () => {
        await q('CREATE TABLE IF NOT EXISTS vip_invites(user_id INTEGER PRIMARY KEY, invite_link TEXT, created TEXT)');
        await q('CREATE TABLE IF NOT EXISTS telegram_vip_posts(day TEXT, slot INTEGER, signal_id TEXT, status TEXT, posted_at TEXT, PRIMARY KEY(day,slot))');
        await q(`CREATE TABLE IF NOT EXISTS telegram_vip_trades(
          signal_id TEXT PRIMARY KEY, day TEXT, slot INTEGER, asset TEXT,
          timeframe TEXT, direction TEXT, entry REAL, stop_loss REAL,
          tp1 REAL, tp2 REAL, tp3 REAL, message_id INTEGER,
          status TEXT DEFAULT 'ACTIVE',
          tp1_hit INTEGER DEFAULT 0, tp2_hit INTEGER DEFAULT 0,
          tp3_hit INTEGER DEFAULT 0, sl_hit INTEGER DEFAULT 0,
          close_notified INTEGER DEFAULT 0, chart_sent INTEGER DEFAULT 0,
          result_image_sent INTEGER DEFAULT 0,
          created_at TEXT, updated_at TEXT, closed_at TEXT)`);
        // BD antiga (sem chart_sent): operações já FECHADAS ficam com 1
        // para não receberem fotos atrasadas em massa; as novas são
        // inseridas explicitamente com chart_sent=0 (foto do fecho por sair).
        await q('ALTER TABLE telegram_vip_trades ADD COLUMN chart_sent INTEGER DEFAULT 1')
          .catch(() => {});
        // Mas uma operação ainda ATIVA (aberta antes de as fotos existirem)
        // ainda não fechou, logo a foto do fecho ainda não saiu: repõe 0
        // para ela sair quando fechar. Sem isto, essas operações fechavam
        // sem foto (chart_sent=1 herdado do DEFAULT).
        await q(`UPDATE telegram_vip_trades SET chart_sent=0
                  WHERE status='ACTIVE' AND COALESCE(close_notified,0)=0`)
          .catch(() => {});
        // Imagem final OPERAÇÃO ENCERRADA: BD antiga fica com 1 nas já
        // fechadas (sem imagens atrasadas em massa); operações ainda
        // ativas voltam a 0 para a imagem sair quando terminarem.
        await q('ALTER TABLE telegram_vip_trades ADD COLUMN result_image_sent INTEGER DEFAULT 1')
          .catch(() => {});
        await q(`UPDATE telegram_vip_trades SET result_image_sent=0
                  WHERE status='ACTIVE' AND COALESCE(close_notified,0)=0`)
          .catch(() => {});
        // Colunas 5.0 (gestão/journal): adicionadas sem apagar histórico.
        for (const col of [
          'active_stop REAL', 'breakeven_hit INTEGER DEFAULT 0',
          'trailing_hit INTEGER DEFAULT 0', 'outcome TEXT',
          'result_r REAL', 'closed_price REAL', 'cost_r REAL', 'net_result_r REAL',
          'max_favorable_r REAL DEFAULT 0', 'max_adverse_r REAL DEFAULT 0',
          'source TEXT', 'last_monitor_at TEXT', 'last_monitor_price REAL',
          'reversal_notified INTEGER DEFAULT 0',
        ]) {
          await q(`ALTER TABLE telegram_vip_trades ADD COLUMN ${col}`).catch(() => {});
        }
        await q(`UPDATE telegram_vip_trades SET active_stop=stop_loss
                  WHERE status='ACTIVE' AND active_stop IS NULL`).catch(() => {});
        // Operações de ouro anteriores à fonte OKX vieram sempre de PAXG
        // (Binance/Kraken): marca a classe para o preço OKX (~25 acima)
        // nunca fechar uma operação PAXG antiga por engano.
        await q(`UPDATE telegram_vip_trades
                  SET source='Kraken pública (PAXGUSD)'
                  WHERE asset='XAUUSD' AND (source IS NULL OR source='')`)
          .catch(() => {});
      })().catch((e) => { tablesReady = null; throw e; });
    }
    return tablesReady;
  }

  async function botRequest(method, makeRequest) {
    for (let attempt = 0; ; attempt++) {
      let r, j;
      try {
        const req = makeRequest();
        r = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
          method: 'POST',
          headers: req.headers,
          body: req.body,
          signal: AbortSignal.timeout(30000),
        });
        j = await r.json().catch(() => ({}));
      } catch (e) {
        throw new VipBotError(`sem rede a falar com a Bot API (${sanitize(e.message)})`);
      }
      if (j && j.ok) return j.result;
      const code = Number(j?.error_code) || r.status || 0;
      const retryAfter = Number(j?.parameters?.retry_after) || 0;
      if (code === 429 && attempt < 3) {
        const wait = Math.max(1, retryAfter || 5);
        log(`limite do Telegram (429): a esperar ${wait}s antes de repetir ${method}.`);
        await sleep(wait * 1000);
        continue;
      }
      throw new VipBotError(
        `Bot API ${method} falhou (${code}): ${sanitize(j?.description || 'erro desconhecido')}`,
        { code, retryAfter });
    }
  }

  const botCall = (method, payload) => botRequest(method, () => ({
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }));

  // sendPhoto por upload multipart (PNG gerado no servidor).
  function botCallPhoto(fields, pngBuffer, filename) {
    return botRequest('sendPhoto', () => {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) {
        if (v !== null && v !== undefined) form.append(k, String(v));
      }
      form.append('photo', new Blob([pngBuffer], { type: 'image/png' }), filename);
      return { headers: undefined, body: form };
    });
  }

  // Convite de uso único para um utilizador já aceite como VIP.
  // Devolve {ok, configured, link?, error?} — nunca lança, para a ativação
  // VIP no site não falhar por causa do Telegram.
  async function createInviteForUser(user) {
    if (!enabled) {
      return { ok: false, configured: false,
        error: 'Canal VIP Telegram não configurado (falta TELEGRAM_VIP_CHANNEL_ID ou o token no Render).' };
    }
    try {
      await ensureTables();
      const result = await botCall('createChatInviteLink', {
        chat_id: Number(channelId),
        name: `BLACK DIAMOND VIP ${user?.email || user?.id || ''}`.slice(0, 32),
        member_limit: 1, // uso único: só a pessoa que pagou entra
        expire_date: Math.floor(nowFn().getTime() / 1000) + 7 * 24 * 3600, // 7 dias
      });
      const link = result?.invite_link;
      if (!link) throw new VipBotError('Bot API não devolveu o link de convite.');
      const created = nowFn().toISOString();
      await q('INSERT INTO vip_invites(user_id,invite_link,created) VALUES(?,?,?) ' +
              'ON CONFLICT(user_id) DO UPDATE SET invite_link=excluded.invite_link, created=excluded.created',
              [user.id, link, created]);
      log(`convite VIP único gerado para o utilizador ${user.id}.`);
      return { ok: true, configured: true, link };
    } catch (e) {
      logError(`não consegui gerar o convite VIP: ${e.message}`);
      return { ok: false, configured: true, error: sanitize(e.message) };
    }
  }

  async function getInviteForUser(userId) {
    try {
      await ensureTables();
      const rows = await q('SELECT invite_link FROM vip_invites WHERE user_id=?', [userId]);
      return rows[0]?.invite_link || null;
    } catch { return null; }
  }

  // Ao despromover de VIP: revoga o link guardado (se ainda não foi usado)
  // e apaga-o. Quem já entrou no canal tem de ser removido à mão pelo dono.
  async function revokeInviteForUser(userId) {
    if (!enabled) return { ok: false, configured: false };
    try {
      await ensureTables();
      const link = await getInviteForUser(userId);
      if (link) {
        await botCall('revokeChatInviteLink', { chat_id: Number(channelId), invite_link: link })
          .catch(() => {});
        await q('DELETE FROM vip_invites WHERE user_id=?', [userId]);
      }
      return { ok: true, configured: true };
    } catch (e) {
      return { ok: false, configured: true, error: sanitize(e.message) };
    }
  }

  // Foto do gráfico real da operação (abertura e fecho): velas reais da
  // mesma fonte pública, PNG desenhado no servidor. Lança se a fonte de
  // velas falhar — quem chama decide (abertura: regista e segue; fecho:
  // liberta a reclamação e tenta no próximo ciclo). Sem velas reais,
  // nenhuma foto sai (nunca gráfico inventado).
  async function sendChartPhoto(trade, outcome, price = null, preset = null, observedPrice = null) {
    if (!chartEnabled) return false;
    let candles = preset?.candles || null;
    let source = preset?.source || trade.source || null;
    let sourceWarning = preset?.sourceWarning || sourceWarningFor(source);
    if (!candles) {
      if (typeof getCandles !== 'function') return false;
      const r = await getCandles(trade.asset, trade.timeframe, trade.source || null);
      candles = r?.candles || r;
      source = r?.source || source;
      sourceWarning = r?.sourceWarning || sourceWarningFor(source);
    }
    // Níveis e velas têm de ser da mesma classe de fonte (OKX ≠ PAXG).
    const tradeClass = sourceClassFor(trade.source);
    const chartClass = sourceClassFor(source);
    if (tradeClass && chartClass && tradeClass !== chartClass) {
      throw new Error(`fonte da foto (${source}) difere da fonte da operação (${trade.source})`);
    }
    // Etiquetas BUY/SELL só do journal real deste ativo/timeframe
    // (inclui esta operação, já registada). Se a leitura falhar, a
    // foto sai só com o momento confirmado desta operação.
    const markers = await getJournalMarkers(trade.asset, trade.timeframe)
      .catch(() => []);
    const png = renderTradeChartPng({ trade, candles, outcome,
                                      currentPrice: price, source, sourceWarning,
                                      markers });
    const fields = {
      chat_id: Number(channelId),
      caption: formatChartCaption(trade, outcome, price, source, sourceWarning, observedPrice),
      parse_mode: 'HTML',
    };
    if (trade.message_id) {
      fields.reply_to_message_id = Number(trade.message_id);
      fields.allow_sending_without_reply = 'true';
    }
    await botCallPhoto(fields, png,
      `black-diamond-${String(trade.asset).toLowerCase()}-${outcome.toLowerCase()}.png`);
    log(`foto do gráfico real enviada (${outcome}): ${trade.asset} ${trade.timeframe} ${trade.direction} entry ${trade.entry}.`);
    return true;
  }

  // Imagem final OPERAÇÃO ENCERRADA (ganhámos/perdemos/breakeven pelo
  // result_r real). Não precisa de velas: usa níveis, fecho e R guardados,
  // por isso sai mesmo se a fonte de velas falhar. Lança se o Telegram
  // falhar — quem chama liberta a reclamação e tenta no próximo ciclo.
  async function sendClosedResultImage(trade, outcome, price = null, resultR = null) {
    if (!chartEnabled) return false;
    const png = renderClosedResultPng({
      trade, outcome, closedPrice: price, resultR,
      source: trade.source || null,
      sourceWarning: sourceWarningFor(trade.source),
    });
    const fields = {
      chat_id: Number(channelId),
      caption: formatClosedResultCaption(trade, outcome, price, resultR),
      parse_mode: 'HTML',
    };
    if (trade.message_id) {
      fields.reply_to_message_id = Number(trade.message_id);
      fields.allow_sending_without_reply = 'true';
    }
    await botCallPhoto(fields, png,
      `black-diamond-${String(trade.asset).toLowerCase()}-encerrada-${outcome.toLowerCase()}.png`);
    log(`imagem OPERAÇÃO ENCERRADA enviada (${outcome}): ${trade.asset} ${trade.timeframe} ${trade.direction} entry ${trade.entry}.`);
    return true;
  }


  // Etiquetas BUY/SELL dos gráficos: só operações reais já registadas
  // no journal (telegram_vip_trades), na hora de abertura guardada.
  // Nunca derivadas do indicador atual nem deslocadas depois (sem
  // repaint): operação que não abriu no VIP não ganha etiqueta.
  // Devolve só direção + hora (sem Entry/SL/TP) para o gráfico do site.
  async function getJournalMarkers(asset, timeframe, limit = 50) {
    try {
      await ensureTables();
      const rows = await q(
        `SELECT signal_id, direction, entry, created_at, status, outcome
           FROM telegram_vip_trades
          WHERE asset=? AND timeframe=? AND created_at IS NOT NULL
          ORDER BY created_at DESC LIMIT ?`,
        [asset, timeframe, Math.max(1, Math.min(100, Number(limit) || 50))]);
      return rows
        .filter((r) => ['BUY', 'SELL'].includes(r.direction) &&
                       Number.isFinite(Date.parse(r.created_at || '')))
        .map((r) => ({ signalId: r.signal_id, direction: r.direction,
                       entry: Number(r.entry), at: r.created_at,
                       status: r.status, outcome: r.outcome || null }));
    } catch { return []; }
  }

  async function getStats() {
    try {
      await ensureTables();
      const rows = await q(
        "SELECT * FROM telegram_vip_trades WHERE status='CLOSED' ORDER BY closed_at");
      return { ...tradeStats(rows), week: weeklyTradeStats(rows, nowFn()) };
    } catch { return { ...tradeStats([]), week: weeklyTradeStats([], nowFn()) }; }
  }

  // Publica uma tentativa (um ativo) da janela atual, se passar e
  // ainda não tiver sido publicada. Devolve um resumo; erros nunca
  // derrubam o site nem travam a tentativa do outro ativo.
  async function publishAttempt(slot, at) {
    try {
      await ensureTables();
      const existing = await q(
        'SELECT signal_id,status FROM telegram_vip_posts WHERE day=? AND slot=?',
        [slot.day, slot.postSlot]);
      if (existing.length) return { ok: true, skipped: 'already-posted', slot };

      // Limite do dia: até 15 publicados no total, mesmo com BTC 24h.
      const postedToday = await q(
        "SELECT COUNT(*) AS n FROM telegram_vip_posts WHERE day=? AND status='POSTED'",
        [slot.day]);
      const postedCount = Number(postedToday[0]?.n) || 0;
      if (postedCount >= VIP_DAILY_LIMIT) {
        return { ok: true, skipped: 'daily-limit', slot };
      }
      slot.signalNumber = postedCount + 1;

      // Blackout 5.0: notícia USD de alto impacto a ±30 min retém o
      // sinal sem reclamar o horário. Calendário indisponível não
      // bloqueia com eventos inventados.
      if (typeof getBlackout === 'function') {
        try {
          const blackout = await getBlackout(at);
          if (blackout?.blocked) {
            log(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} retido (${blackout.reason}).`);
            return { ok: true, skipped: 'news-blackout', slot,
                     reasons: [blackout.reason], event: blackout.event };
          }
        } catch (e) {
          logError(`calendário económico indisponível (sem blackout): ${e.message}`);
        }
      }

      let signal;
      try {
        signal = await getSignal(slot.asset, slot.timeframe);
      } catch (e) {
        // Fonte real indisponível: não inventa sinal; tenta no próximo ciclo
        // ainda dentro da janela deste horário.
        logError(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} adiado (fonte indisponível): ${e.message}`);
        return { ok: false, skipped: 'unavailable', slot, error: sanitize(e.message) };
      }
      if (!signal || signal.unavailable || !signal.id) {
        logError(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} adiado: dados de mercado indisponíveis.`);
        return { ok: false, skipped: 'unavailable', slot };
      }

      // VIP qualidade: sinal que não passa fica retido SEM
      // reclamar o horário — tenta outra vez dentro da janela de 55 min.
      const moment = assessVipMoment(signal);
      if (!moment.ok) {
        log(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} retido (VIP qualidade): ${moment.reasons.join('; ')}.`);
        return { ok: true, skipped: 'not-right-moment', slot, reasons: moment.reasons };
      }

      // O mesmo sinal (mesma vela) não se repete — nem a passar a
      // meia-noite com o BTC 24h.
      const sameSignal = await q(
        'SELECT slot FROM telegram_vip_posts WHERE signal_id=? AND status=?',
        [signal.id, 'POSTED']);
      if (sameSignal.length) {
        await q('INSERT INTO telegram_vip_posts(day,slot,signal_id,status,posted_at) VALUES(?,?,?,?,?) ' +
                'ON CONFLICT(day,slot) DO NOTHING',
                [slot.day, slot.postSlot, signal.id, 'SKIPPED-DUP', nowFn().toISOString()]);
        return { ok: true, skipped: 'duplicate-signal', slot };
      }

      // Exposição ativa: não duplicar a mesma operação ativa
      // ativo+timeframe+direção, não abrir oposta no mesmo
      // ativo+timeframe em <4h, e tetos globais 10/6/5. Fica retido
      // sem reclamar a tentativa (pode sair mais tarde na janela se
      // uma operação anterior fechar entretanto).
      const activeTrades = await q(
        "SELECT asset,timeframe,direction,entry,created_at FROM telegram_vip_trades WHERE status='ACTIVE'");
      const exposureLocal = assessActiveExposure(signal, activeTrades, at);
      const exposureGlobal = assessGlobalExposure(signal, activeTrades);
      const exposure = { ok: exposureLocal.ok && exposureGlobal.ok,
                         reasons: [...exposureLocal.reasons, ...exposureGlobal.reasons] };
      if (!exposure.ok) {
        log(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} retido (exposição ativa): ${exposure.reasons.join('; ')}.`);
        return { ok: true, skipped: 'active-exposure', slot, reasons: exposure.reasons };
      }
      // Circuit breaker: sequência de SL / limite de risco do dia.
      const recentClosed = await q(
        `SELECT * FROM telegram_vip_trades WHERE status='CLOSED'
          ORDER BY closed_at DESC LIMIT 20`).catch(() => []);
      const dayRows = await q(
        `SELECT COALESCE(SUM(result_r),0) AS total FROM telegram_vip_trades
          WHERE status='CLOSED' AND day=? AND result_r IS NOT NULL`,
        [slot.day]).catch(() => []);
      const cooldown = assessRiskCooldown(signal, recentClosed, at,
        dayRows.length ? Number(dayRows[0].total) : null);
      if (!cooldown.ok) {
        log(`sinal VIP ${slot.time} ${slot.asset} ${slot.timeframe} retido (risco): ${cooldown.reasons.join('; ')}.`);
        return { ok: true, skipped: 'risk-cooldown', slot, reasons: cooldown.reasons };
      }
      slot.stats = await getStats();

      // Reclama o horário ANTES de enviar: se o Render reiniciar a meio,
      // não duplica (no pior caso perde-se um sinal, nunca repete).
      await q('INSERT INTO telegram_vip_posts(day,slot,signal_id,status,posted_at) VALUES(?,?,?,?,?)',
              [slot.day, slot.postSlot, signal.id, 'SENDING', nowFn().toISOString()]);
      let sent;
      try {
        sent = await botCall('sendMessage', {
          chat_id: Number(channelId),
          text: formatVipSignal(signal, slot),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
      } catch (e) {
        // Falhou o envio: liberta o horário para tentar outra vez na janela.
        await q('DELETE FROM telegram_vip_posts WHERE day=? AND slot=? AND status=?',
                [slot.day, slot.postSlot, 'SENDING']).catch(() => {});
        throw e;
      }
      await q('UPDATE telegram_vip_posts SET status=?, posted_at=? WHERE day=? AND slot=?',
              ['POSTED', nowFn().toISOString(), slot.day, slot.postSlot]);
      // Guarda a operação ativa para os avisos TP1/TP2/TP3/SL. Se isto
      // falhar, o sinal já está publicado — regista e segue (sem duplicar).
      const levels = [signal.entry, signal.stopLoss, signal.takeProfit1,
                      signal.takeProfit2, signal.takeProfit3].map(Number);
      let chartPosted = false;
      if (levels.every(Number.isFinite) && ['BUY', 'SELL'].includes(signal.direction)) {
        const nowIso = at.toISOString();
        const createdAt = signal.createdAt && Number.isFinite(Date.parse(signal.createdAt))
          ? signal.createdAt : nowIso;
        const trade = {
          signal_id: signal.id, asset: signal.asset, timeframe: signal.timeframe,
          direction: signal.direction, entry: levels[0], stop_loss: levels[1],
          tp1: levels[2], tp2: levels[3], tp3: levels[4],
          message_id: Number(sent?.message_id) || null,
          created_at: createdAt, source: signal.source || null, chart_sent: 0,
          result_image_sent: 0,
        };
        let stored = true;
        await q(`INSERT INTO telegram_vip_trades(signal_id,day,slot,asset,timeframe,
                   direction,entry,stop_loss,active_stop,tp1,tp2,tp3,message_id,status,chart_sent,result_image_sent,created_at,updated_at,source)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(signal_id) DO NOTHING`,
                [signal.id, slot.day, slot.postSlot, signal.asset, signal.timeframe,
                 signal.direction, levels[0], levels[1], levels[1], levels[2], levels[3], levels[4],
                 trade.message_id, 'ACTIVE', 0, 0, createdAt, nowIso, trade.source])
          .catch((e) => { stored = false;
            logError(`sinal publicado mas não guardei a operação p/ TP/SL: ${e.message}`); });
        // Foto do gráfico real logo na abertura (best effort: se falhar, o
        // sinal já está publicado e a foto do fecho continua a sair).
        if (stored) {
          executionBridge.send({ event: 'open', signalId: signal.id, asset: signal.asset,
            timeframe: signal.timeframe, direction: signal.direction, entry: levels[0],
            stopLoss: levels[1], takeProfit1: levels[2], takeProfit2: levels[3],
            takeProfit3: levels[4], source: trade.source }).catch(() => {});
          try {
            chartPosted = await sendChartPhoto(trade, 'OPEN', signal.entry,
              { candles: signal.candles || null, source: signal.source || null,
                sourceWarning: signal.sourceWarning || null });
          } catch (e) {
            logError(`foto do gráfico de abertura falhou (sinal publicado na mesma): ${e.message}`);
          }
        }
      }
      log(`sinal VIP ${slot.signalNumber}/${VIP_DAILY_LIMIT} publicado (${slot.asset} ${slot.timeframe}, ${slot.time}, confiança ${signal.confidenceScore}).`);
      return { ok: true, posted: true, chartPosted, slot, signalId: signal.id };
    } catch (e) {
      logError(`publicação VIP falhou (tento outra vez): ${e.message}`);
      return { ok: false, error: sanitize(e.message), retryAfter: e.retryAfter || 0, slot };
    }
  }

  // De hora a hora, antes de tentar abrir: se uma operação ativa com
  // pelo menos 1h tiver reversão oposta CONFIRMADA, avisa e fecha.
  // Só depois as tentativas normais avaliam o contrário no filtro.
  async function checkConfirmedReversals(at) {
    let closed = 0;
    const active = await q("SELECT * FROM telegram_vip_trades WHERE status='ACTIVE' ORDER BY created_at")
      .catch(() => []);
    for (const trade of active) {
      const ageMs = at.getTime() - (Date.parse(trade.created_at || '') || 0);
      if (ageMs < 60 * 60000 || Number(trade.reversal_notified)) continue;
      let signal;
      try { signal = await getSignal(trade.asset, trade.timeframe); }
      catch { continue; }
      if (!signal || signal.unavailable || !assessConfirmedReversal(trade, signal).ok) continue;
      await claimAndSend(trade, 'reversal_notified', formatReversalAlert(trade, signal));
      await closeTrade(trade, 'REVERSAL', Number(signal.entry), { observedPrice: Number(signal.entry) });
      closed++;
      log(`reversão confirmada: ${trade.asset} ${trade.timeframe} ${trade.direction} fechada; contrário só se passar no filtro.`);
    }
    return closed;
  }

  // Janela atual: tenta os dois ativos de dia (ouro + BTC) em
  // sequência — a segunda tentativa já vê a primeira operação ativa
  // nos tetos de exposição — ou só BTC à noite/ouro fechado.
  async function publishDue(at = nowFn()) {
    if (!enabled) return { ok: false, skipped: 'disabled' };
    if (!publishEnabled) return { ok: false, skipped: 'publish-off' };
    if (typeof getSignal !== 'function') return { ok: false, skipped: 'no-signal-source' };
    if (publishing) return { ok: false, skipped: 'busy' };
    const attempts = vipAttemptsFor(at, timeZone);
    if (!attempts.length) return { ok: true, skipped: 'no-slot' };
    publishing = true;
    try {
      await checkConfirmedReversals(at).catch((e) =>
        logError(`verificação de reversão falhou (sem fechar nada): ${e.message}`));
      const results = [];
      for (const slot of attempts) {
        results.push(await publishAttempt(slot, at));
      }
      const posted = results.filter((r) => r.posted);
      if (posted.length) {
        return { ok: true, posted: true, postedCount: posted.length,
                 chartPosted: posted.some((r) => r.chartPosted),
                 slot: posted[0].slot, signalId: posted[0].signalId,
                 attempts: results };
      }
      // Sem publicação: devolve a razão mais útil (a primeira que não
      // seja só "já publicado"), mantendo todas em attempts.
      const main = results.find((r) => r.skipped && r.skipped !== 'already-posted')
        || results[0];
      return { ...main, attempts: results };
    } finally {
      publishing = false;
    }
  }


  async function sendTradeAlert(trade, text) {
    const payload = {
      chat_id: Number(channelId), text, parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (trade.message_id) {
      payload.reply_to_message_id = Number(trade.message_id);
      payload.allow_sending_without_reply = true;
    }
    return botCall('sendMessage', payload);
  }

  // Reclama um nível ANTES de enviar (estado persistente): se o Render
  // reiniciar a meio, o aviso não duplica. Se o envio falhar, liberta o
  // nível para tentar no próximo ciclo.
  async function claimAndSend(trade, column, text) {
    await q(`UPDATE telegram_vip_trades SET ${column}=1, updated_at=? WHERE signal_id=?`,
            [nowFn().toISOString(), trade.signal_id]);
    try {
      await sendTradeAlert(trade, text);
      trade[column] = 1;
      return true;
    } catch (e) {
      await q(`UPDATE telegram_vip_trades SET ${column}=0, updated_at=? WHERE signal_id=?`,
              [nowFn().toISOString(), trade.signal_id]).catch(() => {});
      throw e;
    }
  }

  // Fecha a operação: mensagem "à espera do próximo sinal" + foto do
  // gráfico real do fecho (COMPLETO) + imagem final OPERAÇÃO ENCERRADA,
  // cada uma uma única vez (reclamadas na BD antes de enviar). Se uma
  // foto falhar (fonte de velas ou Telegram em baixo), a reclamação é
  // libertada e o monitor tenta outra vez no ciclo seguinte — a operação
  // já fechada com chart_sent=0 ou result_image_sent=0 volta a ser
  // apanhada. Devolve quantas mensagens saíram nesta chamada.
  async function closeTrade(trade, outcome, price = null, opts = {}) {
    let sent = 0;
    if (!Number(trade.close_notified)) {
      await claimAndSend(trade, 'close_notified', formatWaitingAlert(trade, outcome));
      sent++;
    }
    const nowIso = nowFn().toISOString();
    // Resultado em R ponderado por parciais em terços: TP1=1R, TP2=2R,
    // TP3=3R; BE fecha o resto a 0R, TRAIL a 1R, SL a -1R.
    const riskDist0 = Math.abs(Number(trade.entry) - Number(trade.stop_loss));
    const actualFinalR = riskDist0 > 0 && Number.isFinite(Number(price)) && price !== null
      ? (trade.direction === 'BUY' ? Number(price) - Number(trade.entry)
                                   : Number(trade.entry) - Number(price)) / riskDist0
      : null;
    const finalR = outcome === 'TP3' ? 3 : outcome === 'TRAIL' ? 1
      : outcome === 'BE' ? 0
      : outcome === 'REVERSAL' ? Math.max(-1, Math.min(2, actualFinalR ?? 0))
      : opts.gapThroughStop && actualFinalR !== null ? Math.min(-1, actualFinalR) : -1;
    let resultR = 0, remaining = 1;
    if (Number(trade.tp1_hit)) { resultR += 1 / 3; remaining -= 1 / 3; }
    if (Number(trade.tp2_hit)) { resultR += 2 / 3; remaining -= 1 / 3; }
    if (outcome === 'TP3' && Number(trade.tp3_hit)) {
      resultR += 3 / 3; remaining = 0;
    }
    resultR = +(resultR + remaining * finalR).toFixed(2);
    const riskDist = Math.abs(Number(trade.entry) - Number(trade.stop_loss));
    const cost = costInR(trade.asset,
      Date.parse(trade.created_at || '') || Date.now(), riskDist);
    const costR = cost ? cost.costR : null;
    const netResultR = costR === null ? null : +(resultR - costR).toFixed(4);
    executionBridge.send({ event: 'close', signalId: trade.signal_id, asset: trade.asset,
      timeframe: trade.timeframe, direction: trade.direction, outcome,
      grossResultR: resultR, costR, netResultR,
      closedPrice: Number.isFinite(Number(price)) && price !== null ? Number(price) : null })
      .catch(() => {});
    await q(`UPDATE telegram_vip_trades SET status='CLOSED', outcome=?,
               result_r=?, cost_r=?, net_result_r=?,
               closed_price=COALESCE(?, closed_price),
               closed_at=COALESCE(closed_at, ?), updated_at=?
              WHERE signal_id=?`,
            [outcome, resultR, costR, netResultR,
             Number.isFinite(Number(price)) && price !== null ? Number(price) : null,
             nowIso, nowIso, trade.signal_id])
      .catch(async () => {
        await q("UPDATE telegram_vip_trades SET status='CLOSED', closed_at=?, updated_at=? WHERE signal_id=?",
                [nowIso, nowIso, trade.signal_id]);
      });
    trade.status = 'CLOSED';
    trade.outcome = outcome;
    trade.result_r = resultR; trade.cost_r = costR; trade.net_result_r = netResultR;
    if (Number.isFinite(Number(price)) && price !== null) {
      trade.closed_price = Number(price);
    }
    if (!Number(trade.chart_sent)) {
      if (!chartEnabled || typeof getCandles !== 'function') {
        await q('UPDATE telegram_vip_trades SET chart_sent=1, updated_at=? WHERE signal_id=?',
                [nowIso, trade.signal_id]).catch(() => {});
        trade.chart_sent = 1;
      } else {
        await q('UPDATE telegram_vip_trades SET chart_sent=1, updated_at=? WHERE signal_id=?',
                [nowFn().toISOString(), trade.signal_id]);
        try {
          if (await sendChartPhoto(trade, outcome, price, null, opts.observedPrice ?? null)) {
            trade.chart_sent = 1;
            sent++;
          } else {
            await q('UPDATE telegram_vip_trades SET chart_sent=0, updated_at=? WHERE signal_id=?',
                    [nowFn().toISOString(), trade.signal_id]).catch(() => {});
            trade.chart_sent = 0;
          }
        } catch (e) {
          await q('UPDATE telegram_vip_trades SET chart_sent=0, updated_at=? WHERE signal_id=?',
                  [nowFn().toISOString(), trade.signal_id]).catch(() => {});
          trade.chart_sent = 0;
          logError(`foto do gráfico de fecho falhou (${trade.asset} ${outcome}); ` +
                   `tento outra vez no próximo ciclo: ${e.message}`);
        }
      }
    }
    // Imagem final de resultado, sempre depois da foto COMPLETO e uma
    // única vez por fecho (TP3/SL/breakeven/stop protegido).
    if (!Number(trade.result_image_sent)) {
      if (!chartEnabled) {
        await q('UPDATE telegram_vip_trades SET result_image_sent=1, updated_at=? WHERE signal_id=?',
                [nowFn().toISOString(), trade.signal_id]).catch(() => {});
        trade.result_image_sent = 1;
      } else {
        await q('UPDATE telegram_vip_trades SET result_image_sent=1, updated_at=? WHERE signal_id=?',
                [nowFn().toISOString(), trade.signal_id]);
        try {
          if (await sendClosedResultImage(trade, outcome,
                trade.closed_price ?? price, resultR)) {
            trade.result_image_sent = 1;
            sent++;
          } else {
            await q('UPDATE telegram_vip_trades SET result_image_sent=0, updated_at=? WHERE signal_id=?',
                    [nowFn().toISOString(), trade.signal_id]).catch(() => {});
            trade.result_image_sent = 0;
          }
        } catch (e) {
          await q('UPDATE telegram_vip_trades SET result_image_sent=0, updated_at=? WHERE signal_id=?',
                  [nowFn().toISOString(), trade.signal_id]).catch(() => {});
          trade.result_image_sent = 0;
          logError(`imagem OPERAÇÃO ENCERRADA falhou (${trade.asset} ${outcome}); ` +
                   `tento outra vez no próximo ciclo: ${e.message}`);
        }
      }
    }
    log(`operação VIP fechada (${outcome}): ${trade.asset} ${trade.direction} entry ${trade.entry}.`);
    return sent;
  }

  // Vigia o preço real das operações VIP ativas e avisa TP1/TP2/TP3/SL,
  // uma única vez por nível. Fonte indisponível = não dispara nada
  // (nunca inventa preço); tenta outra vez no próximo ciclo.
  async function monitorTrades(at = nowFn()) {
    if (!enabled) return { ok: false, skipped: 'disabled', alerts: 0 };
    if (typeof getPrice !== 'function') return { ok: false, skipped: 'no-price-source', alerts: 0 };
    if (monitoring) return { ok: false, skipped: 'busy', alerts: 0 };
    monitoring = true;
    let alerts = 0;
    try {
      await ensureTables();
      // Ativas + fechadas com foto do gráfico ou imagem final ainda por
      // enviar (retry sem duplicar o que já saiu).
      const trades = await q(
        `SELECT * FROM telegram_vip_trades
          WHERE status='ACTIVE'
             OR (status='CLOSED'
                 AND (COALESCE(chart_sent,0)=0 OR COALESCE(result_image_sent,0)=0)
                 AND (tp3_hit=1 OR sl_hit=1 OR outcome IS NOT NULL))
          ORDER BY created_at`);
      if (!trades.length) return { ok: true, alerts: 0, active: 0 };

      // Preço uma vez por ativo (mesmas fontes reais do site), só p/ ativas.
      // Preço por ativo E classe de fonte da operação: uma operação PAXG
      // antiga continua vigiada em PAXG e uma OKX em OKX — nunca mistura.
      const prices = {};
      const priceKey = (t) => `${t.asset}|${sourceClassFor(t.source) || 'auto'}`;
      const wanted = new Map();
      for (const t of trades.filter((x) => x.status === 'ACTIVE')) {
        if (!wanted.has(priceKey(t))) wanted.set(priceKey(t), t);
      }
      for (const [key, rep] of wanted) {
        const asset = rep.asset;
        if (asset === 'XAUUSD' && !isGoldMarketOpen(at)) {
          prices[key] = { closed: true };
          continue;
        }
        try {
          const r = await getPrice(asset, rep.source || null);
          const price = Number(r?.price ?? r);
          if (!Number.isFinite(price) || price <= 0) throw new Error('preço inválido da fonte');
          const gotClass = sourceClassFor(r?.source);
          const wantClass = sourceClassFor(rep.source);
          if (wantClass && gotClass && wantClass !== gotClass) {
            throw new Error(`fonte do preço (${r.source}) difere da operação (${rep.source})`);
          }
          prices[key] = { price, source: r?.source || null,
                          sourceWarning: r?.sourceWarning || sourceWarningFor(r?.source) };
        } catch (e) {
          prices[key] = { error: sanitize(e.message) };
          logError(`preço ${asset} indisponível (sem avisos TP/SL neste ciclo): ${e.message}`);
        }
      }

      for (const trade of trades) {
        try {
          // Fechada com foto do gráfico por enviar (fonte falhou antes):
          // tenta outra vez, sem precisar de preço.
          if (trade.status === 'CLOSED') {
            alerts += await closeTrade(trade,
              trade.outcome || (Number(trade.tp3_hit) ? 'TP3' : 'SL'),
              trade.closed_price ?? null);
            continue;
          }
          // Fecho já atingido mas mensagem final por enviar (reinício a
          // meio): envia o "à espera do próximo sinal" sem precisar de preço.
          if (Number(trade.tp3_hit) || Number(trade.sl_hit)) {
            alerts += await closeTrade(trade,
              trade.outcome || (Number(trade.tp3_hit) ? 'TP3' : 'SL'),
              trade.closed_price ?? null);
            continue;
          }
          const info = prices[`${trade.asset}|${sourceClassFor(trade.source) || 'auto'}`];
          if (!info || info.closed || info.error) continue;
          const price = info.price;
          const long = trade.direction === 'BUY';
          const riskDist = Math.abs(Number(trade.entry) - Number(trade.stop_loss));
          const createdMs = Date.parse(trade.created_at || '') || 0;
          const lastMonitorMs = Date.parse(trade.last_monitor_at || '') || 0;
          // Reprocessa a vela atual (extremos atualizam ao minuto);
          // flags impedem duplicar TP já validado.
          const sinceMs = Math.max(createdMs, lastMonitorMs ? lastMonitorMs - 30*60000 : 0);
          let path = null;
          if (typeof getCandles === 'function') {
            // Verdade do journal: TP/SL só por high/low reais das velas
            // 30m da mesma fonte, em sequência. Preço pontual sozinho
            // nunca cria TP1/GANHAMOS (bug BTC SELL 45222→47327).
            try {
              const r = await getCandles(trade.asset, '30m', trade.source || null,
                { allowStale:false, purpose:'monitor' });
              const candles = r?.candles || r;
              const gotClass = sourceClassFor(r?.source);
              const wantClass = sourceClassFor(trade.source);
              if (wantClass && gotClass && wantClass !== gotClass) {
                throw new Error(`fonte das velas (${r.source}) difere da operação (${trade.source})`);
              }
              if (!Array.isArray(candles) || !candles.length) throw new Error('sem velas reais');
              const lastT = Math.max(...candles.map((c) => Number(c.t) || 0));
              if (lastT && at.getTime() - lastT > 2*60*60000) throw new Error('velas desatualizadas');
              if (!lastMonitorMs) {
                // Primeira monitorização / estado herdado: reconstrói
                // desde a abertura sem confiar em tp*_hit/active_stop.
                // Corrige TP falso antes de fechar/resultar.
                const fresh = { ...trade, tp1_hit:0, tp2_hit:0, tp3_hit:0,
                  breakeven_hit:0, trailing_hit:0, active_stop:trade.stop_loss };
                path = simulateCandlePath(fresh, candles, createdMs);
                const stored = [1,2,3].map((n)=>Boolean(Number(trade[`tp${n}_hit`])));
                if (stored.some((v,i)=>v && !path.tpHit[i])) {
                  logError(`journal corrigido (${trade.asset}): TP guardado sem toque nas velas foi retirado.`);
                }
                for (const n of [1,2,3]) trade[`tp${n}_hit`] = path.tpHit[n-1] ? 1 : 0;
                trade.breakeven_hit = path.breakeven ? 1 : 0;
                trade.trailing_hit = path.trailing ? 1 : 0;
                trade.active_stop = path.activeStop;
                await q(`UPDATE telegram_vip_trades SET tp1_hit=?,tp2_hit=?,tp3_hit=?,
                           breakeven_hit=?,trailing_hit=?,active_stop=?,updated_at=?
                          WHERE signal_id=?`,
                        [trade.tp1_hit,trade.tp2_hit,trade.tp3_hit,trade.breakeven_hit,
                         trade.trailing_hit,trade.active_stop,nowFn().toISOString(),trade.signal_id])
                  .catch(()=>{});
                // Não reenvia TP que já tinha saído; envia só os novos.
                path.events = path.events.filter((ev)=>!stored[ev.level-1]);
              } else {
                path = simulateCandlePath(trade, candles, sinceMs);
              }
            } catch (e) {
              logError(`sem validação por velas (${trade.asset}); nenhum TP/SL creditado neste ciclo: ${e.message}`);
              continue;
            }
          } else {
            // Sem fonte de velas (testes/legado): segmento pontual, mas
            // atravessar SL original nunca vira BE/TRAIL.
            const beyondOriginal = long ? price <= Number(trade.stop_loss)
                                        : price >= Number(trade.stop_loss);
            const activeStop0 = Number.isFinite(Number(trade.active_stop)) && trade.active_stop !== null
              ? Number(trade.active_stop) : Number(trade.stop_loss);
            const hitStop = long ? price <= activeStop0 : price >= activeStop0;
            path = { events:[], favorableExtreme:price, adverseExtreme:price,
              lastCandleAt:at.getTime(), terminal:null };
            if (hitStop) {
              path.terminal = { outcome: beyondOriginal ? 'SL'
                  : Number(trade.trailing_hit) ? 'TRAIL'
                  : Number(trade.breakeven_hit) ? 'BE' : 'SL',
                triggerPrice: beyondOriginal ? Number(trade.stop_loss) : activeStop0,
                observedPrice: price, crossedOriginalSl:beyondOriginal };
            } else {
              for (const n of [1,2,3]) {
                if (Number(trade[`tp${n}_hit`])) continue;
                const hit = long ? price >= Number(trade[`tp${n}`])
                                 : price <= Number(trade[`tp${n}`]);
                if (!hit) break;
                path.events.push({type:'TP',level:n,triggerPrice:Number(trade[`tp${n}`])});
                if (n===3) path.terminal={outcome:'TP3',triggerPrice:Number(trade.tp3),observedPrice:price};
              }
            }
          }
          // Excursões só dos extremos validados.
          if (riskDist > 0 && path.favorableExtreme !== null) {
            const favR = (long ? path.favorableExtreme - Number(trade.entry)
                               : Number(trade.entry) - path.favorableExtreme) / riskDist;
            const advR = (long ? path.adverseExtreme - Number(trade.entry)
                               : Number(trade.entry) - path.adverseExtreme) / riskDist;
            trade.max_favorable_r = +Math.max(Number(trade.max_favorable_r)||0, favR).toFixed(2);
            trade.max_adverse_r = +Math.min(Number(trade.max_adverse_r)||0, advR).toFixed(2);
            await q(`UPDATE telegram_vip_trades SET max_favorable_r=?,
                       max_adverse_r=?, updated_at=? WHERE signal_id=?`,
                    [trade.max_favorable_r, trade.max_adverse_r,
                     nowFn().toISOString(), trade.signal_id]).catch(() => {});
          }
          for (const ev of path.events) {
            await claimAndSend(trade, `tp${ev.level}_hit`,
              formatTpAlert(trade, ev.level, ev.triggerPrice, info.source));
            alerts++;
            if (ev.level === 1) {
              trade.active_stop = Number(trade.entry); trade.breakeven_hit = 1;
              await q(`UPDATE telegram_vip_trades SET active_stop=?,
                         breakeven_hit=1, updated_at=? WHERE signal_id=?`,
                      [trade.active_stop, nowFn().toISOString(), trade.signal_id]).catch(()=>{});
            } else if (ev.level === 2) {
              trade.active_stop = Number(trade.tp1); trade.trailing_hit = 1;
              await q(`UPDATE telegram_vip_trades SET active_stop=?,
                         trailing_hit=1, updated_at=? WHERE signal_id=?`,
                      [trade.active_stop, nowFn().toISOString(), trade.signal_id]).catch(()=>{});
            }
            log(`TP${ev.level} validado nas velas: ${trade.asset} ${trade.direction} entry ${trade.entry}.`);
          }
          if (path.terminal) {
            const term = path.terminal;
            if (term.outcome !== 'TP3') {
              await q('UPDATE telegram_vip_trades SET outcome=? WHERE signal_id=?',
                      [term.outcome, trade.signal_id]).catch(()=>{});
              trade.outcome = term.outcome;
              await claimAndSend(trade, 'sl_hit',
                term.outcome === 'SL'
                  ? formatSlAlert(trade, term.observedPrice, info.source)
                  : formatProtectedAlert(trade, term.outcome, term.observedPrice, info.source));
              alerts++;
            }
            alerts += await closeTrade(trade, term.outcome, term.triggerPrice,
              { observedPrice: Math.abs(Number(price)-Number(term.triggerPrice)) >
                    Math.abs(Number(term.observedPrice)-Number(term.triggerPrice))
                    ? price : term.observedPrice,
                gapThroughStop: Boolean(term.gapThroughStop) });
            continue;
          }
          // Preço pontual além do SL original mas velas não confirmam:
          // inconsistência de fonte/escala — não inventar fecho nem TP.
          const spotBeyondOriginal = long ? price <= Number(trade.stop_loss)
                                          : price >= Number(trade.stop_loss);
          if (spotBeyondOriginal && typeof getCandles === 'function') {
            logError(`preço pontual ${price} além do SL original sem toque nas velas (${trade.asset}); aguardo validação, sem creditar TP/BE.`);
            continue;
          }
          await q(`UPDATE telegram_vip_trades SET last_monitor_at=?,
                     last_monitor_price=?, updated_at=? WHERE signal_id=?`,
                  [new Date(path.lastCandleAt || at.getTime()).toISOString(), price,
                   nowFn().toISOString(), trade.signal_id]).catch(()=>{});
        } catch (e) {
          // Um aviso falhado não trava as outras operações nem o servidor;
          // o nível foi libertado e tenta outra vez no próximo ciclo.
          logError(`aviso TP/SL falhou (${trade.asset} ${trade.signal_id}): ${e.message}`);
        }
      }
      return { ok: true, alerts,
               active: trades.filter((t) => t.status === 'ACTIVE').length };
    } catch (e) {
      logError(`monitorização TP/SL falhou (tento outra vez): ${e.message}`);
      return { ok: false, error: sanitize(e.message), retryAfter: e.retryAfter || 0, alerts };
    } finally {
      monitoring = false;
    }
  }

  function start() {
    if (!token) {
      log('desligado: TELEGRAM_BOT_TOKEN não definido. O site funciona normalmente.');
      return api;
    }
    if (!channelId) {
      log('desligado: TELEGRAM_VIP_CHANNEL_ID não definido ou inválido (tem de ' +
          'começar por -100). Cola o ID do canal VIP privado no Render ' +
          '(Environment) para ativar convites e sinais VIP no Telegram.');
      return api;
    }
    if (!enabled) {
      logError('desligado: configuração inválida (base de dados).');
      return api;
    }
    stopped = false;
    log(`BLACK DIAMOND 5.0 ativado: canal VIP privado ${channelId}, convites únicos na aceitação` +
        (publishEnabled ? `, até ${VIP_DAILY_LIMIT} sinais/dia no total, de hora a hora 24h (BTC 24h; ouro 08:00–22:00 dias úteis, ${timeZone})`
                        : ' (publicação automática desligada por TELEGRAM_VIP_PUBLISH=0)') +
        `, avisos TP1/TP2/TP3/SL a cada ${checkSeconds}s` +
        (chartEnabled ? ' e foto do gráfico real na abertura e no fecho.' : '.'));
    const loop = async () => {
      const summary = await publishDue().catch(() => ({}));
      const mon = await monitorTrades().catch(() => ({}));
      if (stopped) return;
      const wait = Math.max(checkSeconds, Number(summary?.retryAfter) || 0,
                            Number(mon?.retryAfter) || 0);
      timer = setTimeout(loop, wait * 1000);
      timer.unref?.();
    };
    timer = setTimeout(loop, options.initialDelayMs ?? 5000);
    timer.unref?.();
    return api;
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  const api = {
    enabled, channelId, publishEnabled,
    createInviteForUser, getInviteForUser, revokeInviteForUser,
    publishDue, monitorTrades, start, stop, getStats, getJournalMarkers,
    executionStatus: () => executionBridge.status(),
    config: { enabled, channelId, publishEnabled, chartEnabled, timeZone },
  };
  return api;
}
