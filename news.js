// BLACK DIAMOND 5.0 — notícias reais (RSS público, sem chave paga) e
// calendário económico gratuito para a aba Notícias e blackout VIP.
//
// Fontes RSS: CoinDesk + Cointelegraph (BTC/cripto), FXStreet
// (ouro/dólar/macro) e Federal Reserve (macro USD oficial). Só título,
// resumo que a própria fonte dá, hora, fonte e link — nunca notícias
// inventadas. Se uma fonte falhar, as outras continuam; se todas
// falharem, a aba mostra indisponível.
// Calendário: Forex Factory/Fair Economy semanal (gratuito, sem chave,
// mas NÃO oficial e pode limitar pedidos — cache longa e fallback sem
// blackout quando indisponível; nunca fingir eventos).

export const NEWS_FEEDS = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'FXStreet', url: 'https://www.fxstreet.com/rss/news' },
  { source: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_monetary.xml' },
];
export const CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const CALENDAR_NEXT_URL = 'https://nfs.faireconomy.media/ff_calendar_nextweek.json';
export const NEWS_CACHE_MS = 5 * 60e3;
export const CALENDAR_CACHE_MS = 6 * 3600e3;
export const BLACKOUT_MINUTES = 30;

const decodeEntities = (s) => String(s ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export const stripHtml = (s) => decodeEntities(s)
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ').trim();
const safeUrl = (s) => {
  try {
    const u = new URL(decodeEntities(s).trim());
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_/i.test(k)) u.searchParams.delete(k);
    }
    return u.toString();
  } catch { return null; }
};
const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
};

export function classifyNews(title, summary = '') {
  const text = `${title} ${summary}`.toLowerCase();
  const tags = [];
  if (/\b(bitcoin|btc|crypto|ethereum|stablecoin|blockchain)\b/.test(text)) tags.push('BTC');
  if (/\b(gold|xau|bullion|precious metal)/.test(text)) tags.push('Ouro');
  if (/\b(federal reserve|fomc|fed\b|inflation|cpi|ppi|payroll|jobs report|gdp|interest rate|treasury|dollar|dxy|usd|ecb|bank of england|boe)\b/.test(text)) {
    tags.push('Macro');
  }
  return tags.length ? tags : ['Macro'];
}

export function parseRss(xml, source) {
  const blocks = String(xml ?? '').match(/<item[\s>][\s\S]*?<\/item>/gi) ||
                 String(xml ?? '').match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const items = [];
  for (const block of blocks) {
    const title = stripHtml(tag(block, 'title'));
    let link = stripHtml(tag(block, 'link'));
    if (!link) {
      const m = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (m) link = m[1];
    }
    const url = safeUrl(link);
    if (!title || !url) continue;
    const summary = stripHtml(tag(block, 'description') || tag(block, 'summary')).slice(0, 280);
    const dateText = stripHtml(tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated'));
    const ts = Date.parse(dateText);
    items.push({
      title: title.slice(0, 220), summary, url, source,
      publishedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
      tags: classifyNews(title, summary),
    });
  }
  return items;
}

// Calendário Forex Factory/Fair Economy (JSON semanal). Só eventos USD
// de alto impacto interessam ao blackout; a aba mostra os próximos.
export function parseCalendar(data) {
  const rows = Array.isArray(data) ? data : [];
  return rows.map((r) => {
    const ts = Date.parse(r?.date || '');
    return {
      title: stripHtml(r?.title || '').slice(0, 160),
      currency: String(r?.country || r?.currency || '').toUpperCase(),
      impact: String(r?.impact || ''),
      at: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
      forecast: stripHtml(r?.forecast || ''), previous: stripHtml(r?.previous || ''),
    };
  }).filter((e) => e.title && e.at)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
export function upcomingHighImpactUsd(events, at = new Date(), hours = 48) {
  const now = at instanceof Date ? at.getTime() : Number(at);
  return (events || []).filter((e) => e.currency === 'USD' &&
    /high/i.test(e.impact) && Date.parse(e.at) >= now - BLACKOUT_MINUTES * 60e3 &&
    Date.parse(e.at) <= now + hours * 3600e3);
}
export function newsBlackout(events, at = new Date()) {
  const now = at instanceof Date ? at.getTime() : Number(at);
  const hit = (events || []).find((e) => e.currency === 'USD' && /high/i.test(e.impact) &&
    Math.abs(Date.parse(e.at) - now) <= BLACKOUT_MINUTES * 60e3);
  return hit ? { blocked: true, event: hit,
                 reason: `blackout de notícia USD alto impacto: ${hit.title}` }
             : { blocked: false, event: null, reason: null };
}

export function createNewsService(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const feeds = options.feeds || NEWS_FEEDS;
  const calendarUrls = options.calendarUrls || (options.calendarUrl ? [options.calendarUrl] : [CALENDAR_URL, CALENDAR_NEXT_URL]);
  let newsCache = null, calendarCache = null;

  async function fetchText(url) {
    const r = await fetchImpl(url, {
      headers: { 'User-Agent': 'BLACK-DIAMOND/5.0 (RSS reader)', Accept: 'application/rss+xml, application/xml, text/xml, application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }

  async function getNews(at = new Date()) {
    const now = at instanceof Date ? at.getTime() : Number(at);
    if (newsCache && now - newsCache.at < NEWS_CACHE_MS) return newsCache.data;
    const settled = await Promise.allSettled(feeds.map(async (feed) =>
      parseRss(await fetchText(feed.url), feed.source)));
    const items = [], sourcesOk = [], sourcesFailed = [];
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value.length) {
        items.push(...r.value); sourcesOk.push(feeds[i].source);
      } else sourcesFailed.push(feeds[i].source);
    });
    const seenUrls = new Set(), seenTitles = new Set();
    const deduped = items.filter((item) => {
      const urlKey = item.url.toLowerCase();
      const titleKey = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (seenUrls.has(urlKey) || (titleKey && seenTitles.has(titleKey))) return false;
      seenUrls.add(urlKey); if (titleKey) seenTitles.add(titleKey); return true;
    }).sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0))
      .slice(0, 40);
    const data = {
      items: deduped, sourcesOk, sourcesFailed,
      updatedAt: new Date(now).toISOString(),
      unavailable: deduped.length === 0,
    };
    // Só cacheia sucesso; falha total tenta outra vez no próximo pedido.
    if (deduped.length) newsCache = { at: now, data };
    return data;
  }

  async function getCalendar(at = new Date()) {
    const now = at instanceof Date ? at.getTime() : Number(at);
    if (calendarCache && now - calendarCache.at < CALENDAR_CACHE_MS) {
      return { ...calendarCache.data,
        upcoming: upcomingHighImpactUsd(calendarCache.data.events, new Date(now)) };
    }
    // Semana atual + seguinte: no fim de semana a semana atual pode já
    // não ter eventos próximos. Uma fonte a falhar não apaga a outra;
    // dedupe por hora+título+moeda.
    const settled = await Promise.allSettled(calendarUrls.map(async (url) =>
      parseCalendar(JSON.parse(await fetchText(url)))));
    const merged = [], seen = new Set(), errors = [];
    settled.forEach((r) => {
      if (r.status !== 'fulfilled') { errors.push(r.reason?.message || 'erro'); return; }
      for (const e of r.value) {
        const key = `${e.at}|${e.currency}|${e.title.toLowerCase()}`;
        if (!seen.has(key)) { seen.add(key); merged.push(e); }
      }
    });
    merged.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (merged.length || settled.some((r) => r.status === 'fulfilled')) {
      const data = { events: merged,
        upcoming: upcomingHighImpactUsd(merged, new Date(now)),
        updatedAt: new Date(now).toISOString(), unavailable: false, stale: false,
        partial: errors.length > 0, error: errors.join('; ') || null,
        source: 'Forex Factory / Fair Economy (gratuito, não oficial)' };
      calendarCache = { at: now, data };
      return data;
    }
    // Refresh falhou mas há cache anterior: mostrar como desatualizado,
    // nunca como atual nem inventar eventos. Blackout continua a usar
    // só eventos reais guardados e a UI assinala stale.
    if (calendarCache) {
      return { ...calendarCache.data, stale: true,
        upcoming: upcomingHighImpactUsd(calendarCache.data.events, new Date(now)),
        error: errors.join('; ') || 'refresh falhou' };
    }
    return { events: [], upcoming: [], updatedAt: new Date(now).toISOString(),
             unavailable: true, stale: false, error: errors.join('; ') || 'indisponível',
             source: 'Forex Factory / Fair Economy (gratuito, não oficial)' };
  }

  async function getBlackout(at = new Date()) {
    const cal = await getCalendar(at);
    if (cal.unavailable) return { blocked: false, unavailable: true, event: null, reason: null };
    return { ...newsBlackout(cal.events, at), unavailable: false };
  }

  return { getNews, getCalendar, getBlackout };
}
