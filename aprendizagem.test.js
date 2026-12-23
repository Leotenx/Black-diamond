import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const start = html.indexOf('id="aprendizagem"');
const end = html.indexOf('id="noticias"', start);
const basic = html.slice(start, end);
const advanced = readFileSync(new URL('./aprendizagem-avancada.html', import.meta.url), 'utf8');
const section = basic + advanced;
const server = readFileSync(new URL('./server.js', import.meta.url), 'utf8');

test('aba Aprendizagem para principiantes está ligada na navegação', () => {
  assert.ok(start > 0 && end > start, 'secção Aprendizagem existe antes de Notícias');
  assert.match(html, /href="#aprendizagem">Aprendizagem</);
  assert.match(section, /começar do zero/);
  assert.match(section, /conta demo/);
});

test('Aprendizagem explica BUY/SELL Entry SL TP e gestão', () => {
  for (const term of ['BUY', 'SELL', 'Entry', 'Stop Loss', 'TP1 / TP2 / TP3', 'Breakeven', 'Spread', 'Confidence score']) {
    assert.match(section, new RegExp(term.replace('/', '\\/')));
  }
  assert.match(section, /Não é percentagem de acerto/);
  assert.match(section, /aviso PAXG/i);
  assert.match(section, /não copies esses níveis diretamente/i);
});

test('Aprendizagem ensina copiar no MetaTrader 5 passo a passo, demo primeiro', () => {
  assert.match(section, /MetaTrader 5 — passo a passo/);
  assert.match(section, /Primeiro em demo/);
  assert.match(section, /Observação do Mercado\/Market Watch/);
  assert.match(section, /Nova Ordem\/New Order/);
  assert.match(section, /volume\/lote pequeno/);
  assert.match(section, /Preenche o Stop Loss/);
  assert.match(section, /Preenche o Take Profit/);
  assert.match(section, /uma só vez/);
  assert.match(section, /Nunca a envies/);
});

test('Aprendizagem cobre risco, erros e FAQ sem promessas', () => {
  assert.match(section, /quanto podes perder/i);
  assert.match(section, /Alavancagem/);
  assert.match(section, /martingale/i);
  assert.match(section, /Erros mais comuns/);
  assert.match(section, /Perguntas frequentes/);
  assert.match(section, /nenhuma operação tem resultado garantido/i);
  assert.doesNotMatch(section, /lucro garantido|ganho certo|sem risco|dinheiro fácil|vai acertar sempre/i);
});

test('Aprendizagem tem diagramas próprios MT5 com BUY/SELL, abertas e histórico', () => {
  assert.ok((section.match(/<svg /g) || []).length >= 3, 'três diagramas SVG inline');
  assert.match(section, /diagrama de aprendizagem/);
  assert.match(section, /não são capturas reais/);
  assert.match(section, /Market Watch/);
  assert.match(section, /Trade = posições ABERTAS/);
  assert.match(section, /Histórico = operações já FECHADAS/);
  assert.match(section, /Negociação\/Trade/);
  assert.match(section, /Nova Ordem\/New Order/);
  assert.match(section, /botão <b class="buy">BUY<\/b> para comprar/);
  assert.match(section, /uma única vez/);
});

test('Aprendizagem explica lotes XAU/BTC, valor por movimento e conversão EUR', () => {
  assert.match(section, /1\.00 lote = 100 onças/);
  assert.match(section, /1\.00 lote = 1 BTC/);
  assert.match(section, /±100 \$/);
  assert.match(section, /distância até ao SL × lote × 100/);
  assert.match(section, /valor em € ≈ valor em \$ ÷ cotação EUR\/USD/);
  assert.match(section, /variam por corretora/);
  assert.match(section, /Especificação\/Specification/);
  assert.match(section, /contract size/);
});

test('Aprendizagem ensina copiar no momento certo e resumo para quem já sabe', () => {
  assert.match(section, /Copiar no momento certo/);
  assert.match(section, /não persigas/);
  assert.match(section, /Cedo demais/);
  assert.match(section, /Tarde demais/);
  assert.match(section, /Resumo rápido para quem já sabe/);
  assert.doesNotMatch(section, /lucro garantido|ganho certo|sem risco|dinheiro fácil/i);
});

test('gate real: básica grátis no HTML, avançada só VIP autenticado no servidor', () => {
  assert.match(basic, /O que é a BLACK DIAMOND/);
  assert.match(basic, /checklist de 30 segundos/);
  assert.match(basic, /Aprendizagem avançada — só VIP/);
  // Conteúdo avançado não pode estar escondido no HTML público.
  for (const marker of ['Lotes: quanto vale', 'Mapa do MetaTrader 5',
    'Copiar no momento certo', '1.00 lote = 100 onças', 'diagrama de aprendizagem']) {
    assert.equal(basic.includes(marker), false, marker + ' vazou para o público');
    assert.equal(advanced.includes(marker), true, marker + ' falta no avançado');
  }
  assert.match(server, /\/api\/aprendizagem-avancada/);
  assert.match(server, /Aprendizagem avançada é só para VIP autenticado/);
  assert.match(server, /u\.role!=='VIP'&&u\.role!=='ADMIN'/);
  assert.match(server, /Cache-Control','no-store'/);
  // Ficheiro avançado não é estático público.
  assert.doesNotMatch(server, /'\/aprendizagem-avancada\.html'/);
});

test('live fixes: anchor header, diagrama móvel e etiquetas anti-sobreposição', () => {
  assert.match(html, /scroll-margin-top:118px/);
  assert.match(html, /scroll-margin-top:168px/);
  assert.match(advanced, /font-size="10">Negociação/);
  assert.match(advanced, /font-size="10">Definições/);
  assert.match(html, /Anti-sobreposição/);
  assert.match(html, /Etiquetas históricas BUY\/SELL/);
  const chart = readFileSync(new URL('./trade-chart.js', import.meta.url), 'utf8');
  assert.match(chart, /placedLabels/);
  assert.match(chart, /ETIQUETAS HISTORICAS DO JOURNAL/);
});
