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
// 2) Sinais VIP automáticos: até 15/dia NO TOTAL, de hora a hora 24h
//    (Europe/Lisbon) — BTC decorre 24h (também 23:00–07:00 e fim de
//    semana); ouro só 08:00–22:00 em dias úteis com o mercado aberto
//    (horário do ouro com mercado fechado passa a BTC). Gerados pelo
//    motor do site a partir de dados
//    reais, mas só nos momentos certos (filtro profissional equilibrado,
//    ver assessVipMoment): confiança >= 65 coerente com o score, tendência
//    EMA alinhada, confluência (3 de MACD/estrutura/momentum/localização),
//    RSI sem perseguir extremo (BUY 40–70, SELL 30–60), preço não
//    esticado da EMA21, estrutura não contra, timeframe maior graduado
//    (forte contra trava; fraco contra só com confiança ≥75), vela de
//    confirmação fechada sem impulso gasto. Os fracos óbvios ficam retidos
//    sem reclamar o horário (tenta outra vez dentro da janela de 55 min;
//    se nunca ficar certo, esse horário fica sem sinal). É o meio-termo:
//    nem 15 fracos, nem quase zero como no filtro forte completo. O
//    confidence score real do motor vai na mensagem, nunca alterado.
//    Se a fonte de mercado falhar, não publica nada inventado — tenta outra
//    vez dentro da janela do horário. Deduplicação persistente na mesma BD
//    (Neon/SQLite): cada horário publica uma vez só, mesmo após reinícios.
//    O canal público continua só com FREE (copiador); os VIP nunca vão lá.
// 3) Avisos TP/SL: cada operação VIP publicada fica guardada (entrada, SL,
//    TP1/TP2/TP3, message_id) e o preço real é vigiado (mesmas fontes do
//    site). Ao tocar TP1/TP2/TP3 avisa uma única vez por nível, em reply à
//    operação original; TP3 ou SL fecham com "à espera do próximo momento certo".
//    Estado persistente: reinícios não duplicam avisos. Fim de semana o
//    ouro está fechado (não dispara com preço parado); BTC é 24/7.
// 4) Foto do gráfico real: na abertura e depois do fecho (TP3 ou SL), o bot
//    manda um PNG desenhado no servidor (trade-chart.js, sem dependências)
//    com as velas verdes/vermelhas reais da mesma fonte pública, zona verde
//    Entry→TP3, zona vermelha Entry→SL e linhas Entry/TP1/TP2/TP3/SL com
//    preços — para explicar de onde veio o resultado. A foto do fecho é
//    reclamada na BD antes de enviar (reinícios não duplicam); se a fonte
//    de velas falhar, tenta outra vez no ciclo seguinte, nunca inventa
//    velas. TELEGRAM_VIP_CHART=0 desliga só as fotos.

// Rotação diurna de ativos/timeframes nos 15 horários 08:00–22:00:
// 8 XAU/USD + 7 BTC/USD; só 30m, 1h e 4h (sem 15m): 6× 30m, 5× 1h,
// 4× 4h. À noite (23:00–07:00) só BTC/USD, também só 30m/1h/4h
// (5× 30m, 3× 1h, 1× 4h). Os sinais 4h do mesmo ativo ficam
// espaçados, para não caírem na mesma vela (duplicado). Tirar o 15m
// não muda a quantidade: são os mesmos horários de hora a hora e o
// mesmo limite de 15 publicados/dia, só muda o timeframe.
import { renderTradeChartPng } from './trade-chart.js';

const VIP_SLOT_PATTERN = [
  { asset: 'XAUUSD', timeframe: '30m' }, // 08:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 09:00
  { asset: 'XAUUSD', timeframe: '1h' },  // 10:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 11:00
  { asset: 'XAUUSD', timeframe: '4h' },  // 12:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 13:00
  { asset: 'XAUUSD', timeframe: '30m' }, // 14:00
  { asset: 'BTCUSD', timeframe: '4h' },  // 15:00
  { asset: 'XAUUSD', timeframe: '1h' },  // 16:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 17:00
  { asset: 'XAUUSD', timeframe: '4h' },  // 18:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 19:00
  { asset: 'XAUUSD', timeframe: '30m' }, // 20:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 21:00
  { asset: 'XAUUSD', timeframe: '4h' },  // 22:00
];
// Limite honesto da oferta: até 15 sinais VIP publicados por dia no
// total (dia Europe/Lisbon), mesmo com tentativas de hora a hora 24h.
export const VIP_DAILY_LIMIT = 15;
// Slots de hora a hora 24h (Europe/Lisbon): 08:00–22:00 rotação
// XAU/BTC (índices 0–14, os mesmos de antes p/ a BD não duplicar o dia
// do deploy) + 23:00–07:00 só BTC (índices 15–23). Publicar continua
// limitado a VIP_DAILY_LIMIT/dia e ao filtro "momentos certos".
const VIP_NIGHT_PATTERN = [
  { asset: 'BTCUSD', timeframe: '30m' }, // 23:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 00:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 01:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 02:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 03:00
  { asset: 'BTCUSD', timeframe: '4h' },  // 04:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 05:00
  { asset: 'BTCUSD', timeframe: '1h' },  // 06:00
  { asset: 'BTCUSD', timeframe: '30m' }, // 07:00
];
export const VIP_SLOTS = [
  ...VIP_SLOT_PATTERN.map((slot, i) => ({
    time: `${String(8 + i).padStart(2, '0')}:00`, ...slot,
  })),
  ...VIP_NIGHT_PATTERN.map((slot, i) => ({
    time: `${String((23 + i) % 24).padStart(2, '0')}:00`, ...slot,
  })),
];
// Janela de retry de cada horário: 55 min (< espaçamento de 60 min), para
// nunca sobrepor o horário seguinte nem criar rajadas de sinais atrasados.
export const SLOT_WINDOW_MINUTES = 55;
// Filtro moderado "só nos momentos certos": confiança mínima do motor.
export const VIP_MIN_CONFIDENCE = 65;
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

// Horário VIP "atual": o slot já começado, se ainda estiver dentro da
// janela de 55 min. Fora disso (pausa de 5 min antes do slot seguinte,
// ou slot perdido enquanto o Render dormia) devolve null — não há
// rajadas de sinais atrasados. BTC decorre 24h; ouro só 08:00–22:00 em
// dias úteis com o mercado aberto — horário do ouro com o mercado
// fechado (fim de semana, sexta depois do fecho) passa a BTC, mesmo
// timeframe, em vez de publicar ouro com preço parado.
export function vipSlotFor(date, timeZone = 'Europe/Lisbon') {
  const { day, weekday, minutes } = zonedParts(date, timeZone);
  let found = null;
  VIP_SLOTS.forEach((slot, index) => {
    const [h, m] = slot.time.split(':').map(Number);
    const start = h * 60 + m;
    if (minutes >= start && minutes < start + SLOT_WINDOW_MINUTES) {
      found = { day, index, ...slot };
    }
  });
  if (found && found.asset === 'XAUUSD' &&
      (weekday === 'Sat' || weekday === 'Sun' || !isGoldMarketOpen(date))) {
    found = { ...found, asset: 'BTCUSD', goldClosed: true };
  }
  return found;
}

// Filtro profissional equilibrado "só nos momentos certos, sem abrir
// muitas" (17/12/2026, depois de um BUY com RSI 72.1 ter aberto): nem o
// filtro forte completo que demorava horas, nem perseguir entrada tardia.
// Passa se TODAS estas condições se verificarem:
//   - confiança técnica >= 65, coerente com o score do motor (score na
//     direção, |score| >= 30, confiança ≈ 50+|score|/2 — sem inflacionar);
//   - tendência EMA alinhada (9>21>50 em BUY, 9<21<50 em SELL);
//   - confluência: pelo menos 3 de 4 — MACD a favor, estrutura a favor
//     (HH/HL ou BOS), momentum RSI na zona da direção e preço do lado
//     certo da EMA50;
//   - estrutura explicitamente contra (LH/LL/BOS bearish num BUY, ou o
//     inverso) trava sempre, mesmo com MACD a favor;
//   - RSI sem perseguir extremo: BUY 40–70, SELL 30–60 (BUY com RSI
//     72.1 fica retido à espera de pullback; pode publicar ainda dentro
//     da janela de 55 min se o RSI arrefecer);
//   - preço não esticado: distância à EMA21 <= 2.5× ATR na direção;
//   - vela de confirmação fechada não forte contra nem impulso já gasto
//     (corpo >= 1.8× ATR com RSI já esticado);
//   - timeframe maior graduado (4h p/ 30m/1h, diário p/ 4h), quando há
//     dados reais: contra forte (|score| >= 40) trava sempre; contra
//     fraco só passa com confiança >= 75 (calibração 17/12/2026 — o veto
//     absoluto reteve a manhã toda numa recuperação contra um 4h apenas
//     fracamente bearish); neutro/indisponível não trava, e força
//     desconhecida (sem score) retém por precaução, sem inventar.
// Indicadores numéricos vêm de signal.indicators (indicators.js); se
// faltarem (upload parcial), deduz das razões técnicas do próprio sinal.
// Devolve {ok, reasons[]} — reasons explica cada retenção para o log.
export const VIP_RSI_BUY_MIN = 40, VIP_RSI_BUY_MAX = 70;
export const VIP_RSI_SELL_MIN = 30, VIP_RSI_SELL_MAX = 60;
export const VIP_MAX_EMA21_EXTENSION_ATR = 2.5;
export const VIP_HTF_STRONG_SCORE = 40;
export const VIP_HTF_WEAK_MIN_CONFIDENCE = 75;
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
    } else if (Math.abs(score) < 30) {
      reasons.push(`score ${score} fraco para momento certo`);
    }
    // Confiança honesta: tem de bater com a fórmula do motor.
    const expected = Math.min(95, Math.round(50 + Math.abs(score) / 2));
    if (conf !== null && Math.abs(conf - expected) > 1) {
      reasons.push(`confiança ${conf} incoerente com o score ${score}`);
    }
  }

  const e9 = num(ind.ema9), e21 = num(ind.ema21), e50 = num(ind.ema50);
  let trend;
  if (e9 !== null && e21 !== null && e50 !== null) {
    trend = buy ? (e9 > e21 && e21 > e50) : (e9 < e21 && e21 < e50);
  } else if (e50 !== null && entry !== null) {
    trend = buy ? entry > e50 : entry < e50;
  } else {
    trend = buy ? /EMA 9 > 21 > 50/.test(text) : /EMA 9 < 21 < 50/.test(text);
  }
  if (!trend) reasons.push('tendência EMA não alinhada');

  const hist = num(ind.macdHist);
  const macdVal = num(ind.macd), macdSig = num(ind.macdSignal);
  let macd;
  if (hist !== null) macd = buy ? hist > 0 : hist < 0;
  else if (macdVal !== null && macdSig !== null) macd = buy ? macdVal > macdSig : macdVal < macdSig;
  else macd = buy ? /MACD acima/.test(text) : /MACD abaixo/.test(text);

  // Estrutura só dos campos estruturados do motor (ind.structure/ind.bos).
  // Nunca regex sobre o texto livre das razões: "BOS bullish | Order Block
  // bearish" fazia /BOS.*bearish/ disparar "estrutura contra" num sinal
  // com BOS a favor (bug 17/12/2026, slot das 11:00).
  const structureBullish = ind.structure === 'Bullish HH/HL' || ind.bos === 'bullish';
  const structureBearish = ind.structure === 'Bearish LH/LL' || ind.bos === 'bearish';
  const structure = buy ? structureBullish : structureBearish;
  const structureAgainst = buy ? structureBearish : structureBullish;
  if (structureAgainst) reasons.push('estrutura contra a direção');
  if (!macd && !structure) reasons.push('MACD e estrutura contra/mistos');
  // FVG e order block os dois contra também é contradição a travar.
  const againstWord = buy ? 'bearish' : 'bullish';
  if (ind.fvg === againstWord && ind.orderBlock === againstWord) {
    reasons.push('Fair Value Gap e order block contra a direção');
  }

  let rsi = num(ind.rsi);
  if (rsi === null) {
    const m = text.match(/RSI\s+(\d+(?:\.\d+)?)/);
    if (m) rsi = Number(m[1]);
  }
  if (rsi !== null) {
    if (buy && rsi > VIP_RSI_BUY_MAX) reasons.push(`RSI ${rsi} acima de 70 — entrada tardia, esperar pullback`);
    else if (buy && rsi < VIP_RSI_BUY_MIN) reasons.push(`RSI ${rsi} abaixo de 40 — momentum contra a compra`);
    if (sell && rsi < VIP_RSI_SELL_MIN) reasons.push(`RSI ${rsi} abaixo de 30 — entrada tardia, esperar pullback`);
    else if (sell && rsi > VIP_RSI_SELL_MAX) reasons.push(`RSI ${rsi} acima de 60 — momentum contra a venda`);
  } else if (/RSI .*zona extrema/.test(text)) {
    reasons.push('RSI em zona extrema');
  }

  // Confluência profissional: 3 de 4 confirmações, sem exigir tudo
  // (o filtro forte completo demorava demais e foi rejeitado).
  const momentum = rsi !== null &&
    (buy ? (rsi >= 50 && rsi <= VIP_RSI_BUY_MAX)
         : (rsi >= VIP_RSI_SELL_MIN && rsi <= 50));
  const location = (e50 !== null && entry !== null)
    ? (buy ? entry > e50 : entry < e50)
    : (buy ? /Preço acima da EMA 50/.test(text) : /Preço abaixo da EMA 50/.test(text));
  const confluence = [macd, structure, momentum, location].filter(Boolean).length;
  if (confluence < 3) {
    reasons.push(`confluência fraca (${confluence}/4: MACD/estrutura/momentum/localização)`);
  }

  // Preço esticado da EMA21: entrar no fim do impulso, longe do valor.
  let extension = num(ind.ema21DistanceAtr);
  const atr = num(ind.atr);
  if (extension === null && entry !== null && e21 !== null && atr) {
    extension = (entry - e21) / atr;
  }
  if (extension !== null) {
    const dirExtension = buy ? extension : -extension;
    if (dirExtension > VIP_MAX_EMA21_EXTENSION_ATR) {
      reasons.push(`preço esticado ${dirExtension.toFixed(1)}× ATR da EMA21 — esperar pullback`);
    }
  }

  // Vela de confirmação (fechada): forte contra trava; impulso enorme
  // com RSI já esticado é entrada tardia, não momento certo.
  const body = num(ind.candleBodyAtr);
  if (body !== null) {
    const dirBody = buy ? body : -body;
    if (dirBody <= -0.8) reasons.push('vela de confirmação forte contra a direção');
    else if (dirBody >= 1.8 && rsi !== null &&
             ((buy && rsi >= 65) || (sell && rsi <= 35))) {
      reasons.push('impulso já gasto na vela de confirmação — entrada tardia');
    }
  }

  // Timeframe maior graduado: contra forte (|score| >= 40) trava sempre;
  // contra fraco só passa com confiança >= 75. Neutro ou indisponível não
  // trava (nunca inventar tendência maior sem dados reais); sem score a
  // força é desconhecida e retém por precaução.
  const htf = signal.higherTimeframe;
  if (htf && !htf.unavailable && htf.trend) {
    if ((buy && htf.trend === 'bearish') || (sell && htf.trend === 'bullish')) {
      const htfScore = num(htf.score);
      const htfName = htf.timeframe || 'superior';
      if (htfScore === null) {
        reasons.push(`timeframe maior (${htfName}) contra a direção (força desconhecida — retido por precaução)`);
      } else if (Math.abs(htfScore) >= VIP_HTF_STRONG_SCORE) {
        reasons.push(`timeframe maior (${htfName}) contra forte (score ${htfScore}) — retido`);
      } else if (conf === null || conf < VIP_HTF_WEAK_MIN_CONFIDENCE) {
        reasons.push(`timeframe maior (${htfName}) contra fraco (score ${htfScore}) exige confiança ≥${VIP_HTF_WEAK_MIN_CONFIDENCE} (atual ${conf ?? '—'})`);
      }
      // Contra fraco com confiança forte passa nesta trava; a mensagem
      // VIP mostra o timeframe maior contra fraco honestamente.
    }
  }

  // ---- Travas 5.0 (só quando o motor novo fornece os campos; sinais
  // antigos/sem campos não são bloqueados por ausência de dados) ----
  if (signal.dataQuality && signal.dataQuality.ok === false) {
    reasons.push(`dados de mercado inválidos/desatualizados: ${(signal.dataQuality.issues || []).join('; ')}`);
  }
  const adxVal = num(ind.adx);
  const breakout = ind.donchianBreakout === (buy ? 'bullish' : 'bearish') ||
                   ind.bos === (buy ? 'bullish' : 'bearish');
  if (ind.regime === 'lateral' && adxVal !== null && adxVal < 15 && !breakout) {
    reasons.push(`regime lateral (ADX ${adxVal}) sem rompimento — não forçar tendência`);
  }
  const room = buy ? num(ind.roomToResistanceAtr) : num(ind.roomToSupportAtr);
  if (room !== null && room < 0.35) {
    reasons.push(buy
      ? `resistência colada (${room}× ATR) — pouco espaço para TP1`
      : `suporte colado (${room}× ATR) — pouco espaço para TP1`);
  }
  // Volume do ouro é proxy PAXG fino na Kraken (ruído: ratio 0.03× travou
  // um BUY conf. 88 às 08:00 de 17/12/2026) — não veta; fica só como
  // bónus/malus no score/checklist do motor. O mesmo para o MFI do ouro,
  // que deriva desse volume. BTC com volume fiável mantém as travas.
  const goldVolumeProxy = signal.asset === 'XAUUSD';
  if (!goldVolumeProxy && ind.volumeReliable &&
      num(ind.volumeRatio) !== null && num(ind.volumeRatio) < 0.3) {
    reasons.push(`volume demasiado baixo (${ind.volumeRatio}× a mediana)`);
  }
  const mfiVal = num(ind.mfi);
  if (!goldVolumeProxy && mfiVal !== null &&
      ((buy && mfiVal > 85) || (sell && mfiVal < 15))) {
    reasons.push(`MFI ${mfiVal} em extremo — entrada tardia`);
  }
  const stochK = num(ind.stochasticK);
  if (stochK !== null && ((buy && stochK > 90) || (sell && stochK < 10))) {
    reasons.push(`Stochastic ${stochK} em extremo — entrada tardia`);
  }
  const percentB = num(ind.bollingerPercentB);
  if (percentB !== null && ((buy && percentB > 1.15) || (sell && percentB < -0.15))) {
    reasons.push('preço muito fora das Bollinger — esticado');
  }
  if (ind.supertrend && adxVal !== null && adxVal >= 20 &&
      ((buy && ind.supertrend === 'bearish') || (sell && ind.supertrend === 'bullish'))) {
    reasons.push('Supertrend contra com ADX forte');
  }
  if (ind.choch && ((buy && ind.choch === 'bearish') || (sell && ind.choch === 'bullish'))) {
    reasons.push('CHoCH contra a direção');
  }
  if (ind.divergence && ((buy && ind.divergence === 'bearish') ||
      (sell && ind.divergence === 'bullish')) && (conf === null || conf < 75)) {
    reasons.push('divergência RSI contra sem confiança forte');
  }
  if (num(ind.volatilityPercentile) !== null && num(ind.volatilityPercentile) >= 97 &&
      num(ind.atrPct) !== null && num(ind.atrPct) > 1.5) {
    reasons.push('volatilidade extrema — esperar normalizar');
  }
  const summary = signal.checklistSummary;
  if (summary && Number.isFinite(Number(summary.favorable))) {
    if (Number(summary.against) >= 3) {
      reasons.push(`checklist 5.0 com ${summary.against} categorias contra`);
    } else if (Number(summary.favorable) < 3) {
      reasons.push(`checklist 5.0 fraco (${summary.favorable}/6 categorias a favor)`);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

// Exposição ativa: não abrir operação oposta no mesmo ativo nas 4h
// seguintes a uma ainda aberta (mensagens contraditórias no canal), nem
// duplicar a mesma direção em <2h com entrada a <=1× distância do SL
// (empilhar risco no mesmo sítio). Fora dessas janelas, ou com entrada
// já afastada >1R, é um setup novo e pode sair.
export function assessActiveExposure(signal, activeTrades = [], at = new Date()) {
  const reasons = [];
  const now = at instanceof Date ? at.getTime() : Number(at);
  const entry = Number(signal?.entry);
  const slDist = Math.abs(entry - Number(signal?.stopLoss));
  for (const trade of activeTrades || []) {
    if (!trade || trade.asset !== signal?.asset) continue;
    const opened = Date.parse(trade.created_at || '');
    if (!Number.isFinite(opened) || !Number.isFinite(now)) continue;
    const ageH = Math.max(0, now - opened) / 3600e3;
    if (trade.direction && trade.direction !== signal.direction && ageH < 4) {
      reasons.push(`operação ${trade.direction} ${trade.asset} ainda aberta há ${ageH.toFixed(1)}h — não abrir oposta já`);
    } else if (trade.direction === signal.direction && ageH < 2 &&
               Number.isFinite(entry) && slDist > 0 &&
               Math.abs(entry - Number(trade.entry)) <= slDist) {
      reasons.push(`operação ${trade.direction} ${trade.asset} aberta há ${ageH.toFixed(1)}h no mesmo sítio — não duplicar risco`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export const VIP_MAX_ACTIVE_TRADES = 6;
export const VIP_MAX_ACTIVE_PER_ASSET = 2;
export const VIP_MAX_ACTIVE_SAME_DIRECTION = 3;
// Risco global 5.0: teto de operações abertas (total/ativo/direção),
// para não empilhar exposição correlacionada. Junta-se às regras por
// ativo de assessActiveExposure (oposta <4h, duplicada <2h).
export function assessGlobalExposure(signal, activeTrades = []) {
  const reasons = [];
  const active = (activeTrades || []).filter(Boolean);
  if (active.length >= VIP_MAX_ACTIVE_TRADES) {
    reasons.push(`já há ${active.length} operações abertas (máximo ${VIP_MAX_ACTIVE_TRADES})`);
  }
  const sameAsset = active.filter((t) => t.asset === signal?.asset).length;
  if (sameAsset >= VIP_MAX_ACTIVE_PER_ASSET) {
    reasons.push(`já há ${sameAsset} operações abertas em ${signal?.asset}`);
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

// Journal honesto a partir das operações fechadas guardadas. result_r é
// ponderado por parciais em terços (TP1/TP2/TP3); sem amostra, sem números.
export function tradeStats(trades = []) {
  const closed = (trades || []).filter((t) => t &&
    (t.status === 'CLOSED' || t.outcome || Number(t.tp3_hit) || Number(t.sl_hit)));
  const outcomeOf = (t) => t.outcome || (Number(t.tp3_hit) ? 'TP3' : 'SL');
  const counts = { TP3: 0, SL: 0, BE: 0, TRAIL: 0 };
  let resultSum = 0, resultN = 0;
  for (const t of closed) {
    const o = outcomeOf(t);
    if (counts[o] !== undefined) counts[o]++;
    if (Number.isFinite(Number(t.result_r)) && t.result_r !== null) {
      resultSum += Number(t.result_r); resultN++;
    }
  }
  return {
    closed: closed.length, ...counts,
    avgResultR: resultN ? +(resultSum / resultN).toFixed(2) : null,
    totalResultR: resultN ? +resultSum.toFixed(2) : null,
  };
}

export function formatVipSignal(signal, slot) {
  const pair = signal.asset === 'XAUUSD' ? '🥇 XAU/USD — GOLD' : '₿ BTC/USD — BITCOIN';
  const dir = signal.direction === 'BUY' ? '🟢 BUY' : '🔴 SELL';
  const reasons = (signal.reasons || []).slice(0, 7).map((r) => `• ${esc(r)}`).join('\n');
  const ind = signal.indicators || {};
  const levelsLine = (ind.nearestResistance || ind.nearestSupport)
    ? `🧱 Resistência: <b>${esc(ind.nearestResistance ?? '—')}</b> · Suporte: <b>${esc(ind.nearestSupport ?? '—')}</b>` +
      (ind.regime ? ` · Regime: ${esc(ind.regime)}` : '')
    : '';
  const stats = slot?.stats;
  const statsLine = stats && stats.closed >= 10
    ? `📓 Journal: ${stats.closed} fechadas · TP3 ${stats.TP3} · SL ${stats.SL}` +
      (stats.avgResultR !== null ? ` · média ${stats.avgResultR}R` : '') +
      ' (passado não garante futuro)'
    : '';
  const htf = signal.higherTimeframe;
  const htfScore = Number.isFinite(Number(htf?.score)) && htf?.score !== null &&
    htf?.score !== undefined && htf?.score !== '' ? Number(htf.score) : null;
  const htfWeakAgainst = htf && !htf.unavailable && htfScore !== null &&
    Math.abs(htfScore) < VIP_HTF_STRONG_SCORE &&
    ((signal.direction === 'BUY' && htf.trend === 'bearish') ||
     (signal.direction === 'SELL' && htf.trend === 'bullish'));
  const htfLine = htf && !htf.unavailable && htf.trend
    ? `🧭 Timeframe maior (${esc(htf.timeframe)}): tendência ` +
      `${htf.trend === 'bullish' ? 'de alta' : htf.trend === 'bearish' ? 'de baixa' : 'neutra (não contra)'}` +
      (htfScore !== null ? ` (score ${htfScore})` : '') +
      (htfWeakAgainst
        ? ` — contra fraco; só passou com confiança ≥${VIP_HTF_WEAK_MIN_CONFIDENCE}`
        : '')
    : '';
  return [
    `💎 <b>BLACK DIAMOND 5.0 VIP</b> · ${esc(slot?.time || '')} · sinal ${slot?.signalNumber ?? Math.min((slot?.index ?? 0) + 1, VIP_DAILY_LIMIT)}/${VIP_DAILY_LIMIT}`,
    `<b>${pair} · ${esc(signal.timeframe)}</b>`,
    `${dir} · Confidence score técnico: <b>${esc(signal.confidenceScore)}/100</b>`,
    '💎 Momento certo: checklist profissional alinhado — sem abrir muitas.',
    htfLine,
    levelsLine,
    '',
    `🎯 Entry: <b>${esc(signal.entry)}</b>`,
    `🛑 Stop Loss: <b>${esc(signal.stopLoss)}</b>`,
    `✅ TP1: <b>${esc(signal.takeProfit1)}</b> · TP2: <b>${esc(signal.takeProfit2)}</b> · TP3: <b>${esc(signal.takeProfit3)}</b>`,
    `⚖️ Risco/Recompensa: ${esc(signal.riskReward)}`,
    '🛡️ Gestão 5.0 sugerida: parcial no TP1 + stop no breakeven; parcial no TP2 + stop protegido no TP1; resto até TP3.',
    statsLine,
    reasons ? `\n<b>Razões técnicas</b>\n${reasons}` : '',
    signal.source ? `\nFonte: ${esc(signal.source)}` : '',
    '',
    '⚠️ Análise técnica e informação educacional. Operar envolve risco e pode ' +
    'resultar em perda de capital. Não é garantia de lucro nem consultoria ' +
    'financeira personalizada. Decide sempre por tua conta e risco.',
    'BLACK DIAMOND · NOT EVERYONE GETS ACCESS',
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

export function formatTpAlert(trade, level, price) {
  const target = trade[`tp${level}`];
  return [
    `✅ <b>TP${level} atingido</b> — ${tradeRef(trade)}`,
    `🎯 TP${level}: <b>${fmtPrice(trade.asset, target)}</b>` +
      (Number.isFinite(Number(price)) ? ` · Preço atual: <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    level === 1
      ? `Gestão 5.0: parcial de 1/3 sugerida e stop movido para breakeven (${fmtPrice(trade.asset, trade.entry)}). Continua para o TP2.`
      : level === 2
        ? `Gestão 5.0: parcial de 1/3 sugerida e stop protegido no TP1 (${fmtPrice(trade.asset, trade.tp1)}). Continua para o TP3.`
        : 'Último alvo atingido. Gestão 5.0: fechar o resto.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
}

export function formatSlAlert(trade, price) {
  return [
    `🛑 <b>SL atingido</b> — ${tradeRef(trade)}`,
    `🛑 Stop Loss: <b>${fmtPrice(trade.asset, trade.stop_loss)}</b>` +
      (Number.isFinite(Number(price)) ? ` · Preço atual: <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    'Operação fechada no stop loss. Gestão de risco sempre — operar envolve risco.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
}

export function formatProtectedAlert(trade, outcome, price) {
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
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
}

const outcomeLabel = (outcome) => outcome === 'TP3' ? '✅ TP3'
  : outcome === 'BE' ? '🛡️ Breakeven'
  : outcome === 'TRAIL' ? '🛡️ Stop protegido' : '🛑 SL';
export function formatWaitingAlert(trade, outcome) {
  return [
    `🏁 <b>Operação fechada</b> (${outcomeLabel(outcome)}) — ${tradeRef(trade)}`,
    '⏳ À espera do próximo momento certo. O próximo sinal VIP sai quando estiver certo.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
}

// Legenda da foto do gráfico real (abertura e fecho). Curta, com os níveis
// reais da operação e aviso de risco — nunca promessa de lucro.
export function formatChartCaption(trade, outcome = 'OPEN', price = null, source = null) {
  const entry = trade.entry;
  const sl = trade.stop_loss ?? trade.stopLoss;
  const tp1 = trade.tp1 ?? trade.takeProfit1;
  const tp2 = trade.tp2 ?? trade.takeProfit2;
  const tp3 = trade.tp3 ?? trade.takeProfit3;
  const head = outcome === 'OPEN'
    ? `📊 <b>Gráfico real da operação</b> — ${tradeRef(trade)}`
    : `📊 <b>Gráfico real do fecho (${outcomeLabel(outcome)})</b> — ${tradeRef(trade)}`;
  const result = outcome === 'OPEN'
    ? 'É deste gráfico que saem os níveis: zona verde Entry→TP3, zona vermelha Entry→SL.'
    : outcome === 'TP3'
      ? 'Resultado: o preço atravessou a zona verde até ao TP3. É daqui que vem o resultado.'
      : outcome === 'BE'
        ? 'Resultado: TP1 atingido, stop no breakeven e o preço voltou à entrada. Capital protegido.'
        : outcome === 'TRAIL'
          ? 'Resultado: TP2 atingido, stop protegido no TP1 e o preço voltou aí. Lucro parcial protegido.'
          : 'Resultado: o preço voltou à zona vermelha e bateu no SL. Gestão de risco sempre.';
  return [
    head,
    result,
    `🎯 Entry <b>${fmtPrice(trade.asset, entry)}</b> · TP1 <b>${fmtPrice(trade.asset, tp1)}</b> · ` +
    `TP2 <b>${fmtPrice(trade.asset, tp2)}</b> · TP3 <b>${fmtPrice(trade.asset, tp3)}</b> · ` +
    `🛑 SL <b>${fmtPrice(trade.asset, sl)}</b>` +
    (Number.isFinite(Number(price)) && price !== null
      ? ` · Atual <b>${fmtPrice(trade.asset, price)}</b>` : ''),
    source ? `Velas reais: ${esc(source)}` : '',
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
        // Colunas 5.0 (gestão/journal): adicionadas sem apagar histórico.
        for (const col of [
          'active_stop REAL', 'breakeven_hit INTEGER DEFAULT 0',
          'trailing_hit INTEGER DEFAULT 0', 'outcome TEXT',
          'result_r REAL', 'closed_price REAL',
          'max_favorable_r REAL DEFAULT 0', 'max_adverse_r REAL DEFAULT 0',
        ]) {
          await q(`ALTER TABLE telegram_vip_trades ADD COLUMN ${col}`).catch(() => {});
        }
        await q(`UPDATE telegram_vip_trades SET active_stop=stop_loss
                  WHERE status='ACTIVE' AND active_stop IS NULL`).catch(() => {});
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
  async function sendChartPhoto(trade, outcome, price = null, preset = null) {
    if (!chartEnabled) return false;
    let candles = preset?.candles || null;
    let source = preset?.source || trade.source || null;
    if (!candles) {
      if (typeof getCandles !== 'function') return false;
      const r = await getCandles(trade.asset, trade.timeframe);
      candles = r?.candles || r;
      source = r?.source || source;
    }
    const png = renderTradeChartPng({ trade, candles, outcome,
                                      currentPrice: price, source });
    const fields = {
      chat_id: Number(channelId),
      caption: formatChartCaption(trade, outcome, price, source),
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

  async function getStats() {
    try {
      await ensureTables();
      const rows = await q(
        "SELECT * FROM telegram_vip_trades WHERE status='CLOSED' ORDER BY closed_at");
      return tradeStats(rows);
    } catch { return tradeStats([]); }
  }

  // Publica o sinal do horário atual, se houver e ainda não tiver sido
  // publicado. Devolve um resumo; erros nunca derrubam o site.
  async function publishDue(at = nowFn()) {
    if (!enabled) return { ok: false, skipped: 'disabled' };
    if (!publishEnabled) return { ok: false, skipped: 'publish-off' };
    if (typeof getSignal !== 'function') return { ok: false, skipped: 'no-signal-source' };
    if (publishing) return { ok: false, skipped: 'busy' };
    const slot = vipSlotFor(at, timeZone);
    if (!slot) return { ok: true, skipped: 'no-slot' };
    publishing = true;
    try {
      await ensureTables();
      const existing = await q(
        'SELECT signal_id,status FROM telegram_vip_posts WHERE day=? AND slot=?',
        [slot.day, slot.index]);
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
            log(`sinal VIP ${slot.time} retido (${blackout.reason}).`);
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
        logError(`sinal VIP ${slot.time} adiado (fonte indisponível): ${e.message}`);
        return { ok: false, skipped: 'unavailable', slot, error: sanitize(e.message) };
      }
      if (!signal || signal.unavailable || !signal.id) {
        logError(`sinal VIP ${slot.time} adiado: dados de mercado indisponíveis.`);
        return { ok: false, skipped: 'unavailable', slot };
      }

      // Só nos momentos certos: fraco óbvio fica retido SEM reclamar o
      // horário — tenta outra vez dentro da janela de 55 min e, se nunca
      // ficar certo, esse horário fica sem sinal (sem abrir muitas).
      const moment = assessVipMoment(signal);
      if (!moment.ok) {
        log(`sinal VIP ${slot.time} retido (não é o momento certo): ${moment.reasons.join('; ')}.`);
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
                [slot.day, slot.index, signal.id, 'SKIPPED-DUP', nowFn().toISOString()]);
        return { ok: true, skipped: 'duplicate-signal', slot };
      }

      // Exposição ativa: não abrir oposta no mesmo ativo nas 4h
      // seguintes, nem duplicar a mesma direção em <2h no mesmo sítio.
      // Fica retido sem reclamar o horário (pode sair mais tarde na
      // janela se a operação anterior fechar entretanto).
      const activeTrades = await q(
        "SELECT asset,direction,entry,created_at FROM telegram_vip_trades WHERE status='ACTIVE'");
      const exposureLocal = assessActiveExposure(signal, activeTrades, at);
      const exposureGlobal = assessGlobalExposure(signal, activeTrades);
      const exposure = { ok: exposureLocal.ok && exposureGlobal.ok,
                         reasons: [...exposureLocal.reasons, ...exposureGlobal.reasons] };
      if (!exposure.ok) {
        log(`sinal VIP ${slot.time} retido (exposição ativa): ${exposure.reasons.join('; ')}.`);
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
        log(`sinal VIP ${slot.time} retido (risco): ${cooldown.reasons.join('; ')}.`);
        return { ok: true, skipped: 'risk-cooldown', slot, reasons: cooldown.reasons };
      }
      slot.stats = await getStats();

      // Reclama o horário ANTES de enviar: se o Render reiniciar a meio,
      // não duplica (no pior caso perde-se um sinal, nunca repete).
      await q('INSERT INTO telegram_vip_posts(day,slot,signal_id,status,posted_at) VALUES(?,?,?,?,?)',
              [slot.day, slot.index, signal.id, 'SENDING', nowFn().toISOString()]);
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
                [slot.day, slot.index, 'SENDING']).catch(() => {});
        throw e;
      }
      await q('UPDATE telegram_vip_posts SET status=?, posted_at=? WHERE day=? AND slot=?',
              ['POSTED', nowFn().toISOString(), slot.day, slot.index]);
      // Guarda a operação ativa para os avisos TP1/TP2/TP3/SL. Se isto
      // falhar, o sinal já está publicado — regista e segue (sem duplicar).
      const levels = [signal.entry, signal.stopLoss, signal.takeProfit1,
                      signal.takeProfit2, signal.takeProfit3].map(Number);
      let chartPosted = false;
      if (levels.every(Number.isFinite) && ['BUY', 'SELL'].includes(signal.direction)) {
        const nowIso = nowFn().toISOString();
        const createdAt = signal.createdAt && Number.isFinite(Date.parse(signal.createdAt))
          ? signal.createdAt : nowIso;
        const trade = {
          signal_id: signal.id, asset: signal.asset, timeframe: signal.timeframe,
          direction: signal.direction, entry: levels[0], stop_loss: levels[1],
          tp1: levels[2], tp2: levels[3], tp3: levels[4],
          message_id: Number(sent?.message_id) || null,
          created_at: createdAt, source: signal.source || null, chart_sent: 0,
        };
        let stored = true;
        await q(`INSERT INTO telegram_vip_trades(signal_id,day,slot,asset,timeframe,
                   direction,entry,stop_loss,active_stop,tp1,tp2,tp3,message_id,status,chart_sent,created_at,updated_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(signal_id) DO NOTHING`,
                [signal.id, slot.day, slot.index, signal.asset, signal.timeframe,
                 signal.direction, levels[0], levels[1], levels[1], levels[2], levels[3], levels[4],
                 trade.message_id, 'ACTIVE', 0, createdAt, nowIso])
          .catch((e) => { stored = false;
            logError(`sinal publicado mas não guardei a operação p/ TP/SL: ${e.message}`); });
        // Foto do gráfico real logo na abertura (best effort: se falhar, o
        // sinal já está publicado e a foto do fecho continua a sair).
        if (stored) {
          try {
            chartPosted = await sendChartPhoto(trade, 'OPEN', signal.entry,
              { candles: signal.candles || null, source: signal.source || null });
          } catch (e) {
            logError(`foto do gráfico de abertura falhou (sinal publicado na mesma): ${e.message}`);
          }
        }
      }
      log(`sinal VIP ${slot.signalNumber}/${VIP_DAILY_LIMIT} publicado no momento certo (${slot.asset} ${slot.timeframe}, ${slot.time}, confiança ${signal.confidenceScore}).`);
      return { ok: true, posted: true, chartPosted, slot, signalId: signal.id };
    } catch (e) {
      logError(`publicação VIP falhou (tento outra vez): ${e.message}`);
      return { ok: false, error: sanitize(e.message), retryAfter: e.retryAfter || 0, slot };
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

  // Fecha a operação: mensagem "à espera do próximo momento certo" + foto do
  // gráfico real do fecho, cada uma uma única vez (reclamadas na BD antes
  // de enviar). Se a foto falhar (fonte de velas em baixo), a reclamação é
  // libertada e o monitor tenta outra vez no ciclo seguinte — a operação
  // já fechada com chart_sent=0 volta a ser apanhada. Devolve quantas
  // mensagens saíram nesta chamada.
  async function closeTrade(trade, outcome, price = null) {
    let sent = 0;
    if (!Number(trade.close_notified)) {
      await claimAndSend(trade, 'close_notified', formatWaitingAlert(trade, outcome));
      sent++;
    }
    const nowIso = nowFn().toISOString();
    // Resultado em R ponderado por parciais em terços: TP1=1R, TP2=2R,
    // TP3=3R; BE fecha o resto a 0R, TRAIL a 1R, SL a -1R.
    const finalR = outcome === 'TP3' ? 3 : outcome === 'TRAIL' ? 1
      : outcome === 'BE' ? 0 : -1;
    let resultR = 0, remaining = 1;
    if (Number(trade.tp1_hit)) { resultR += 1 / 3; remaining -= 1 / 3; }
    if (Number(trade.tp2_hit)) { resultR += 2 / 3; remaining -= 1 / 3; }
    if (outcome === 'TP3' && Number(trade.tp3_hit)) {
      resultR += 3 / 3; remaining = 0;
    }
    resultR = +(resultR + remaining * finalR).toFixed(2);
    await q(`UPDATE telegram_vip_trades SET status='CLOSED', outcome=?,
               result_r=?, closed_price=COALESCE(?, closed_price),
               closed_at=COALESCE(closed_at, ?), updated_at=?
              WHERE signal_id=?`,
            [outcome, resultR,
             Number.isFinite(Number(price)) && price !== null ? Number(price) : null,
             nowIso, nowIso, trade.signal_id])
      .catch(async () => {
        await q("UPDATE telegram_vip_trades SET status='CLOSED', closed_at=?, updated_at=? WHERE signal_id=?",
                [nowIso, nowIso, trade.signal_id]);
      });
    trade.status = 'CLOSED';
    trade.outcome = outcome;
    trade.result_r = resultR;
    if (!Number(trade.chart_sent)) {
      if (!chartEnabled || typeof getCandles !== 'function') {
        await q('UPDATE telegram_vip_trades SET chart_sent=1, updated_at=? WHERE signal_id=?',
                [nowIso, trade.signal_id]).catch(() => {});
        trade.chart_sent = 1;
      } else {
        await q('UPDATE telegram_vip_trades SET chart_sent=1, updated_at=? WHERE signal_id=?',
                [nowFn().toISOString(), trade.signal_id]);
        try {
          if (await sendChartPhoto(trade, outcome, price)) {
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
      // Ativas + fechadas com a foto do gráfico ainda por enviar (retry).
      const trades = await q(
        `SELECT * FROM telegram_vip_trades
          WHERE status='ACTIVE'
             OR (status='CLOSED' AND COALESCE(chart_sent,0)=0
                 AND (tp3_hit=1 OR sl_hit=1 OR outcome IS NOT NULL))
          ORDER BY created_at`);
      if (!trades.length) return { ok: true, alerts: 0, active: 0 };

      // Preço uma vez por ativo (mesmas fontes reais do site), só p/ ativas.
      const prices = {};
      for (const asset of [...new Set(trades.filter((t) => t.status === 'ACTIVE')
                                            .map((t) => t.asset))]) {
        if (asset === 'XAUUSD' && !isGoldMarketOpen(at)) {
          prices[asset] = { closed: true };
          continue;
        }
        try {
          const r = await getPrice(asset);
          const price = Number(r?.price ?? r);
          if (!Number.isFinite(price) || price <= 0) throw new Error('preço inválido da fonte');
          prices[asset] = { price, source: r?.source || null };
        } catch (e) {
          prices[asset] = { error: sanitize(e.message) };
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
          // meio): envia o "à espera do próximo momento certo" sem precisar de preço.
          if (Number(trade.tp3_hit) || Number(trade.sl_hit)) {
            alerts += await closeTrade(trade,
              trade.outcome || (Number(trade.tp3_hit) ? 'TP3' : 'SL'),
              trade.closed_price ?? null);
            continue;
          }
          const info = prices[trade.asset];
          if (!info || info.closed || info.error) continue; // mercado fechado/fonte falhou
          const price = info.price;
          const long = trade.direction === 'BUY';
          // Journal: excursão favorável/adversa em R (só registo).
          const riskDist = Math.abs(Number(trade.entry) - Number(trade.stop_loss));
          if (riskDist > 0) {
            const moveR = (long ? price - Number(trade.entry)
                                : Number(trade.entry) - price) / riskDist;
            const mfe = Math.max(Number(trade.max_favorable_r) || 0, moveR);
            const mae = Math.min(Number(trade.max_adverse_r) || 0, moveR);
            if (mfe !== Number(trade.max_favorable_r) || mae !== Number(trade.max_adverse_r)) {
              trade.max_favorable_r = +mfe.toFixed(2);
              trade.max_adverse_r = +mae.toFixed(2);
              await q(`UPDATE telegram_vip_trades SET max_favorable_r=?,
                         max_adverse_r=?, updated_at=? WHERE signal_id=?`,
                      [trade.max_favorable_r, trade.max_adverse_r,
                       nowFn().toISOString(), trade.signal_id]).catch(() => {});
            }
          }
          const activeStop = Number.isFinite(Number(trade.active_stop)) &&
            trade.active_stop !== null ? Number(trade.active_stop)
            : Number(trade.stop_loss);
          const hitSl = long ? price <= activeStop : price >= activeStop;
          if (hitSl) {
            // Só é BE/TRAIL se a gestão 5.0 moveu mesmo o stop
            // (breakeven_hit/trailing_hit); operação antiga com TP1 mas
            // stop original continua a fechar como SL.
            const outcome = Number(trade.trailing_hit) ? 'TRAIL'
              : Number(trade.breakeven_hit) ? 'BE' : 'SL';
            await q('UPDATE telegram_vip_trades SET outcome=? WHERE signal_id=?',
                    [outcome, trade.signal_id]).catch(() => {});
            trade.outcome = outcome;
            await claimAndSend(trade, 'sl_hit',
              outcome === 'SL' ? formatSlAlert(trade, price)
                               : formatProtectedAlert(trade, outcome, price));
            alerts++;
            alerts += await closeTrade(trade, outcome, price);
            continue;
          }
          for (const level of [1, 2, 3]) {
            if (Number(trade[`tp${level}_hit`])) continue;
            const target = Number(trade[`tp${level}`]);
            const hit = long ? price >= target : price <= target;
            if (!hit) break; // níveis são sequenciais
            await claimAndSend(trade, `tp${level}_hit`, formatTpAlert(trade, level, price));
            alerts++;
            if (level === 1) {
              trade.active_stop = Number(trade.entry);
              await q(`UPDATE telegram_vip_trades SET active_stop=?,
                         breakeven_hit=1, updated_at=? WHERE signal_id=?`,
                      [trade.active_stop, nowFn().toISOString(), trade.signal_id])
                .catch(() => {});
            } else if (level === 2) {
              trade.active_stop = Number(trade.tp1);
              await q(`UPDATE telegram_vip_trades SET active_stop=?,
                         trailing_hit=1, updated_at=? WHERE signal_id=?`,
                      [trade.active_stop, nowFn().toISOString(), trade.signal_id])
                .catch(() => {});
            }
            log(`TP${level} atingido: ${trade.asset} ${trade.direction} entry ${trade.entry} (preço ${price}).`);
            if (level === 3) {
              alerts += await closeTrade(trade, 'TP3', price);
            }
          }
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
        (publishEnabled ? `, até ${VIP_DAILY_LIMIT} sinais/dia no total só nos momentos certos, de hora a hora 24h (BTC 24h; ouro 08:00–22:00 dias úteis, ${timeZone})`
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
    publishDue, monitorTrades, start, stop, getStats,
    config: { enabled, channelId, publishEnabled, chartEnabled, timeZone },
  };
  return api;
}
