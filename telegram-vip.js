// BLACK DIAMOND — canal VIP privado no Telegram.
//
// Duas funções, ambas só com TELEGRAM_BOT_TOKEN + TELEGRAM_VIP_CHANNEL_ID
// definidos no Render (Environment). Sem qualquer um deles, fica desligado
// e o site funciona exatamente igual. O token nunca vai no código/GitHub/chat.
//
// 1) Convite único: quando o admin aceita um pedido VIP, gera um link de
//    convite de uso único (createChatInviteLink, member_limit=1) para o
//    canal privado e guarda-o associado ao utilizador (dashboard + admin).
//    Sem aceitação/pagamento confirmado, nenhum link é gerado.
// 2) Sinais VIP automáticos: até 15/dia, de hora a hora das 08:00 às
//    22:00 (Europe/Lisbon), gerados pelo motor do site a partir de dados reais.
//    Só publica sinais FORTES (assessVipStrength): confiança >= 75 E
//    confluência completa — EMA 9/21/50 alinhadas com preço do lado certo
//    da EMA 50, MACD a favor, RSI em zona de força sem extremo e estrutura
//    (HH/HL ou LH/LL) a favor. Um sinal que falhe qualquer critério fica
//    retido sem reclamar o horário e volta a tentar dentro da janela do
//    slot; se nunca ficar forte, esse horário fica sem sinal (pode sair
//    menos de 15/dia — qualidade acima de quantidade). O score nunca é
//    alterado nem inventado.
//    Se a fonte de mercado falhar, não publica nada inventado — tenta outra
//    vez dentro da janela do horário. Deduplicação persistente na mesma BD
//    (Neon/SQLite): cada horário publica uma vez só, mesmo após reinícios.
//    O canal público continua só com FREE (copiador); os VIP nunca vão lá.
// 3) Avisos TP/SL: cada operação VIP publicada fica guardada (entrada, SL,
//    TP1/TP2/TP3, message_id) e o preço real é vigiado (mesmas fontes do
//    site). Ao tocar TP1/TP2/TP3 avisa uma única vez por nível, em reply à
//    operação original; TP3 ou SL fecham com "à espera de novo sinal".
//    Estado persistente: reinícios não duplicam avisos. Fim de semana o
//    ouro está fechado (não dispara com preço parado); BTC é 24/7.

// Rotação de ativos/timeframes (a mesma ordem de antes), repetida nos 15
// horários do dia: 8 XAU/USD + 7 BTC/USD; 6× 15m, 6× 1h, 3× 4h. Os sinais
// 4h do mesmo ativo ficam espaçados por 10 horas (XAU) ou são únicos (BTC),
// para não caírem na mesma vela (sinal duplicado).
const VIP_SLOT_PATTERN = [
  { asset: 'XAUUSD', timeframe: '15m' },
  { asset: 'BTCUSD', timeframe: '15m' },
  { asset: 'XAUUSD', timeframe: '1h' },
  { asset: 'BTCUSD', timeframe: '1h' },
  { asset: 'XAUUSD', timeframe: '4h' },
  { asset: 'BTCUSD', timeframe: '15m' },
  { asset: 'XAUUSD', timeframe: '15m' },
  { asset: 'BTCUSD', timeframe: '4h' },
  { asset: 'XAUUSD', timeframe: '1h' },
  { asset: 'BTCUSD', timeframe: '1h' },
];
// 15 slots/dia: 08:00, 09:00, ..., 22:00 (Europe/Lisbon).
export const VIP_SLOTS = Array.from({ length: 15 }, (_, i) => {
  const minutes = 8 * 60 + i * 60;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:` +
    `${String(minutes % 60).padStart(2, '0')}`;
  return { time, ...VIP_SLOT_PATTERN[i % VIP_SLOT_PATTERN.length] };
});
// Janela de retry de cada horário: 55 min (< espaçamento de 60 min), para
// nunca sobrepor o horário seguinte nem criar rajadas de sinais atrasados.
export const SLOT_WINDOW_MINUTES = 55;
// Confiança mínima para um sinal sair no canal VIP do Telegram (só aqui:
// o site/FREE e o copiador não são afetados). Abaixo disto, o sinal fica
// retido e o horário pode ficar sem sinal — até 15/dia, não garantidos 15.
export const VIP_MIN_CONFIDENCE = 75;

// Filtro de força do canal VIP: um sinal só é "forte" com confluência
// completa na direção dele. Confiança alta sozinha não chega (foi assim
// que saíram sinais fracos em sequência): exige também tendência EMA
// alinhada, MACD a favor, RSI em força sem extremo e estrutura a favor.
// Devolve {strong, failures[], checks{}} — failures em português, para o
// log explicar exatamente porque é que o horário ficou sem sinal.
// Lê os indicadores numéricos do motor; se algum faltar (ex.: upload
// parcial de ficheiros), deduz das razões técnicas do próprio sinal.
export function assessVipStrength(signal) {
  const failures = [];
  const checks = {};
  const dir = signal?.direction;
  const buy = dir === 'BUY';
  if (!buy && dir !== 'SELL') {
    return { strong: false, failures: ['direção inválida/em falta'], checks };
  }
  const ind = signal.indicators || {};
  const reasons = (signal.reasons || []).join(' · ');
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

  // 1) Confiança técnica mínima (score real do motor, nunca alterado).
  const conf = num(signal.confidenceScore);
  checks.confidence = conf !== null && conf >= VIP_MIN_CONFIDENCE;
  if (!checks.confidence) {
    failures.push(`confiança ${conf === null ? 'em falta/inválida' : conf} abaixo de ${VIP_MIN_CONFIDENCE}`);
  }
  // Score bruto do motor (quando presente) tem de apontar na mesma
  // direção e com magnitude coerente com a confiança exigida.
  const score = num(signal.score);
  if (score !== null && (buy ? score < 50 : score > -50)) {
    checks.confidence = false;
    failures.push(`score técnico ${score} fraco/contra a direção`);
  }

  // 2) Tendência EMA alinhada + preço do lado certo da EMA 50.
  const e9 = num(ind.ema9), e21 = num(ind.ema21), e50 = num(ind.ema50);
  const entry = num(signal.entry);
  if (e9 !== null && e21 !== null && e50 !== null) {
    checks.ema = buy ? (e9 > e21 && e21 > e50) : (e9 < e21 && e21 < e50);
    if (entry !== null) checks.ema = checks.ema && (buy ? entry > e50 : entry < e50);
  } else {
    checks.ema = buy
      ? reasons.includes('EMA 9 > 21 > 50') && reasons.includes('Preço acima da EMA 50')
      : reasons.includes('EMA 9 < 21 < 50') && reasons.includes('Preço abaixo da EMA 50');
  }
  if (!checks.ema) failures.push('EMA 9/21/50 não alinhadas com a direção (ou preço do lado errado da EMA 50)');

  // 3) MACD a favor (histograma do lado da direção).
  const hist = num(ind.macdHist);
  checks.macd = hist !== null
    ? (buy ? hist > 0 : hist < 0)
    : (buy ? reasons.includes('MACD acima da linha de sinal')
           : reasons.includes('MACD abaixo da linha de sinal'));
  if (!checks.macd) failures.push('MACD contra a direção');

  // 4) RSI em zona de força sem extremo: BUY 50–70, SELL 30–50.
  //    Fora disso é extremo (sobrecompra/sobrevenda) ou força contra.
  const rsi = num(ind.rsi);
  const rsiFromReasons = reasons.match(/RSI ([\d.]+)/);
  const rsiVal = rsi !== null ? rsi : (rsiFromReasons ? Number(rsiFromReasons[1]) : null);
  checks.rsi = rsiVal !== null && (buy ? (rsiVal > 50 && rsiVal < 70)
                                        : (rsiVal < 50 && rsiVal > 30));
  if (!checks.rsi) {
    failures.push(`RSI ${rsiVal === null ? 'em falta' : rsiVal} fora da zona de força ${buy ? '50–70' : '30–50'} (extremo ou contra)`);
  }

  // 5) Estrutura a favor: HH/HL para BUY, LH/LL para SELL.
  const structure = String(ind.structure || '');
  checks.structure = buy
    ? (structure.startsWith('Bullish') || reasons.includes('Estrutura bullish'))
    : (structure.startsWith('Bearish') || reasons.includes('Estrutura bearish'));
  if (!checks.structure) failures.push('estrutura de mercado não está a favor (sem HH/HL ou LH/LL)');

  return { strong: failures.length === 0, failures, checks };
}

export function parseVipChannelId(value) {
  const s = String(value ?? '').trim();
  return /^-100\d{5,}$/.test(s) ? s : null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Data/hora no fuso configurado (Europe/Lisbon por defeito).
export function zonedParts(date, timeZone = 'Europe/Lisbon') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const hour = Number(get('hour')) % 24;
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: hour * 60 + Number(get('minute')),
  };
}

// Horário VIP "atual": o slot já começado, se ainda estiver dentro da
// janela de 55 min. Fora disso (madrugada, pausa de 5 min antes do slot
// seguinte, ou slot perdido enquanto o Render dormia) devolve null —
// não há rajadas de sinais atrasados.
export function vipSlotFor(date, timeZone = 'Europe/Lisbon') {
  const { day, minutes } = zonedParts(date, timeZone);
  let found = null;
  VIP_SLOTS.forEach((slot, index) => {
    const [h, m] = slot.time.split(':').map(Number);
    const start = h * 60 + m;
    if (minutes >= start && minutes < start + SLOT_WINDOW_MINUTES) {
      found = { day, index, ...slot };
    }
  });
  return found;
}

export function formatVipSignal(signal, slot) {
  const pair = signal.asset === 'XAUUSD' ? '🥇 XAU/USD — GOLD' : '₿ BTC/USD — BITCOIN';
  const dir = signal.direction === 'BUY' ? '🟢 BUY' : '🔴 SELL';
  const reasons = (signal.reasons || []).slice(0, 6).map((r) => `• ${esc(r)}`).join('\n');
  return [
    `💎 <b>BLACK DIAMOND VIP</b> · ${esc(slot?.time || '')} · sinal ${(slot?.index ?? 0) + 1}/${VIP_SLOTS.length}`,
    `<b>${pair} · ${esc(signal.timeframe)}</b>`,
    `${dir} · Confidence score técnico: <b>${esc(signal.confidenceScore)}/100</b>`,
    '💎 Sinal forte: tendência, MACD, RSI e estrutura alinhados.',
    '',
    `🎯 Entry: <b>${esc(signal.entry)}</b>`,
    `🛑 Stop Loss: <b>${esc(signal.stopLoss)}</b>`,
    `✅ TP1: <b>${esc(signal.takeProfit1)}</b> · TP2: <b>${esc(signal.takeProfit2)}</b> · TP3: <b>${esc(signal.takeProfit3)}</b>`,
    `⚖️ Risco/Recompensa: ${esc(signal.riskReward)}`,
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
    level < 3
      ? `A operação continua aberta para o TP${level + 1}.`
      : 'Último alvo da operação atingido.',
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

export function formatWaitingAlert(trade, outcome) {
  return [
    `🏁 <b>Operação fechada</b> (${outcome === 'TP3' ? '✅ TP3' : '🛑 SL'}) — ${tradeRef(trade)}`,
    '⏳ À espera de novo sinal forte. O próximo só sai quando estiver forte — qualidade acima de quantidade.',
    'BLACK DIAMOND VIP · NOT EVERYONE GETS ACCESS',
  ].join('\n');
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
          close_notified INTEGER DEFAULT 0,
          created_at TEXT, updated_at TEXT, closed_at TEXT)`);
      })().catch((e) => { tablesReady = null; throw e; });
    }
    return tablesReady;
  }

  async function botCall(method, payload) {
    for (let attempt = 0; ; attempt++) {
      let r, j;
      try {
        r = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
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

      // Filtro de força do canal VIP: só publica sinal FORTE (confiança
      // >= 75 + EMA alinhadas + MACD a favor + RSI em força sem extremo +
      // estrutura a favor). Se falhar qualquer critério NÃO publica nem
      // reclama o horário — volta a tentar dentro da janela de 55 min do
      // slot, por isso se o mercado ficar forte ainda publica; se nunca
      // ficar, esse horário fica sem sinal (menos de 15/dia). Nada é
      // inventado nem o score é alterado.
      const strength = assessVipStrength(signal);
      if (!strength.strong) {
        log(`sinal VIP ${slot.time} retido (não está forte): ` +
            `${strength.failures.join('; ')} — não publicado nem horário ` +
            `reclamado; volto a tentar dentro da janela do slot e, se não ` +
            `ficar forte, este horário fica sem sinal.`);
        return { ok: true, skipped: 'not-strong', slot,
                 confidenceScore: Number.isFinite(signal.confidenceScore)
                   ? signal.confidenceScore : null,
                 minConfidence: VIP_MIN_CONFIDENCE,
                 failures: strength.failures, checks: strength.checks };
      }

      // O mesmo sinal (mesma vela) não se repete no mesmo dia.
      const sameSignal = await q(
        'SELECT slot FROM telegram_vip_posts WHERE day=? AND signal_id=? AND status=?',
        [slot.day, signal.id, 'POSTED']);
      if (sameSignal.length) {
        await q('INSERT INTO telegram_vip_posts(day,slot,signal_id,status,posted_at) VALUES(?,?,?,?,?) ' +
                'ON CONFLICT(day,slot) DO NOTHING',
                [slot.day, slot.index, signal.id, 'SKIPPED-DUP', nowFn().toISOString()]);
        return { ok: true, skipped: 'duplicate-signal', slot };
      }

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
      if (levels.every(Number.isFinite) && ['BUY', 'SELL'].includes(signal.direction)) {
        const nowIso = nowFn().toISOString();
        await q(`INSERT INTO telegram_vip_trades(signal_id,day,slot,asset,timeframe,
                   direction,entry,stop_loss,tp1,tp2,tp3,message_id,status,created_at,updated_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(signal_id) DO NOTHING`,
                [signal.id, slot.day, slot.index, signal.asset, signal.timeframe,
                 signal.direction, ...levels,
                 Number(sent?.message_id) || null, 'ACTIVE', nowIso, nowIso])
          .catch((e) => logError(`sinal publicado mas não guardei a operação p/ TP/SL: ${e.message}`));
      }
      log(`sinal VIP ${slot.index + 1}/${VIP_SLOTS.length} publicado (${slot.asset} ${slot.timeframe}, ${slot.time}).`);
      return { ok: true, posted: true, slot, signalId: signal.id };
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

  async function closeTrade(trade, outcome) {
    if (!Number(trade.close_notified)) {
      await claimAndSend(trade, 'close_notified', formatWaitingAlert(trade, outcome));
    }
    const nowIso = nowFn().toISOString();
    await q("UPDATE telegram_vip_trades SET status='CLOSED', closed_at=?, updated_at=? WHERE signal_id=?",
            [nowIso, nowIso, trade.signal_id]);
    trade.status = 'CLOSED';
    log(`operação VIP fechada (${outcome}): ${trade.asset} ${trade.direction} entry ${trade.entry}.`);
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
      const trades = await q(
        "SELECT * FROM telegram_vip_trades WHERE status='ACTIVE' ORDER BY created_at");
      if (!trades.length) return { ok: true, alerts: 0, active: 0 };

      // Preço uma vez por ativo (mesmas fontes reais do site).
      const prices = {};
      for (const asset of [...new Set(trades.map((t) => t.asset))]) {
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
          // Fecho já atingido mas mensagem final por enviar (reinício a
          // meio): envia o "à espera de novo sinal" sem precisar de preço.
          if (Number(trade.tp3_hit) || Number(trade.sl_hit)) {
            await closeTrade(trade, Number(trade.tp3_hit) ? 'TP3' : 'SL');
            alerts++;
            continue;
          }
          const info = prices[trade.asset];
          if (!info || info.closed || info.error) continue; // mercado fechado/fonte falhou
          const price = info.price;
          const long = trade.direction === 'BUY';
          const hitSl = long ? price <= Number(trade.stop_loss)
                             : price >= Number(trade.stop_loss);
          if (hitSl) {
            await claimAndSend(trade, 'sl_hit', formatSlAlert(trade, price));
            alerts++;
            await closeTrade(trade, 'SL');
            alerts++;
            continue;
          }
          for (const level of [1, 2, 3]) {
            if (Number(trade[`tp${level}_hit`])) continue;
            const target = Number(trade[`tp${level}`]);
            const hit = long ? price >= target : price <= target;
            if (!hit) break; // níveis são sequenciais
            await claimAndSend(trade, `tp${level}_hit`, formatTpAlert(trade, level, price));
            alerts++;
            log(`TP${level} atingido: ${trade.asset} ${trade.direction} entry ${trade.entry} (preço ${price}).`);
            if (level === 3) {
              await closeTrade(trade, 'TP3');
              alerts++;
            }
          }
        } catch (e) {
          // Um aviso falhado não trava as outras operações nem o servidor;
          // o nível foi libertado e tenta outra vez no próximo ciclo.
          logError(`aviso TP/SL falhou (${trade.asset} ${trade.signal_id}): ${e.message}`);
        }
      }
      return { ok: true, alerts, active: trades.length };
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
    log(`ativado: canal VIP privado ${channelId}, convites únicos na aceitação` +
        (publishEnabled ? `, até ${VIP_SLOTS.length} sinais/dia de hora a hora (${VIP_SLOTS[0].time}–${VIP_SLOTS.at(-1).time} ${timeZone}, só sinais fortes: confiança >= ${VIP_MIN_CONFIDENCE} + EMA/MACD/RSI/estrutura alinhados)`
                        : ' (publicação automática desligada por TELEGRAM_VIP_PUBLISH=0)') +
        ` e avisos TP1/TP2/TP3/SL a cada ${checkSeconds}s.`);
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
    publishDue, monitorTrades, start, stop,
    config: { enabled, channelId, publishEnabled, timeZone },
  };
  return api;
}
