// 💎 BLACK DIAMOND — bot copiador Telegram (flat, sem dependências)
//
// Como funciona:
// - Lê a página pública de preview do canal de origem (https://t.me/s/<canal>),
//   que é acessível sem login porque o canal é público.
// - Republicas as mensagens NOVAS no canal de destino através da Bot API,
//   como mensagens novas do bot (sem "reencaminhado de").
// - A deduplicação fica na tabela telegram_copied da MESMA base de dados do
//   site (Neon Postgres ou SQLite, através da função q do server.js).
// - Na primeira ativação NÃO copia o histórico: marca os posts visíveis como
//   vistos e só copia os que aparecerem depois.
// - Corre dentro do mesmo serviço Render (sem worker separado). Sem
//   TELEGRAM_BOT_TOKEN, fica desligado e o site funciona normalmente.
//
// O token NUNCA é escrito nos logs nem no código: vem só da variável de
// ambiente TELEGRAM_BOT_TOKEN (colada no Render Environment).

const DEFAULT_SOURCE = 'eliteroombyten';
const DEFAULT_TARGET = '@Tenxinvestpublic';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const MAX_ATTEMPTS_PER_POST = 5; // falhas permanentes (400) antes de saltar o post
const MAX_CATCHUP_PAGES = 4; // páginas extra ?before= ao acordar de uma pausa longa

// ---------- utilidades ----------

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}
function safeCodePoint(n) {
  try { return String.fromCodePoint(n); } catch { return ''; }
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// "https://t.me/eliteroombyten", "@eliteroombyten", "t.me/s/eliteroombyten" -> "eliteroombyten"
export function normalizeSourceChannel(value) {
  let v = String(value || '').trim();
  v = v.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t\.me|telegram\.me)\//i, '');
  v = v.replace(/^s\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
  return v || DEFAULT_SOURCE;
}

// "Tenxinvestpublic" -> "@Tenxinvestpublic"; IDs numéricos (-100...) ficam como estão.
export function normalizeTargetChannel(value) {
  let v = String(value || '').trim();
  v = v.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t\.me|telegram\.me)\//i, '');
  v = v.replace(/\/.*$/, '');
  if (!v) return DEFAULT_TARGET;
  if (/^-?\d+$/.test(v)) return v;
  return v.startsWith('@') ? v : '@' + v;
}

// Polling respeitoso: 60s por omissão, mínimo 30s.
export function pollSecondsFromEnv(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 60;
  return Math.max(30, Math.floor(n));
}

function getAttr(tag, name) {
  const m = String(tag).match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i')) ||
            String(tag).match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i'));
  return m ? decodeEntities(m[1]) : '';
}
const hasClass = (tag, cls) =>
  getAttr(tag, 'class').split(/\s+/).includes(cls);

// ---------- conversão de HTML do preview -> HTML do Telegram ----------

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del',
  'code', 'pre', 'blockquote', 'tg-spoiler']);
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

// Converte o HTML interno de tgme_widget_message_text para o subconjunto de
// HTML que a Bot API aceita (parse_mode=HTML), preservando negrito, itálico
// e código. Links NUNCA são mantidos: a tag <a> cai (fica só o texto de
// dentro, se for texto) e os URLs escritos no texto são removidos a seguir
// por cleanTelegramHtml — nas mensagens copiadas fica só foto e texto.
export function htmlToTelegramHtml(html, source = DEFAULT_SOURCE) {
  const tokens = String(html ?? '').split(/(<[^>]+>)/g);
  let out = '';
  for (const tok of tokens) {
    if (!tok) continue;
    if (!tok.startsWith('<')) { out += escapeHtml(decodeEntities(tok)); continue; }
    const m = tok.match(/^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)/);
    if (!m) continue;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (name === 'br') { if (!closing) out += '\n'; continue; }
    if (name === 'a') continue; // sem links: só o texto de dentro é que fica
    if (ALLOWED_TAGS.has(name)) { out += closing ? `</${name}>` : `<${name}>`; continue; }
    if (BLOCK_TAGS.has(name)) { out += '\n'; continue; }
    // restantes tags (span, tg-emoji, i.emoji tratado acima como <i>, etc.): só o texto
  }
  return out;
}

// Todos os links escritos no texto: http(s)://..., tg://..., www....,
// t.me/... e telegram.me/... (com ou sem protocolo/www), e ainda domínios
// "nus" com TLD comum (ex.: exemplo.com/promo), que o Telegram também
// transformaria em link clicável. O lookbehind evita apanhar o domínio de
// um email (user@exemplo.com fica como está).
const LINK_RE =
  /(?:\bhttps?:\/\/|\btg:\/\/|\bwww\.|\b(?:t\.me|telegram\.me)\/)[^\s<>"']+|(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:com|net|org|io|me|pt|eu|co|app|site|online|xyz|info|biz|tv|gg|link)(?:\/[^\s<>"']*)?/gi;

// O nome "João" no texto/legenda passa a "Leo", só como palavra inteira
// (Joãozinho, por exemplo, fica como está) e preservando a capitalização
// razoável: João -> Leo, joão -> leo, JOÃO -> LEO. Só mexe no texto,
// nunca dentro de tags/atributos HTML.
function replaceJoaoWithLeo(html) {
  return String(html ?? '').split(/(<[^>]+>)/g).map((part) => {
    if (!part || part.startsWith('<')) return part;
    return part.normalize('NFC').replace(
      /(?<![\p{L}\p{N}_])João(?![\p{L}\p{N}_])/giu,
      (match) => {
        if (match === match.toLocaleUpperCase('pt-PT')) return 'LEO';
        return match[0] === match[0].toLocaleUpperCase('pt-PT') ? 'Leo' : 'leo';
      });
  }).join('');
}

// Remove TODOS os links, referências ao canal de origem e linhas
// "Forwarded from ...": nas mensagens copiadas fica só foto e texto.
// Menções a @joaoten passam a @leotenx (o contacto do dono) e o nome
// "João" passa a "Leo", em qualquer combinação de maiúsculas/minúsculas
// e só como palavra inteira — @joaotenx, por exemplo, fica como está.
// A menção @leotenx pode ficar, mas links t.me/leotenx (ou t.me/joaoten)
// são URLs e saem como os outros. Texto descritivo dentro de um <a>
// (ex.: "Clica aqui") fica, sem o link; se o texto do <a> for o próprio
// URL, sai com ele.
export function cleanTelegramHtml(html, source = DEFAULT_SOURCE) {
  const esc = escapeRegExp(source);
  let out = String(html ?? '');
  out = out.replace(/@joaoten\b/gi, '@leotenx');
  out = replaceJoaoWithLeo(out);
  out = out.replace(
    /(^|\n)[ \t]*(Forwarded from|Reencaminhado de|Encaminhado de|Переслано от)[^\n]*/gi, '$1');
  // âncoras: cai a tag (e o href), fica o texto de dentro
  out = out.replace(/<\/?a\b[^>]*>/gi, '');
  // URLs escritos no texto; pontuação final da frase e parênteses de fecho
  // sem abertura correspondente não fazem parte do URL e são preservados
  // (a limpeza de espaços/parênteses vazios a seguir trata do resto)
  out = out.replace(LINK_RE, (match) => {
    let url = match;
    let suffix = '';
    while (url && /[.,;:!?…»]$/.test(url)) {
      suffix = url.at(-1) + suffix;
      url = url.slice(0, -1);
    }
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
      while (url.endsWith(close) &&
             url.split(close).length > url.split(open).length) {
        suffix = close + suffix;
        url = url.slice(0, -1);
      }
    }
    return suffix;
  });
  out = out.replace(new RegExp(`@${esc}\\b`, 'gi'), '');
  // tags vazias que possam ter ficado (ex.: <b> cujo texto era o URL removido)
  for (let i = 0; i < 3; i++) {
    out = out.replace(
      /<(a|b|strong|i|em|u|s|strike|del|code|pre|blockquote|tg-spoiler)(\s[^>]*)?>\s*<\/\1>/gi, '');
  }
  // limpar o rasto dos links removidos sem partir a formatação restante:
  // parênteses vazios, espaços antes de pontuação, pontuação repetida,
  // espaços duplos e linhas vazias a mais
  out = out.replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, '');
  out = out.replace(/[ \t]+([.,;:!?…])/g, '$1');
  out = out.replace(/([,;])(?:[ \t]*\1)+/g, '$1');
  out = out.replace(/[ \t]{2,}/g, ' ');
  out = out.replace(/[ \t]+(<\/)/g, '$1');
  out = out.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

export function telegramHtmlToPlain(html) {
  return decodeEntities(
    String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- parse da página pública https://t.me/s/<canal> ----------

// Extrai o HTML interno do primeiro <div> com a classe dada, contando divs
// aninhados para não cortar a meio.
function extractDivInner(html, className) {
  const re = new RegExp(`<div\\b[^>]*\\bclass="[^"]*\\b${escapeRegExp(className)}\\b[^"]*"[^>]*>`, 'i');
  const m = re.exec(html);
  if (!m) return null;
  let depth = 1;
  const scan = /<\/?div\b[^>]*>/gi;
  scan.lastIndex = m.index + m[0].length;
  let t;
  while ((t = scan.exec(html))) {
    if (t[0].startsWith('</')) { depth--; if (depth === 0) return html.slice(m.index + m[0].length, t.index); }
    else if (!t[0].endsWith('/>')) depth++;
  }
  return html.slice(m.index + m[0].length);
}

const FILE_EXT = /\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|txt|csv|mp3|ogg|wav|mp4|mov|mkv|webm|apk|epub)(\?|$)/i;
function isDirectFileUrl(url) {
  if (!/^https?:\/\//i.test(url || '')) return false;
  try {
    const u = new URL(url);
    if (/(^|\.)t\.me$/i.test(u.hostname) || /telegram\.me$/i.test(u.hostname)) return false;
    if (/telesco\.pe$/i.test(u.hostname) || /telegram\.org$/i.test(u.hostname)) return true;
    return FILE_EXT.test(u.pathname);
  } catch { return false; }
}

function parseMessageChunk(postId, chunk, source) {
  const numericId = Number(String(postId).split('/')[1]) || 0;
  const media = [];
  const groupedPostIds = new Set();
  let unsupportedMedia = false;

  const addGroupedId = (href) => {
    const m = String(href || '').match(
      new RegExp(`(?:t\\.me|telegram\\.me)/${escapeRegExp(source)}/(\\d+)`, 'i'));
    if (m) groupedPostIds.add(`${source}/${m[1]}`);
  };

  // fotos (inclui álbuns: vários tgme_widget_message_photo_wrap no mesmo post)
  for (const m of chunk.matchAll(/<a\b[^>]*>/gi)) {
    const tag = m[0];
    if (hasClass(tag, 'tgme_widget_message_photo_wrap')) {
      addGroupedId(getAttr(tag, 'href'));
      const bg = getAttr(tag, 'style').match(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
      if (bg) media.push({ type: 'photo', url: decodeEntities(bg[1]), at: m.index });
      else unsupportedMedia = true;
    } else if (hasClass(tag, 'tgme_widget_message_video_player')) {
      // player de vídeo (álbum ou vídeo grande): sem URL direta no preview
      addGroupedId(getAttr(tag, 'href'));
      unsupportedMedia = true;
    } else if (hasClass(tag, 'tgme_widget_message_document')) {
      const href = getAttr(tag, 'href');
      if (isDirectFileUrl(href)) media.push({ type: 'document', url: href, at: m.index });
      else unsupportedMedia = true; // documento sem URL direta detetável
    }
  }
  // vídeos com URL direta
  for (const m of chunk.matchAll(/<video\b[^>]*>/gi)) {
    const src = getAttr(m[0], 'src');
    if (src) { media.push({ type: 'video', url: src, at: m.index }); unsupportedMedia = false; }
  }
  for (const m of chunk.matchAll(/<source\b[^>]*>/gi)) {
    const src = getAttr(m[0], 'src');
    if (src && !media.some((x) => x.url === src)) {
      media.push({ type: 'video', url: src, at: m.index }); unsupportedMedia = false;
    }
  }
  // áudio / mensagens de voz
  for (const m of chunk.matchAll(/<audio\b[^>]*>/gi)) {
    const src = getAttr(m[0], 'src');
    if (src) media.push({
      type: /tgme_widget_message_voice/.test(chunk) ? 'voice' : 'audio',
      url: src, at: m.index,
    });
  }
  if (/tgme_widget_message_(sticker|poll)\b/.test(chunk)) unsupportedMedia = true;

  // ordenar pela posição na página e remover duplicados
  media.sort((a, b) => a.at - b.at);
  const seenUrl = new Set();
  const cleanMedia = media.filter(({ type, url }) => {
    const k = type + '|' + url;
    if (seenUrl.has(k)) return false;
    seenUrl.add(k); return true;
  }).map(({ type, url }) => ({ type, url }));

  const rawText = extractDivInner(chunk, 'tgme_widget_message_text');
  const textHtml = rawText == null ? '' :
    cleanTelegramHtml(htmlToTelegramHtml(rawText, source), source);

  return {
    postId,
    numericId,
    textHtml,
    textPlain: telegramHtmlToPlain(textHtml),
    media: cleanMedia,
    groupedPostIds: [...groupedPostIds].filter((id) => id !== postId),
    forwarded: /tgme_widget_message_forwarded_from/.test(chunk),
    unsupportedMedia,
  };
}

// Devolve os posts da página, do mais antigo para o mais recente.
export function parsePreviewHtml(html, source = DEFAULT_SOURCE) {
  const src = normalizeSourceChannel(source);
  const starts = [];
  for (const m of String(html ?? '').matchAll(/<div\b[^>]*\bdata-post="([^"]+)"[^>]*>/gi)) {
    if (!hasClass(m[0], 'tgme_widget_message')) continue;
    if (!m[1].startsWith(src + '/')) continue;
    starts.push({ postId: m[1], tagStart: m.index, contentStart: m.index + m[0].length });
  }
  const posts = [];
  const seen = new Set();
  for (let i = 0; i < starts.length; i++) {
    const { postId, contentStart } = starts[i];
    if (seen.has(postId)) continue;
    seen.add(postId);
    const end = i + 1 < starts.length ? starts[i + 1].tagStart : String(html).length;
    posts.push(parseMessageChunk(postId, String(html).slice(contentStart, end), src));
  }
  posts.sort((a, b) => a.numericId - b.numericId);
  return posts;
}

// ---------- copiador ----------

class BotApiError extends Error {
  constructor(message, { code = 0, retryAfter = 0 } = {}) {
    super(message); this.code = code; this.retryAfter = retryAfter;
  }
}
const isTransient = (e) =>
  e.code === 0 || e.code === 429 || e.code >= 500 || e.code === 401 || e.code === 403;

export function createTelegramCopier(options = {}) {
  const env = options.env || process.env;
  const q = options.q;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;
  const sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const apiBase = (options.apiBase || 'https://api.telegram.org').replace(/\/$/, '');
  const previewBase = (options.previewBase || 'https://t.me/s').replace(/\/$/, '');
  const sendDelayMs = options.sendDelayMs ?? 1000; // pausa entre posts (limites do Telegram)

  const token = String(options.token ?? env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const source = normalizeSourceChannel(options.source ?? env.TELEGRAM_SOURCE_CHANNEL);
  const target = normalizeTargetChannel(options.target ?? env.TELEGRAM_TARGET_CHANNEL);
  const pollSeconds = pollSecondsFromEnv(options.pollSeconds ?? env.TELEGRAM_POLL_SECONDS);
  const enabled = Boolean(token) && /^[A-Za-z0-9_]{3,}$/.test(source) && typeof q === 'function';

  const attempts = new Map(); // postId -> nº de falhas permanentes seguidas
  let running = false;
  let timer = null;
  let stopped = false;

  const sanitize = (msg) => token
    ? String(msg ?? '').split(token).join('[token escondido]') : String(msg ?? '');
  const log = (...a) => logger.log('[bot-copiador]', ...a.map(sanitize));
  const logError = (...a) => (logger.error || logger.log)('[bot-copiador]', ...a.map(sanitize));

  async function ensureTable() {
    await q('CREATE TABLE IF NOT EXISTS telegram_copied(post_id TEXT PRIMARY KEY, copied_at TEXT)');
  }
  async function markSeen(postIds) {
    const now = new Date().toISOString();
    for (const id of postIds) {
      await q('INSERT INTO telegram_copied(post_id,copied_at) VALUES(?,?) ' +
              'ON CONFLICT(post_id) DO NOTHING', [id, now]);
    }
  }
  async function seenIds(posts) {
    const ids = [...new Set(posts.flatMap((p) => [p.postId, ...p.groupedPostIds]))];
    if (!ids.length) return new Set();
    const rows = await q(
      `SELECT post_id FROM telegram_copied WHERE post_id IN (${ids.map(() => '?').join(',')})`, ids);
    return new Set(rows.map((r) => r.post_id));
  }

  async function fetchPreview(beforeId) {
    const url = `${previewBase}/${source}` + (beforeId ? `?before=${beforeId}` : '');
    let r;
    try {
      r = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html', 'Accept-Language': 'pt-PT,pt;q=0.9,en;q=0.8' },
        signal: AbortSignal.timeout(20000),
      });
    } catch (e) {
      throw new BotApiError(`sem rede a ler o canal de origem (${e.message})`);
    }
    if (!r.ok) {
      const retryAfter = Number(r.headers?.get?.('retry-after')) || 0;
      throw new BotApiError(`página do canal de origem respondeu HTTP ${r.status}`,
        { code: r.status, retryAfter });
    }
    return r.text();
  }

  // payload: objeto JSON, ou função que devolve { body, headers } (upload
  // multipart — construído de novo em cada tentativa, ex.: após um 429).
  async function botCall(method, payload) {
    for (let attempt = 0; ; attempt++) {
      let r, j;
      try {
        const req = typeof payload === 'function'
          ? payload()
          : { headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload) };
        r = await fetchImpl(`${apiBase}/bot${token}/${method}`, {
          method: 'POST',
          headers: req.headers,
          body: req.body,
          signal: AbortSignal.timeout(120000),
        });
        j = await r.json().catch(() => ({}));
      } catch (e) {
        throw new BotApiError(`sem rede a falar com a Bot API (${sanitize(e.message)})`);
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
      throw new BotApiError(
        `Bot API ${method} falhou (${code}): ${sanitize(j?.description || 'erro desconhecido')}`,
        { code, retryAfter });
    }
  }

  const PARSE_ERROR = /can't parse entities|parse entities|unsupported start tag|unclosed|entity/i;
  const MEDIA_FETCH_ERROR =
    /failed to get http url|wrong file identifier|file is too big|unsupported|media_|photo_invalid|video_invalid|document_invalid|webpage.*failed/i;

  // Envia com parse_mode HTML; se o Telegram recusar a formatação, repete em texto limpo.
  async function sendHtml(method, payload, plainPayload) {
    try { return await botCall(method, payload); }
    catch (e) {
      if (e.code === 400 && PARSE_ERROR.test(e.message) && plainPayload) {
        log(`formatação recusada em ${method}; a repetir em texto simples.`);
        return botCall(method, plainPayload);
      }
      throw e;
    }
  }

  async function sendTextMessage(textHtml) {
    // limite do Telegram: 4096 caracteres por mensagem
    if (textHtml.length <= 4096) {
      return sendHtml('sendMessage',
        { chat_id: target, text: textHtml, parse_mode: 'HTML', disable_web_page_preview: true },
        { chat_id: target, text: telegramHtmlToPlain(textHtml), disable_web_page_preview: true });
    }
    const plain = telegramHtmlToPlain(textHtml);
    let rest = plain;
    while (rest.length > 4096) {
      let cut = rest.lastIndexOf('\n', 4096);
      if (cut < 1000) cut = 4096;
      await botCall('sendMessage',
        { chat_id: target, text: rest.slice(0, cut), disable_web_page_preview: true });
      rest = rest.slice(cut).replace(/^\n+/, '');
    }
    if (rest) await botCall('sendMessage',
      { chat_id: target, text: rest, disable_web_page_preview: true });
  }

  // A Bot API recusa buscar pelo URL as fotos do CDN do próprio Telegram
  // (cdn*.telesco.pe: "failed to get HTTP URL content") — era por isso que
  // os posts com foto chegavam só com texto. Correção: descarregar o
  // ficheiro aqui e enviá-lo por upload multipart. Só se o download falhar
  // é que se tenta o URL; e NUNCA se publica o link do ficheiro (foto é
  // foto, não link): em último caso, com legenda envia só o texto e sem
  // legenda o post é saltado, registado no log.
  const MAX_UPLOAD_BYTES = 45 * 1024 * 1024; // limite Bot API: 50 MB
  const MAX_PHOTO_BYTES = 10 * 1024 * 1024;  // limite sendPhoto: 10 MB

  async function downloadMedia(item) {
    let r;
    try {
      r = await fetchImpl(item.url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(60000),
      });
    } catch (e) {
      throw new Error(`sem rede a descarregar ${item.type} (${sanitize(e.message)})`);
    }
    if (!r.ok) throw new Error(`download de ${item.type} respondeu HTTP ${r.status}`);
    const declared = Number(r.headers?.get?.('content-length')) || 0;
    if (declared > MAX_UPLOAD_BYTES) {
      throw new Error(`${item.type} demasiado grande para upload (${declared} bytes)`);
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error(`download de ${item.type} veio vazio`);
    if (buf.length > MAX_UPLOAD_BYTES) {
      throw new Error(`${item.type} demasiado grande para upload (${buf.length} bytes)`);
    }
    const contentType = (r.headers?.get?.('content-type') || '').split(';')[0].trim() ||
      (item.type === 'photo' ? 'image/jpeg' : 'application/octet-stream');
    let filename = 'ficheiro';
    try {
      filename = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || filename);
    } catch { /* mantém o nome genérico */ }
    filename = filename.replace(/[^\w.\-]+/g, '_') || 'ficheiro';
    if (!/\.[a-z0-9]{2,5}$/i.test(filename)) {
      filename += { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
                    'video/mp4': '.mp4', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3',
                  }[contentType] || '';
    }
    return { blob: new Blob([buf], { type: contentType }), filename, size: buf.length };
  }

  const MEDIA_METHOD = { photo: 'sendPhoto', video: 'sendVideo', document: 'sendDocument',
                         audio: 'sendAudio', voice: 'sendVoice' };

  // Upload multipart de um ficheiro já descarregado, com legenda HTML
  // (repete em texto simples se a formatação for recusada).
  async function uploadSingleMedia(item, file, captionHtml) {
    // foto acima de 10 MB não entra no sendPhoto: vai como documento
    const asDocument = item.type === 'photo' && file.size > MAX_PHOTO_BYTES;
    const type = asDocument ? 'document' : item.type;
    const build = (caption, parseMode) => () => {
      const form = new FormData();
      form.append('chat_id', target);
      form.append(type, file.blob, file.filename);
      if (caption) {
        form.append('caption', caption);
        if (parseMode) form.append('parse_mode', 'HTML');
      }
      return { body: form }; // o fetch mete o Content-Type multipart com boundary
    };
    return sendHtml(MEDIA_METHOD[type], build(captionHtml, true),
      build(captionHtml ? telegramHtmlToPlain(captionHtml) : '', false));
  }

  async function sendSingleMedia(item, captionHtml, preloaded = null) {
    let file = preloaded;
    if (!file) {
      try { file = await downloadMedia(item); }
      catch (e) { logError(`${e.message}; a tentar pelo URL.`); }
    }
    if (file) {
      try {
        return await uploadSingleMedia(item, file, captionHtml);
      } catch (e) {
        if (e.code !== 400 || !MEDIA_FETCH_ERROR.test(e.message)) throw e;
        // upload recusado (ex.: foto inválida): foto tenta como documento
        if (item.type === 'photo') {
          try {
            return await uploadSingleMedia({ ...item, type: 'document' }, file, captionHtml);
          } catch (e2) {
            if (e2.code !== 400 || !MEDIA_FETCH_ERROR.test(e2.message)) throw e2;
          }
        }
        logError(`Telegram recusou o upload de ${item.type}; a tentar pelo URL.`);
      }
    }
    // Última tentativa: URL direto (só resulta fora do CDN do Telegram).
    const method = MEDIA_METHOD[item.type];
    const payload = { chat_id: target, [item.type]: item.url };
    const plain = { chat_id: target, [item.type]: item.url };
    if (captionHtml) {
      payload.caption = captionHtml; payload.parse_mode = 'HTML';
      plain.caption = telegramHtmlToPlain(captionHtml);
    }
    try {
      return await sendHtml(method, payload, plain);
    } catch (e) {
      if (e.code === 400 && MEDIA_FETCH_ERROR.test(e.message)) {
        if (captionHtml) {
          logError(`não consegui copiar o ficheiro ${item.type}; ` +
                   'a enviar só o texto, sem link.');
          return sendTextMessage(captionHtml);
        }
        const err = new Error(`não consegui copiar o ficheiro ${item.type} ` +
          'e não há texto; a saltar sem publicar link.');
        err.code = 'UNSUPPORTED';
        throw err;
      }
      throw e;
    }
  }

  async function sendAlbum(items, captionHtml) {
    for (let i = 0; i < items.length; i += 10) { // máximo 10 por álbum
      const chunk = items.slice(i, i + 10);
      const caption = i === 0 ? captionHtml : '';
      // descarregar tudo primeiro: o álbum vai por upload (attach://),
      // porque pelo URL o Telegram recusa as fotos do telesco.pe
      const files = [];
      let allDownloaded = true;
      for (const item of chunk) {
        try { files.push(await downloadMedia(item)); }
        catch (e) { logError(`${e.message}; álbum vai item a item.`); allDownloaded = false; break; }
      }
      if (!allDownloaded) {
        for (let idx = 0; idx < chunk.length; idx++) {
          await sendSingleMedia(chunk[idx], idx === 0 ? caption : '');
        }
        continue;
      }
      const build = (cap, parseMode) => () => {
        const form = new FormData();
        form.append('chat_id', target);
        form.append('media', JSON.stringify(chunk.map((item, idx) => {
          const m = { type: item.type, media: `attach://file${idx}` };
          if (idx === 0 && cap) {
            m.caption = cap;
            if (parseMode) m.parse_mode = 'HTML';
          }
          return m;
        })));
        files.forEach((file, idx) => form.append(`file${idx}`, file.blob, file.filename));
        return { body: form };
      };
      try {
        await sendHtml('sendMediaGroup', build(caption, true),
          build(caption ? telegramHtmlToPlain(caption) : '', false));
      } catch (e) {
        // Álbum recusado: enviar item a item (reaproveitando os downloads)
        // em vez de perder o post inteiro. O sendMediaGroup é atómico, por
        // isso nada foi publicado ainda — sem duplicar.
        if (e.code !== 400 || !MEDIA_FETCH_ERROR.test(e.message)) throw e;
        logError('álbum recusado pelo Telegram; a enviar as fotos uma a uma.');
        for (let idx = 0; idx < chunk.length; idx++) {
          await sendSingleMedia(chunk[idx], idx === 0 ? caption : '', files[idx]);
        }
      }
    }
  }

  async function publishPost(post) {
    const text = post.textHtml;
    // Foto e texto vão SEMPRE juntos, na mesma mensagem (legenda), tal como
    // ele partilhou — incluindo posts reencaminhados com foto. O limite de
    // legenda do Telegram é 1024 caracteres de texto (sem contar as tags):
    // se o HTML passar mas o texto couber, a legenda vai em texto simples
    // para não separar; se o texto passar mesmo dos 1024, a legenda leva o
    // máximo possível e só o resto vai a seguir, sem perder nem duplicar.
    let caption = '';
    let leftover = '';
    if (text) {
      const plain = telegramHtmlToPlain(text);
      if (plain.length <= 1024) {
        caption = text.length <= 1024 ? text : escapeHtml(plain);
      } else {
        let cut = plain.lastIndexOf('\n', 1020);
        if (cut < 500) cut = plain.lastIndexOf(' ', 1020);
        if (cut < 500) cut = 1020;
        caption = escapeHtml(plain.slice(0, cut).trimEnd() + '…');
        leftover = escapeHtml(plain.slice(cut).trim());
      }
    }
    const visual = post.media.filter((m) => m.type === 'photo' || m.type === 'video');
    const docs = post.media.filter((m) => m.type === 'document');
    const audios = post.media.filter((m) => m.type === 'audio' || m.type === 'voice');
    let sentMedia = false;
    let captionUsed = false;

    if (visual.length >= 2) { await sendAlbum(visual, caption); sentMedia = true; captionUsed = Boolean(caption); }
    else if (visual.length === 1) { await sendSingleMedia(visual[0], caption); sentMedia = true; captionUsed = Boolean(caption); }

    for (const doc of docs) {
      const cap = !sentMedia && !captionUsed ? caption : '';
      await sendSingleMedia(doc, cap);
      sentMedia = true; captionUsed = captionUsed || Boolean(cap);
    }
    for (const audio of audios) {
      const cap = !sentMedia && !captionUsed ? caption : '';
      await sendSingleMedia(audio, cap);
      sentMedia = true; captionUsed = captionUsed || Boolean(cap);
    }

    if (!sentMedia && !text) {
      const e = new Error('post sem texto nem média copiável (ex.: vídeo/documento ' +
        'protegido, sticker ou sondagem); a saltar.');
      e.code = 'UNSUPPORTED';
      throw e;
    }
    if (text && !captionUsed) await sendTextMessage(text); // post só de texto
    else if (leftover) await sendTextMessage(leftover); // resto da legenda >1024
    if (post.unsupportedMedia) {
      log(`aviso: o post ${post.postId} tinha média que não dá para copiar ` +
          '(vídeo/documento sem URL direta); copiei o resto.');
    }
  }

  async function runOnce() {
    if (!enabled) return { ok: false, enabled: false, copied: 0 };
    if (running) return { ok: true, copied: 0, skippedRunning: true };
    running = true;
    try {
      await ensureTable();
      let posts = parsePreviewHtml(await fetchPreview(), source);
      if (!posts.length) {
        log('nenhum post visível na página do canal de origem; nada a fazer.');
        return { ok: true, copied: 0, empty: true };
      }

      // Primeira ativação para este canal: marcar o histórico como visto,
      // sem republicar nada. Só os posts novos a partir daqui são copiados.
      const countRows = await q(
        'SELECT COUNT(*) AS n FROM telegram_copied WHERE post_id LIKE ?', [source + '/%']);
      if (Number(countRows[0]?.n || 0) === 0) {
        const ids = posts.flatMap((p) => [p.postId, ...p.groupedPostIds]);
        await markSeen(ids);
        log(`primeira ativação: ${posts.length} posts antigos marcados como vistos ` +
            '(histórico NÃO copiado). A partir de agora copio só os novos.');
        return { ok: true, copied: 0, firstActivation: true, marked: ids.length };
      }

      // Se todos os posts visíveis são novos (ex.: serviço adormeceu muito
      // tempo), recuar páginas com ?before= para não perder mensagens.
      let seen = await seenIds(posts);
      for (let page = 0; page < MAX_CATCHUP_PAGES; page++) {
        if (posts.some((p) => seen.has(p.postId))) break;
        const oldest = Math.min(...posts.map((p) => p.numericId));
        if (!oldest) break;
        const older = parsePreviewHtml(await fetchPreview(oldest), source)
          .filter((p) => p.numericId < oldest);
        if (!older.length) break;
        const byId = new Map(posts.map((p) => [p.postId, p]));
        for (const p of older) if (!byId.has(p.postId)) byId.set(p.postId, p);
        posts = [...byId.values()].sort((a, b) => a.numericId - b.numericId);
        seen = await seenIds(posts);
      }

      const fresh = posts.filter((p) => !seen.has(p.postId));
      let copied = 0, skipped = 0, retryAfter = 0;
      for (let i = 0; i < fresh.length; i++) {
        const post = fresh[i];
        try {
          await publishPost(post);
          await markSeen([post.postId, ...post.groupedPostIds]); // só após sucesso
          attempts.delete(post.postId);
          copied++;
          log(`copiado ${post.postId} -> ${target}`);
        } catch (e) {
          if (e.code === 'UNSUPPORTED') {
            logError(`post ${post.postId}: ${e.message}`);
            await markSeen([post.postId, ...post.groupedPostIds]);
            skipped++;
          } else if (isTransient(e)) {
            // rede / 429 / token ou permissões: parar o ciclo e tentar no
            // próximo, sem marcar nada (não duplica).
            logError(`post ${post.postId} não copiado (tento outra vez no próximo ciclo): ${e.message}`);
            retryAfter = e.retryAfter || 0;
            break;
          } else {
            const n = (attempts.get(post.postId) || 0) + 1;
            attempts.set(post.postId, n);
            logError(`post ${post.postId} falhou (${n}/${MAX_ATTEMPTS_PER_POST}): ${e.message}`);
            if (n >= MAX_ATTEMPTS_PER_POST) {
              logError(`post ${post.postId} saltado após ${n} falhas para não bloquear os seguintes.`);
              await markSeen([post.postId, ...post.groupedPostIds]);
              attempts.delete(post.postId);
              skipped++;
            }
          }
        }
        if (i + 1 < fresh.length && sendDelayMs > 0) await sleep(sendDelayMs);
      }
      return { ok: true, copied, skipped, retryAfter };
    } catch (e) {
      // Erros nunca derrubam o site: regista e tenta no próximo ciclo.
      logError(`ciclo falhou (tento outra vez no próximo): ${e.message}`);
      return { ok: false, copied: 0, error: sanitize(e.message), retryAfter: e.retryAfter || 0 };
    } finally {
      running = false;
    }
  }

  function start() {
    if (!token) {
      log('desligado: TELEGRAM_BOT_TOKEN não definido. O site funciona normalmente; ' +
          'cola o token no Render (Environment) para ativar o bot copiador.');
      return api;
    }
    if (!enabled) {
      logError('desligado: configuração inválida (canal de origem ou base de dados).');
      return api;
    }
    stopped = false;
    log(`ativado: a copiar posts novos de t.me/${source} para ${target} ` +
        `a cada ${pollSeconds}s.`);
    const loop = async () => {
      const summary = await runOnce().catch(() => ({}));
      if (stopped) return;
      const wait = Math.max(pollSeconds, Number(summary?.retryAfter) || 0);
      timer = setTimeout(loop, wait * 1000);
      timer.unref?.();
    };
    timer = setTimeout(loop, options.initialDelayMs ?? 3000);
    timer.unref?.();
    return api;
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  const api = {
    enabled, source, target, pollSeconds,
    runOnce, start, stop,
    // exposto para testes/diagnóstico (sem o token)
    config: { source, target, pollSeconds, enabled },
  };
  return api;
}

// Atalho usado pelo server.js: cria e arranca (ou regista o aviso sem token).
export function startTelegramCopier(options = {}) {
  return createTelegramCopier(options).start();
}
