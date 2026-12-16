// Testes do bot copiador SEM token real e SEM pedidos à Bot API real:
// a página de preview e a Bot API são mocks (fetch injetado), e a base de
// dados é SQLite em memória com a mesma camada q do server.js.
import test from 'node:test';
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import {
  createTelegramCopier, parsePreviewHtml, cleanTelegramHtml,
  normalizeSourceChannel, normalizeTargetChannel, pollSecondsFromEnv,
} from './telegram-copier.js';

const SRC = 'eliteroombyten';

// ---- fixture da página pública https://t.me/s/eliteroombyten ----
const msg = (id, inner) => `
<div class="tgme_widget_message_wrap js-widget_message_wrap">
 <div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="${SRC}/${id}" data-view="1">
  <div class="tgme_widget_message_bubble">
   <div class="tgme_widget_message_author accent_color"><a class="tgme_widget_message_owner_name" href="https://t.me/${SRC}"><span dir="auto">Elite Room</span></a></div>
   ${inner}
   <div class="tgme_widget_message_footer"><span class="tgme_widget_message_views">1.2K</span>
   <a class="tgme_widget_message_date" href="https://t.me/${SRC}/${id}"><time datetime="2026-12-16T10:00:00+00:00">10:00</time></a></div>
  </div>
 </div>
</div>`;
const textDiv = (html) => `<div class="tgme_widget_message_text js-message_text" dir="auto">${html}</div>`;
const photoWrap = (id, url, grouped = false) =>
  `<a class="tgme_widget_message_photo_wrap${grouped ? ' grouped_media_wrap' : ''}" href="https://t.me/${SRC}/${id}" style="width:100%;background-image:url('${url}')"><div class="tgme_widget_message_photo" style="padding-top:75%"></div></a>`;

const postTexto = msg(1, textDiv('<b>XAUUSD BUY</b> 2650<br/>SL 2640 TP 2670'));
const postFoto = msg(2,
  photoWrap(2, 'https://cdn4.telesco.pe/file/foto2.jpg') +
  textDiv('Gráfico do ouro 📈<br/>Segue: <a href="https://t.me/eliteroombyten">https://t.me/eliteroombyten</a> @eliteroombyten'));
const postAlbum = msg(3, `
  <div class="tgme_widget_message_grouped_wrap js-message_grouped_wrap">
   <div class="tgme_widget_message_grouped">
    ${photoWrap(3, 'https://cdn4.telesco.pe/file/album3.jpg', true)}
    ${photoWrap(4, 'https://cdn4.telesco.pe/file/album4.jpg', true)}
   </div>
  </div>` + textDiv('Análise completa 👇'));
const postReencaminhado = msg(5, `
  <div class="tgme_widget_message_forwarded_from"><span class="tgme_widget_message_forwarded_from_name">Forwarded from <a href="https://t.me/outrocanal">Outro Canal</a></span></div>` +
  textDiv('Forwarded from Outro Canal<br/>BTCUSD SELL 97000'));
const paginaHistorico = `<html><body>${postTexto}${postFoto}${postAlbum}${postReencaminhado}</body></html>`;

const postNovoFoto = msg(6,
  photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') +
  textDiv('<b>SELL XAUUSD</b> agora<br/>Canal: https://t.me/eliteroombyten @eliteroombyten<br/>Entra: https://exemplo.com/vip www.exemplo.com<br/>João · Suporte @Joaoten'));
const postNovoAlbum = msg(7, `
  <div class="tgme_widget_message_grouped_wrap js-message_grouped_wrap">
   <div class="tgme_widget_message_grouped">
    ${photoWrap(7, 'https://cdn4.telesco.pe/file/album7.jpg', true)}
    ${photoWrap(8, 'https://cdn4.telesco.pe/file/album8.jpg', true)}
   </div>
  </div>` + textDiv('Dois gráficos, uma ideia'));
const postNovoReencaminhado = msg(9, `
  <div class="tgme_widget_message_forwarded_from"><span class="tgme_widget_message_forwarded_from_name">Forwarded from <a href="https://t.me/outrocanal">Outro Canal</a></span></div>` +
  textDiv('Forwarded from Outro Canal<br/><i>BTCUSD</i> a subir'));
const paginaComNovos = `<html><body>${postTexto}${postFoto}${postAlbum}${postReencaminhado}${postNovoFoto}${postNovoAlbum}${postNovoReencaminhado}</body></html>`;

// ---- mocks ----
function makeQ() {
  const db = new DatabaseSync(':memory:');
  return async (sql, params = []) => {
    const st = db.prepare(sql);
    return /^\s*select/i.test(sql) ? st.all(...params) : (st.run(...params), []);
  };
}
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
function makeFetch(getPagina, botResponder, mediaResponder) {
  const calls = [];
  const downloads = [];
  const fetchImpl = async (url, opts = {}) => {
    if (String(url).includes('/bot')) {
      const method = String(url).split('/').pop();
      let payload;
      if (opts.body instanceof FormData) {
        // upload multipart: normalizar para inspecionar nos testes
        payload = { multipart: true, files: {} };
        for (const [k, v] of opts.body.entries()) {
          if (v && typeof v === 'object' && 'size' in v) {
            payload.files[k] = { name: v.name, size: v.size, type: v.type };
            payload[k] = `upload:${v.name}`;
          } else payload[k] = v;
        }
        if (payload.media) payload.media = JSON.parse(payload.media);
      } else {
        payload = JSON.parse(opts.body);
      }
      calls.push({ method, payload });
      const r = botResponder ? botResponder(method, payload, calls.length) : null;
      if (r) return r;
      return { ok: true, status: 200, headers: { get: () => null },
               json: async () => ({ ok: true, result: { message_id: calls.length } }),
               text: async () => '' };
    }
    if (String(url).includes('telesco.pe')) {
      downloads.push(String(url));
      if (mediaResponder) {
        const r = mediaResponder(String(url));
        if (r) return r;
      }
      return { ok: true, status: 200,
               headers: { get: (h) => h.toLowerCase() === 'content-type'
                 ? 'image/jpeg' : String(JPEG_BYTES.length) },
               arrayBuffer: async () => JPEG_BYTES.buffer.slice(
                 JPEG_BYTES.byteOffset, JPEG_BYTES.byteOffset + JPEG_BYTES.length),
               json: async () => ({}), text: async () => '' };
    }
    return { ok: true, status: 200, headers: { get: () => null },
             json: async () => ({}), text: async () => getPagina() };
  };
  return { fetchImpl, calls, downloads };
}
const silent = { log() {}, error() {} };
function makeCopier({ pagina, botResponder, mediaResponder, sleeps } = {}) {
  let paginaAtual = pagina;
  const { fetchImpl, calls, downloads } =
    makeFetch(() => paginaAtual, botResponder, mediaResponder);
  const copier = createTelegramCopier({
    q: makeQ(), fetchImpl, logger: silent, sendDelayMs: 0,
    token: 'TOKEN-DE-TESTE-NAO-REAL',
    source: 'eliteroombyten', target: '@Tenxinvestpublic',
    sleep: async (ms) => { sleeps?.push(ms); },
  });
  return { copier, calls, downloads, setPagina: (p) => { paginaAtual = p; } };
}

test('parser: texto, foto+legenda, álbum agrupado e reencaminhado', () => {
  const posts = parsePreviewHtml(paginaHistorico, SRC);
  assert.deepEqual(posts.map((p) => p.postId),
    ['eliteroombyten/1', 'eliteroombyten/2', 'eliteroombyten/3', 'eliteroombyten/5']);
  assert.match(posts[0].textHtml, /<b>XAUUSD BUY<\/b>/);
  assert.equal(posts[1].media.length, 1);
  assert.equal(posts[1].media[0].type, 'photo');
  assert.ok(!posts[1].textHtml.includes('eliteroombyten'), 'link/menção da origem removidos');
  assert.equal(posts[2].media.length, 2, 'álbum com 2 fotos');
  assert.deepEqual(posts[2].groupedPostIds, ['eliteroombyten/4']);
  assert.equal(posts[3].forwarded, true);
  assert.ok(!/Forwarded from/i.test(posts[3].textHtml));
  assert.match(posts[3].textHtml, /BTCUSD SELL 97000/);
});

test('limpeza remove a origem e os links, mantém o resto', () => {
  const out = cleanTelegramHtml(
    'Olá @eliteroombyten vê https://t.me/eliteroombyten/42 e fala com @leotenx', SRC);
  assert.ok(!out.includes('eliteroombyten'));
  assert.ok(!/https?:|t\.me/i.test(out), 'sem links');
  assert.ok(out.includes('@leotenx'));
  assert.equal(normalizeSourceChannel('https://t.me/eliteroombyten'), 'eliteroombyten');
  assert.equal(normalizeTargetChannel('Tenxinvestpublic'), '@Tenxinvestpublic');
  assert.equal(pollSecondsFromEnv('5'), 30, 'mínimo 30s');
  assert.equal(pollSecondsFromEnv(undefined), 60);
});

test('@joaoten passa a @leotenx: maiúsculas e palavra inteira; links saem', () => {
  const out = cleanTelegramHtml(
    'Fala com @joaoten, @Joaoten ou @JOAOTEN. Link: https://t.me/joaoten ' +
    'e <a href="https://t.me/Joaoten">@joaoten</a>. ' +
    'Não mexer: @joaotenx nem joaoten sem @. Origem: @eliteroombyten', SRC);
  assert.ok(!/@joaoten\b/i.test(out), 'nenhuma menção a @joaoten sobra');
  assert.equal((out.match(/@leotenx\b/g) || []).length, 4, 'três menções + texto do link');
  assert.ok(!/https?:|t\.me|telegram\.me|<a\b|href=/i.test(out),
    'links t.me/joaoten e href removidos, fica só a menção @leotenx');
  assert.ok(out.includes('@joaotenx'), 'palavra maior não é substituída');
  assert.ok(out.includes('joaoten sem @'), 'sem @ não é substituído');
  assert.ok(!out.includes('eliteroombyten'), 'origem continua a ser removida');
  // o @leotenx substituído sobrevive à limpeza da origem
  assert.equal(cleanTelegramHtml('@joaoten @eliteroombyten', SRC), '@leotenx');
});

test('João passa a Leo: capitalização e palavra inteira', () => {
  const out = cleanTelegramHtml(
    '<b>João</b> disse ao joão e ao JOÃO: fala com @joaoten. ' +
    'Não mexer: Joãozinho, SãoJoão nem Joao sem til. ' +
    '<a href="https://exemplo.com/João">João</a> https://exemplo.com/João', SRC);
  assert.equal(out,
    '<b>Leo</b> disse ao leo e ao LEO: fala com @leotenx. ' +
    'Não mexer: Joãozinho, SãoJoão nem Joao sem til. Leo');
  assert.ok(!/https?:|exemplo\.com|<a\b|href=/i.test(out),
    'links continuam removidos, incluindo URLs com João');
});

test('remove todos os links: http(s), www, t.me, telegram.me e âncoras', () => {
  const out = cleanTelegramHtml(
    '<b>Sinal</b> vê https://exemplo.com/x?y=1 e http://foo.pt/a, ' +
    'www.exemplo.com/promo, t.me/algumcanal, telegram.me/outro, ' +
    'https://t.me/leotenx e exemplo.com/vip, fala com @joaoten\n\n\n' +
    '<a href="https://exemplo.org">Texto do botão</a> e ' +
    '<a href="https://t.me/joaoten">@joaoten</a>\n' +
    'Link: (https://exemplo.com).', SRC);
  assert.ok(!/https?:|www\.|t\.me|telegram\.me|exemplo\.(com|org|pt)|<a\b|href=/i.test(out),
    'nenhum URL nem âncora sobra');
  assert.match(out, /<b>Sinal<\/b>/, 'formatação preservada');
  assert.ok(out.includes('Texto do botão'), 'texto descritivo do link fica, sem link');
  assert.equal((out.match(/@leotenx\b/g) || []).length, 2, 'menções ficam');
  assert.ok(!/\n{3,}/.test(out), 'sem linhas vazias a mais');
  assert.ok(!/[ \t]{2,}/.test(out), 'sem espaços duplos');
  // linha só com link desaparece sem deixar buraco
  assert.equal(
    cleanTelegramHtml('Foto 👇\nhttps://exemplo.com/x\n\nTexto @joaoten', SRC),
    'Foto 👇\n\nTexto @leotenx');
  // parênteses e pontuação da frase ficam limpos
  assert.equal(
    cleanTelegramHtml('Vê (https://exemplo.com/x). Depois @joaoten', SRC),
    'Vê. Depois @leotenx');
  // email não é partido
  assert.equal(
    cleanTelegramHtml('Email: suporte@exemplo.com', SRC),
    'Email: suporte@exemplo.com');
});

test('primeira ativação não copia histórico; posts novos copiam uma vez só', async () => {
  const { copier, calls, setPagina } = makeCopier({ pagina: paginaHistorico });

  const r1 = await copier.runOnce();
  assert.equal(r1.firstActivation, true);
  assert.equal(calls.length, 0, 'histórico não é republicado');

  setPagina(paginaComNovos);
  const r2 = await copier.runOnce();
  assert.equal(r2.copied, 3);
  assert.deepEqual(calls.map((c) => c.method),
    ['sendPhoto', 'sendMediaGroup', 'sendMessage']);

  // foto: descarregada do telesco.pe e enviada por upload (o Telegram
  // recusa buscar esse URL), legenda limpa, negrito preservado
  assert.equal(calls[0].payload.chat_id, '@Tenxinvestpublic');
  assert.equal(calls[0].payload.multipart, true, 'foto vai por upload, não por URL');
  assert.equal(calls[0].payload.files.photo.name, 'foto6.jpg');
  assert.equal(calls[0].payload.files.photo.size, JPEG_BYTES.length);
  assert.equal(calls[0].payload.files.photo.type, 'image/jpeg');
  assert.match(calls[0].payload.caption, /<b>SELL XAUUSD<\/b>/);
  assert.ok(!calls[0].payload.caption.includes('eliteroombyten'));
  assert.ok(!/https?:|www\.|t\.me|exemplo\.com/i.test(calls[0].payload.caption),
    'legenda sem links nenhuns (a foto vai como foto, não como link)');
  assert.ok(calls[0].payload.caption.includes('@leotenx'), '@Joaoten substituído por @leotenx');
  assert.ok(calls[0].payload.caption.includes('Leo · Suporte'),
    'João na legenda da foto substituído por Leo');
  assert.ok(!/joaoten|João/i.test(calls[0].payload.caption));

  // álbum: sendMediaGroup por upload (attach://) com 2 fotos e legenda na primeira
  assert.equal(calls[1].payload.multipart, true, 'álbum vai por upload');
  assert.equal(calls[1].payload.media.length, 2);
  assert.deepEqual(calls[1].payload.media.map((m) => m.media),
    ['attach://file0', 'attach://file1']);
  assert.equal(calls[1].payload.files.file0.name, 'album7.jpg');
  assert.equal(calls[1].payload.files.file1.name, 'album8.jpg');
  assert.equal(calls[1].payload.media[0].caption, 'Dois gráficos, uma ideia');
  assert.equal(calls[1].payload.media[1].caption, undefined);

  // reencaminhado: sem "Forwarded from"
  assert.ok(!/Forwarded from/i.test(calls[2].payload.text));
  assert.match(calls[2].payload.text, /BTCUSD/);

  const r3 = await copier.runOnce();
  assert.equal(r3.copied, 0);
  assert.equal(calls.length, 3, 'segundo ciclo não duplica');
});

test('429 retry_after é respeitado e só marca copiado após sucesso', async () => {
  const sleeps = [];
  let tentativas = 0;
  const botResponder = () => {
    tentativas++;
    if (tentativas === 1) {
      return { ok: false, status: 429, headers: { get: () => null },
               json: async () => ({ ok: false, error_code: 429,
                 description: 'Too Many Requests',
                 parameters: { retry_after: 7 } }),
               text: async () => '' };
    }
    return null; // sucesso a seguir
  };
  const { copier, calls, setPagina } = makeCopier(
    { pagina: paginaHistorico, botResponder, sleeps });
  await copier.runOnce(); // primeira ativação
  setPagina(paginaHistorico.replace('</body>',
    msg(6, textDiv('Sinal novo')) + '</body>'));
  const r = await copier.runOnce();
  assert.equal(r.copied, 1);
  assert.deepEqual(sleeps, [7000], 'esperou o retry_after');
  assert.equal(calls.length, 2);
  const r2 = await copier.runOnce();
  assert.equal(r2.copied, 0, 'não duplica depois do sucesso');
});

test('álbum recusado cai para fotos individuais sem duplicar', async () => {
  const botResponder = (method) => method === 'sendMediaGroup'
    ? { ok: false, status: 400, headers: { get: () => null },
        json: async () => ({ ok: false, error_code: 400,
          description: 'Bad Request: failed to get HTTP URL content' }),
        text: async () => '' }
    : null;
  const { copier, calls, setPagina } = makeCopier({ pagina: paginaHistorico, botResponder });
  await copier.runOnce();
  setPagina(paginaComNovos);
  const r = await copier.runOnce();
  assert.equal(r.copied, 3);
  assert.deepEqual(calls.map((c) => c.method),
    ['sendPhoto', 'sendMediaGroup', 'sendPhoto', 'sendPhoto', 'sendMessage']);
  assert.equal(calls[2].payload.caption, 'Dois gráficos, uma ideia');
});

test('regressão: URL do telesco.pe recusado, foto vai por upload', async () => {
  // a Bot API real recusa buscar o URL do CDN; o upload tem de resultar
  const botResponder = (method, payload) =>
    (method === 'sendPhoto' || method === 'sendMediaGroup') && !payload.multipart
      ? { ok: false, status: 400, headers: { get: () => null },
          json: async () => ({ ok: false, error_code: 400,
            description: 'Bad Request: failed to get HTTP URL content' }),
          text: async () => '' }
      : null;
  const { copier, calls, downloads, setPagina } =
    makeCopier({ pagina: paginaHistorico, botResponder });
  await copier.runOnce();
  setPagina(paginaComNovos);
  const r = await copier.runOnce();
  assert.equal(r.copied, 3);
  assert.deepEqual(calls.map((c) => c.method),
    ['sendPhoto', 'sendMediaGroup', 'sendMessage']);
  assert.ok(calls[0].payload.multipart && calls[1].payload.multipart,
    'foto e álbum por upload, sem tentar o URL recusado');
  assert.equal(downloads.length, 3, 'as 3 fotos foram descarregadas');
});

test('foto impossível nunca vira link', async () => {
  const recusar = { ok: false, status: 400, headers: { get: () => null },
    json: async () => ({ ok: false, error_code: 400,
      description: 'Bad Request: failed to get HTTP URL content' }),
    text: async () => '' };
  const botResponder = (method) =>
    (method === 'sendPhoto' || method === 'sendDocument') ? recusar : null;

  // com legenda: upload e URL recusados -> envia só o texto (sem links)
  const a = makeCopier({ pagina: paginaHistorico, botResponder });
  await a.copier.runOnce();
  a.setPagina(paginaHistorico.replace('</body>',
    msg(6, photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') +
      textDiv('Sinal novo https://exemplo.com/vip')) + '</body>'));
  const ra = await a.copier.runOnce();
  assert.equal(ra.copied, 1);
  assert.deepEqual(a.calls.map((c) => c.method),
    ['sendPhoto', 'sendDocument', 'sendPhoto', 'sendMessage']);
  assert.equal(a.calls[3].payload.text, 'Sinal novo');
  assert.ok(!/https?:|telesco|exemplo\.com/i.test(a.calls[3].payload.text),
    'sem link do ficheiro nem da legenda');

  // sem legenda: salta o post, não publica link nenhum
  const b = makeCopier({ pagina: paginaHistorico, botResponder });
  await b.copier.runOnce();
  b.setPagina(paginaHistorico.replace('</body>',
    msg(6, photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg')) + '</body>'));
  const rb = await b.copier.runOnce();
  assert.equal(rb.copied, 0);
  assert.equal(rb.skipped, 1);
  assert.ok(!b.calls.some((c) => c.method === 'sendMessage'),
    'nenhuma mensagem com link foi enviada');

  // download falha E URL recusado: idem, só o texto sem links
  const c = makeCopier({
    pagina: paginaHistorico, botResponder,
    mediaResponder: () => ({ ok: false, status: 404,
      headers: { get: () => null }, text: async () => '' }),
  });
  await c.copier.runOnce();
  c.setPagina(paginaHistorico.replace('</body>',
    msg(6, photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') +
      textDiv('Sinal novo')) + '</body>'));
  const rc = await c.copier.runOnce();
  assert.equal(rc.copied, 1);
  assert.deepEqual(c.calls.map((x) => x.method), ['sendPhoto', 'sendMessage']);
  assert.equal(c.calls[1].payload.text, 'Sinal novo');
});

test('foto reencaminhada: foto+texto juntos na mesma mensagem, João→Leo', async () => {
  const { copier, calls, setPagina } = makeCopier({ pagina: paginaHistorico });
  await copier.runOnce();
  setPagina(paginaHistorico.replace('</body>',
    msg(6, `
      <div class="tgme_widget_message_forwarded_from"><span class="tgme_widget_message_forwarded_from_name">Forwarded from <a href="https://t.me/rashid">Rashid</a></span></div>` +
      photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') +
      textDiv('BOOOOOOOOOMM 💙🔥<br/>Obrigado João @joaoten https://t.me/rashid')) +
    '</body>'));
  const r = await copier.runOnce();
  assert.equal(r.copied, 1);
  assert.equal(calls.length, 1, 'uma só mensagem: foto com legenda, nada separado');
  assert.equal(calls[0].method, 'sendPhoto');
  assert.equal(calls[0].payload.multipart, true);
  assert.equal(calls[0].payload.files.photo.name, 'foto6.jpg');
  assert.match(calls[0].payload.caption, /BOOOOOOOOOMM/);
  assert.ok(calls[0].payload.caption.includes('Obrigado Leo @leotenx'));
  assert.ok(!/Forwarded from|Rashid|João|joaoten|https?:|t\.me/i.test(calls[0].payload.caption),
    'sem origem do reencaminhamento, sem João, sem links');
});

test('legenda longa não separa foto e texto desnecessariamente', async () => {
  // HTML >1024 mas texto <=1024: continua tudo na legenda da foto
  const a = makeCopier({ pagina: paginaHistorico });
  await a.copier.runOnce();
  const cheio = Array.from({ length: 50 }, (_, i) => `<b>linha ${i} do sinal</b>`).join('<br/>');
  a.setPagina(paginaHistorico.replace('</body>',
    msg(6, photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') + textDiv(cheio)) +
    '</body>'));
  await a.copier.runOnce();
  assert.equal(a.calls.length, 1, 'foto+legenda numa mensagem só');
  assert.equal(a.calls[0].method, 'sendPhoto');
  assert.ok(a.calls[0].payload.caption.length <= 1024);
  assert.match(a.calls[0].payload.caption, /linha 49 do sinal/);

  // texto >1024: legenda leva o máximo e só o resto vai a seguir
  const b = makeCopier({ pagina: paginaHistorico });
  await b.copier.runOnce();
  const longo = 'palavra '.repeat(200).trim(); // ~1600 caracteres
  b.setPagina(paginaHistorico.replace('</body>',
    msg(6, photoWrap(6, 'https://cdn4.telesco.pe/file/foto6.jpg') +
      textDiv(longo)) + '</body>'));
  await b.copier.runOnce();
  assert.deepEqual(b.calls.map((c) => c.method), ['sendPhoto', 'sendMessage']);
  assert.ok(b.calls[0].payload.caption.length <= 1024, 'legenda dentro do limite');
  assert.ok(b.calls[0].payload.caption.startsWith('palavra'));
  assert.ok(b.calls[1].payload.text.startsWith('palavra'), 'resto sem duplicar o início');
});

test('sem token fica desligado e não faz pedidos', async () => {
  let pedidos = 0;
  const copier = createTelegramCopier({
    q: makeQ(), logger: silent, token: '',
    fetchImpl: async () => { pedidos++; throw new Error('não devia chamar'); },
  });
  assert.equal(copier.enabled, false);
  copier.start();
  const r = await copier.runOnce();
  assert.equal(r.enabled, false);
  assert.equal(pedidos, 0);
  copier.stop();
});
