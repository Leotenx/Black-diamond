import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseRss, classifyNews, parseCalendar, upcomingHighImpactUsd,
  newsBlackout, createNewsService, stripHtml,
} from './news.js';

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Bitcoin &amp; gold rise as Fed signals &lt;rate&gt; cut</title>
<link>https://example.com/btc?utm_source=x&amp;id=1</link>
<description><![CDATA[<p>BTC &amp; <b>gold</b> up.</p><script>alert(1)</script>]]></description>
<pubDate>Thu, 17 Dec 2026 06:00:00 GMT</pubDate></item>
<item><title>Unsafe link</title><link>javascript:alert(1)</link>
<pubDate>Thu, 17 Dec 2026 07:00:00 GMT</pubDate></item>
</channel></rss>`;

test('RSS: parsing, sanitização, link seguro e etiquetas', () => {
  const items = parseRss(RSS, 'Teste');
  assert.equal(items.length, 1);
  assert.match(items[0].title, /Bitcoin & gold/);
  assert.equal(items[0].summary, 'BTC & gold up.');
  assert.equal(items[0].url, 'https://example.com/btc?id=1');
  assert.deepEqual(items[0].tags, ['BTC', 'Ouro', 'Macro']);
  assert.equal(items[0].publishedAt, '2026-12-17T06:00:00.000Z');
  assert.equal(stripHtml('<b>a</b> &amp; b'), 'a & b');
  assert.deepEqual(classifyNews('Gold steadies'), ['Ouro']);
});

test('calendário: só USD alto impacto e blackout ±30 min', () => {
  const events = parseCalendar([
    { title: 'CPI m/m', country: 'USD', impact: 'High',
      date: '2026-12-17T13:30:00.000Z', forecast: '0.2%', previous: '0.1%' },
    { title: 'Discurso', country: 'EUR', impact: 'High',
      date: '2026-12-17T13:30:00.000Z' },
    { title: 'Inventários', country: 'USD', impact: 'Low',
      date: '2026-12-17T15:00:00.000Z' },
  ]);
  const at = new Date('2026-12-17T13:10:00.000Z');
  assert.equal(upcomingHighImpactUsd(events, at).length, 1);
  assert.equal(newsBlackout(events, at).blocked, true);
  assert.equal(newsBlackout(events, new Date('2026-12-17T12:00:00.000Z')).blocked, false);
});

test('serviço: fallback por fonte, cache e indisponível sem inventar', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    if (String(url).includes('bad')) throw new Error('down');
    if (String(url).includes('calendar')) {
      return { ok: true, text: async () => JSON.stringify([
        { title: 'FOMC', country: 'USD', impact: 'High',
          date: '2026-12-17T19:00:00.000Z' }]) };
    }
    return { ok: true, text: async () => RSS };
  };
  const svc = createNewsService({
    fetchImpl,
    feeds: [{ source: 'Boa', url: 'https://example.com/rss' },
            { source: 'Má', url: 'https://bad.example/rss' }],
    calendarUrl: 'https://example.com/calendar.json',
  });
  const at = new Date('2026-12-17T08:00:00.000Z');
  const news = await svc.getNews(at);
  assert.equal(news.items.length, 1);
  assert.deepEqual(news.sourcesOk, ['Boa']);
  assert.deepEqual(news.sourcesFailed, ['Má']);
  const callsAfterFirst = calls;
  await svc.getNews(new Date(at.getTime() + 60e3));
  assert.equal(calls, callsAfterFirst, 'cache de 5 min');
  const blackout = await svc.getBlackout(new Date('2026-12-17T18:45:00.000Z'));
  assert.equal(blackout.blocked, true);

  const down = createNewsService({
    fetchImpl: async () => { throw new Error('offline'); },
    feeds: [{ source: 'X', url: 'https://example.com/rss' }],
    calendarUrl: 'https://example.com/calendar.json',
  });
  const empty = await down.getNews(at);
  assert.equal(empty.unavailable, true);
  assert.deepEqual(empty.items, []);
  const noBlackout = await down.getBlackout(at);
  assert.equal(noBlackout.blocked, false);
  assert.equal(noBlackout.unavailable, true);
});

test('server: newsService instanciado antes do VIP e de /api/news', () => {
  const server = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');
  const created = server.indexOf('const newsService=createNewsService()');
  assert.ok(created >= 0, 'newsService tem de ser criado');
  assert.ok(created < server.indexOf('newsService.getBlackout'), 'antes do blackout VIP');
  assert.ok(created < server.indexOf('newsService.getNews()'), 'antes de /api/news');
});

test('calendário: semana seguinte entra, dedupe e stale sem inventar', async () => {
  let fail = false;
  const svc = createNewsService({
    fetchImpl: async (url) => {
      if (fail) throw new Error('429');
      const ev = String(url).includes('nextweek')
        ? [{ title: 'FOMC', country: 'USD', impact: 'High', date: '2026-12-24T19:00:00.000Z' }]
        : [{ title: 'CPI', country: 'USD', impact: 'High', date: '2026-12-17T13:30:00.000Z' },
           { title: 'CPI', country: 'USD', impact: 'High', date: '2026-12-17T13:30:00.000Z' }];
      return { ok: true, text: async () => JSON.stringify(ev) };
    },
    feeds: [{ source: 'X', url: 'https://example.com/rss' }],
  });
  const cal = await svc.getCalendar(new Date('2026-12-17T08:00:00Z'));
  assert.deepEqual(cal.events.map(e => e.title), ['CPI', 'FOMC']);
  fail = true;
  const stale = await svc.getCalendar(new Date('2026-12-17T20:00:00Z'));
  assert.equal(stale.stale, true);
  assert.equal(stale.unavailable, false);
  assert.equal(stale.events.length, 2);
});
