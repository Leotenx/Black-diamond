# 💎 BLACK DIAMOND 5.0 — NOT EVERYONE GETS ACCESS

Plataforma de sinais XAU/USD e BTC/USD. FREE: 2 sinais/dia. VIP vitalício: 160 € (entrada única: 1. mensagem a @leotenx no Telegram, 2. enviar 160 € conforme as instruções dele, 3. acesso VIP após confirmação), VIP por padrão confirmado (sem filtro de qualidade) (tentativas nos dois ativos nas janelas diurnas; operações por padrão confirmado (máx. 2 abertas, 1 por ativo); até 15 sinais/dia é teto, não promessa, sem garantia de quantidade, TP3 nem de lucro) (BTC 24h; ouro 08:00–22:00 em dias úteis; timeframes 30m, 1h e 4h (sem 15m)).
Suporte Telegram: @leotenx · Telegram FREE: https://t.me/Tenxinvestpublic

## Stack (e porquê)
- **Node.js puro (≥22.5), sem dependências** — nada para instalar, arranca em qualquer alojamento grátis.
- **Neon Postgres grátis** (com `DATABASE_URL`) — contas, sessões, pedidos VIP e desbloqueios guardados para sempre, mesmo que o Render adormeça/reinicie. Acedido por SQL-over-HTTP com `fetch`, sem drivers para instalar. Sem `DATABASE_URL`, usa **SQLite local** (`node:sqlite`) só para testes.
- **Frontend** HTML/CSS/JS numa página, com PWA (adicionar ao ecrã principal).
- **Dados de mercado**: fontes públicas gratuitas (ouro primário OKX pública XAU-USDT-SWAP, sem chave; PAXG Binance/Kraken só fallback com aviso de que os níveis podem diferir ~20–25 do XAUUSD da corretora; BTC Binance/Kraken). Se a fonte falhar, o sinal aparece **indisponível** — nunca há preços inventados nem modo DEMO.
- **Segurança**: passwords com hash scrypt, sessões com cookie HttpOnly, limites FREE/VIP impostos no servidor, VIP só com ativação manual do admin.

> Nota: Vercel/Netlify grátis são ótimos para sites estáticos, mas não guardam base de dados SQLite de forma permanente. Para este projeto (login + limites), o **Render grátis** é a opção simples e dá domínio grátis `black-diamond.onrender.com`. Alternativas: Railway, Fly.io.

## Pôr online grátis (Render) — passo a passo
1. Cria conta grátis em https://render.com (pode ser com o teu e-mail ou GitHub).
2. Põe este projeto no GitHub (conta grátis em https://github.com → New repository → upload dos ficheiros, **sem** `data.db` nem `.env`).
3. No Render: **New → Web Service** → liga o repositório do GitHub.
4. Build Command: `echo ok` · Start Command: `npm start` · Plano: **Free**.
5. Em **Environment**, adiciona: `ADMIN_EMAIL=Yakusaladeira6@hotmail.com` e `TIMEZONE=Europe/Lisbon`.
6. **Create Web Service**. No fim ficas com o domínio grátis, ex.: `https://black-diamond.onrender.com`.
7. Abre o site e **regista-te com Yakusaladeira6@hotmail.com** — essa conta nasce como ADMINISTRATOR e vê o painel Admin.
8. Partilha o link com quem quiseres. No telemóvel: menu do browser → **Adicionar ao ecrã principal**.

⚠️ No plano grátis do Render, o site “adormece” sem visitas (demora ~1 min a acordar). Com `DATABASE_URL` do Neon, as contas **não** se apagam ao adormecer/reiniciar — só tens de criar o admin uma vez. Guia completo: `GUIA-CONTAS-PARA-SEMPRE.md`.

## Correr no teu computador
```bash
cd black-diamond
npm start        # http://localhost:3000
npm test         # testes do motor, bot copiador e canal VIP (sem token real)
```

## Variáveis de ambiente
Ver `.env.example`. Nunca ponhas tokens/chaves no código nem no GitHub.

## Bot copiador Telegram (opcional)
O `telegram-copier.js` republica automaticamente os posts **novos** do canal
público de origem (`t.me/eliteroombyten`, com autorização do dono) no canal
`t.me/Tenxinvestpublic`, como mensagens novas do bot `@BLACKDIAMONDSSINAISBOTBOT`
(sem “reencaminhado de” e **sem links nenhuns** — URLs `http(s)://`,
`www.…`, `t.me/…` e `telegram.me/…` são removidos do texto/legenda;
fica só foto e texto).
Menções a `@joaoten` nas mensagens copiadas são substituídas por `@leotenx`
(case-insensitive, palavra inteira; a menção fica, links `t.me/joaoten`
ou `t.me/leotenx` saem como os outros). O nome “João” no texto/legenda
também passa a “Leo” como palavra inteira, preservando a capitalização
(João→Leo, joão→leo, JOÃO→LEO).

- Corre **dentro do mesmo serviço Render** (sem worker separado), a verificar a
  página pública `https://t.me/s/eliteroombyten` a cada 60s
  (`TELEGRAM_POLL_SECONDS`, mínimo 30s).
- Só arranca se `TELEGRAM_BOT_TOKEN` estiver definido no **Render →
  Environment**. O token nunca vai no código, no GitHub nem no chat. Sem token,
  o bot fica desligado e o site funciona exatamente igual.
- O bot tem de ser **admin com permissão de publicar** no canal de destino.
- Deduplicação na tabela `telegram_copied` da mesma base de dados (Neon/SQLite):
  cada post é copiado uma vez só, mesmo após reinícios. Na **primeira ativação
  o histórico não é copiado** — os posts visíveis são marcados como vistos e só
  os novos a partir daí são republicados.
- Copia texto (com negrito/itálico, sem links), fotos com legenda, álbuns
  (`sendMediaGroup`) e vídeos/documentos/áudio quando a página pública expõe
  URL direta. A média é **descarregada e enviada por upload multipart**
  (a Bot API recusa buscar pelo URL as fotos do CDN `telesco.pe` — era por
  isso que chegava só o texto); o URL só é tentado se o download falhar, e
  o link do ficheiro nunca é publicado. Erros de rede/API não derrubam o site; tenta outra vez no ciclo
  seguinte, respeitando o `retry_after` do Telegram (429).
- Configuração: `TELEGRAM_SOURCE_CHANNEL` (default `eliteroombyten`),
  `TELEGRAM_TARGET_CHANNEL` (default `@Tenxinvestpublic`),
  `TELEGRAM_POLL_SECONDS` (default `60`). Ver `.env.example`.
- Guia passo a passo: `GUIA-BOT-COPIADOR.md`.

⚠️ **Limites honestos:**
- No Render grátis o serviço **adormece após ~15 min sem visitas** e o bot para
  de verificar até alguém abrir o site. Ao acordar, copia as mensagens novas
  que apareceram entretanto, sem duplicar (se forem muitíssimas, recua algumas
  páginas do preview para as apanhar).
- Vídeos/documentos grandes ou protegidos (sem URL direta na página pública),
  stickers e sondagens podem não copiar — nesses casos copia o texto, se houver.
- Edições e apagamentos no canal de origem **não** são refletidos no destino.
- Só copia enquanto o canal de origem for público e o bot for admin no destino.

## Como funciona o VIP
1. A pessoa manda mensagem a **@leotenx** no Telegram.
2. Envia **160 €** de entrada vitalício conforme as tuas instruções.
3. Confirmas e, no painel Admin, clicas **Ativar VIP** — acesso VIP (até 15 sinais/dia, vitalício, no site e no canal Telegram).

## Canal VIP privado no Telegram (opcional)
Com `TELEGRAM_BOT_TOKEN` + `TELEGRAM_VIP_CHANNEL_ID` (ID `-100...` do canal
privado) no Render, o `telegram-vip.js`:
- gera um **convite único** (`createChatInviteLink`, `member_limit=1`, 7 dias)
  quando o admin aceita um VIP — mostrado no painel Admin e no dashboard do
  cliente; sem aceitação, nenhum link. Despromover revoga o convite por usar.
- publica **até 15 sinais VIP/dia no total** no canal privado
  (tentativas de hora a hora 24h Europe/Lisbon, janela de retry de
  55 min: nas janelas diurnas tenta **os dois ativos**; **BTC decorre
  24h** — também 23:00–07:00 e fim de semana — e o **ouro só
  08:00–22:00 em dias úteis** com o mercado aberto; com o ouro
  fechado só tenta BTC), gerados
  pelo mesmo motor/fontes reais do site, com Entry/SL/TP1-TP3/razões e
  aviso de risco, **VIP por padrão confirmado (sem filtro de qualidade)**: tentativas nos dois ativos nas janelas
  diurnas e operações por padrão confirmado (máx. 2 abertas, 1 por ativo)
  (até 15/dia é teto, não promessa; sem garantia de TP3 nem de lucro).
  Só abre com confiança ≥ 68 coerente com o score, |score| ≥ 18,
  checklist 5.0 pelo menos 4/6 a favor e no máximo 1 contra,
  confluência 3/4 E estrutura a favor, tendência EMA50/MACD e timeframe maior alinhados, gatilho de vela fechada, estrutura não contra e travas
  de segurança — RSI de entrada cedo (BUY 35–68, SELL 32–65),
  preço esticado da EMA21 (>2,0× ATR retém — entrada tardia), resistência/suporte colado
  (<0,35× ATR), timeframe maior contra forte (|score| ≥40 trava;
  contra fraco só com confiança ≥75), blackout USD de alto impacto,
  dados desatualizados/inválidos, exposição/cooldown/limite diário.
  FVG/order block, regime e
  volume/MFI/Stochastic/Bollinger/Supertrend/divergência/volatilidade
  continuam no score e nas razões, sem vetar sozinhos; a vela de
  confirmação só veta nos casos de rompimento fraco/padrão contra/
  doji de exaustão acima. Não duplica a
  mesma operação ativa ativo+timeframe+direção nem abre oposta no
  mesmo ativo+timeframe em <4h; exposição máxima 2 abertas / 2 mesma
  direção / 5 por ativo. Nas janelas diurnas tenta os dois ativos,
  cada um com rotação própria só **30m, 1h e 4h** (sem 15m; ouro
  30m→1h→4h, BTC 1h→4h→30m); à noite só BTC (5× 30m, 3× 1h, 1× 4h).
  Limite de 15 publicados/dia é teto. Os fracos óbvios ficam retidos sem reclamar o
  horário — tenta outra vez dentro da janela de 55 min. Sem garantia
  de quantidade nem de resultado positivo. O confidence score real do
  motor vai na mensagem (nunca alterado).
  Fonte indisponível = não publica
  (nunca inventa). Deduplicação persistente (`telegram_vip_posts`) e convites
  em `vip_invites`, na mesma BD Neon/SQLite.
- **avisos TP1/TP2/TP3/SL**: cada operação publicada fica guardada
  (`telegram_vip_trades`, com o `message_id`) e o preço real é vigiado a cada
  60s (`TELEGRAM_VIP_MONITOR_SECONDS`, mesmas fontes do site). Ao tocar cada
  TP avisa uma única vez, em reply à operação; TP3/SL fecham com
  "⏳ À espera do próximo sinal". Estado persistente (reinícios não duplicam),
  fonte indisponível não dispara, ouro fechado ao fim de semana não dispara
  (BTC 24/7). Sem promessas de lucro; aviso de risco na abertura.
- **foto do gráfico real** (`trade-chart.js`, PNG desenhado no servidor sem
  dependências): sempre na abertura e depois de qualquer fecho (TP3, SL,
  breakeven ou stop protegido) de cada operação,
  o bot manda no canal privado a imagem das velas verdes/vermelhas reais da
  mesma fonte pública, no estilo da referência do Leomonde (23/12/2026):
  zonas reais de oferta/procura (base+impulso), linha de tendência por
  swings reais, faixa Entry Short/Long, StopLoss além da zona, Target
  (TP3) a verde-azulado e extensões Fibonacci 0.786/1/1.272/1.414 só
  quando há impulso real qualificado na direção e o nível está na
  janela visível (sem impulso, nenhum nível inventado), linhas
  TP1/TP2 com preços, momento da entrada e legenda com
  o resultado e aviso de risco — para explicar de onde veio o resultado.
  Foto limpa (23/12): velas por cima de tudo, zonas/faixas quase
  transparentes atrás, sem caixa Entry Long/Short no meio nem caixas de
  texto sobre o gráfico — rótulos pequenos nas bordas e preços só na
  margem direita.
  A foto do fecho leva uma seta bem visível a dizer **COMPLETO**, a apontar
  para o ponto de fecho real. Depois dela sai sempre a imagem final
  **OPERAÇÃO ENCERRADA** (preto/roxo/dourado) a explicar se ganhámos ou
  não: ativo/timeframe/direção, Entry, preço de fecho real, TP
  atingidos e resultado em R do journal (ganhámos só com R>0, perdemos
  com R<0, breakeven com R~0; sem lucro em euros inventado), uma única
  vez por fecho TP3/SL/breakeven/stop protegido, com retry se o envio
  falhar.
  A foto do fecho é reclamada na BD (`chart_sent`) antes de enviar, por isso
  reinícios não duplicam; se a fonte de velas falhar no fecho, tenta outra
  vez no ciclo seguinte (nunca gráfico inventado). `TELEGRAM_VIP_CHART=0`
  desliga só as fotos.
- **Stop Loss mais longe** (`indicators.js`): distância do SL = **1,6× ATR**
  (antes 1,2×, +33%), com chão mínimo de 0,13% do preço e teto de
  segurança de 2% do preço. TP1/TP2/TP3 derivam da mesma distância
  (risco/recompensa **1:1 / 1:2 / 1:3**), por isso os alvos também ficam
  mais longe. ⚠️ Aviso honesto: SL mais longe dá mais espaço ao ruído
  normal (menos SL por entrada cedo), mas **a perda é maior quando o SL
  bate** e os TPs demoram mais / podem não chegar. Não garante acertos.
- o canal público continua só com FREE (copiador); os VIP nunca vão lá.
- sem o ID do canal, fica desligado sem partir o site. O bot tem de ser admin
  do canal privado com publicar + convidar utilizadores.
- `TELEGRAM_VIP_PUBLISH=0` desliga só a publicação automática (convites ficam).
- Guia passo a passo: `GUIA-CANAL-VIP.md`.

⚠️ Render grátis adormece sem visitas: um sinal pode atrasar dentro da janela
de 55 min ou falhar esse horário, e um aviso TP/SL pode atrasar até o site
acordar — nunca duplica nem inventa preços. O ouro usa OKX pública XAU-USDT-SWAP (alinhado com o spot); se cair
para PAXG, mensagem/site/foto avisam diferença possível de ~20–25
face ao XAUUSD da corretora.

## Aviso de risco
BLACK DIAMOND provides market analysis and educational trading information. Trading financial instruments involves substantial risk and may result in the loss of capital. All trading decisions are made at the user’s own responsibility. Past performance does not guarantee future results. BLACK DIAMOND does not guarantee profits or trading success.

## Versão FLAT (upload pelo telemóvel)
Todos os ficheiros ficam na raiz do repositório, sem pastas public/, src/ ou test/. Start: `node server.js`. No GitHub, seleciona todos os ficheiros desta pasta e faz Commit changes; no Render, New Web Service, plano Free, start `node server.js`.

## BLACK DIAMOND 5.0 — checklist profissional (17 dez 2026)

Motor de análise por **confluência ponderada/checklist**, não empilhar
indicadores redundantes nem exigir todos de acordo (isso mata sinais e
cria overfitting). Categorias: tendência, momentum, volatilidade,
volume, níveis e estrutura.

- **Tendência:** EMA 9/21/50, ADX/+DI/-DI (Wilder), Supertrend.
- **Momentum:** RSI (entrada cedo VIP: compra 35–68, venda 32–65), MACD, Stochastic, CCI,
  divergência RSI, padrões engulfing/pin bar/doji.
- **Volatilidade:** ATR (SL 1,6×ATR, TP 1:1/1:2/1:3), Bollinger,
  Keltner, squeeze, percentil de volatilidade, regime
  tendência forte/tendência/transição/lateral.
- **Volume (só se a fonte o der de forma fiável):** volume relativo,
  OBV, MFI, VWAP da sessão UTC. Sem volume fiável fica neutro. O volume
  do ouro nunca veta um sinal VIP — só bónus/malus no
  score/checklist; volume/MFI também já não vetam no BTC (calibração
  entrada cedo máx. 2 abertas, 18/12/2026).
- **Níveis/estrutura:** suporte/resistência de swings, pivots clássicos
  do dia anterior, Donchian 20, Fibonacci (zona dourada 38,2–61,8%),
  HH/HL/LH/LL, BOS, CHoCH, liquidity sweep, FVG, order block.
  **Smart Money/ICT (20/12/2026, foto Institutional Trader):** BOS/CHoCH
  por fecho além de swing com displacement; liquidity sweep/grab em
  swing, máximos/mínimos iguais e linha de tendência (trendline
  liquidity: pavio além + fecho de volta); FVG e order block como
  zonas com limites e estado (unfilled/mitigated; preenchido ou
  partido por fecho além deixa de contar). Entrada Smart Money só
  confirmada na sequência sweep → BOS/CHoCH → displacement →
  regresso a FVG/order block ativo + vela de confirmação; sem
  regresso/confirmação fica "a formar" (neutro, não veta nem é
  gatilho). Confirmado a favor pontua e é gatilho/estrutura/green
  flag; confirmado contra retém o VIP. Sem promessa de resultado.
  Não comprar colado à resistência nem vender colado ao suporte
  (< 0,35× ATR retém o sinal VIP).
  **Rompimento respeitado (18/12/2026, regra da foto do Leomonde):**
  tentativa de rompimento na vela fechada classificada fraca (corpo
  <35% do range, fecho colado ao nível <0,08× ATR ou de volta dentro,
  pavio de rejeição >35%, doji no nível ou padrão contra) retém o VIP
  — não entrar; rompimento forte (corpo ≥55% do range, fecho ≥0,10×
  ATR além do nível, pavio de rejeição ≤25%) confirma e conta como
  estrutura a favor; moderado/sem rompimento é neutro e não veta.
  Padrão forte contra a direção e doji de exaustão (preço esticado
  ≥1,5× ATR) também retêm. Padrões sempre com contexto/localização/
  confirmação, nunca isolados: estrela da manhã/noite e morning/evening
  doji star, três soldados brancos/três corvos pretos, três métodos de
  alta/baixa, bebé abandonado (só com gap real), engolfo, harami
  alta/baixa e three inside up/down (harami confirmado, sem duplicar),
  pinça/tweezer de topo/fundo, martelo (só forte confirmado pela vela
  seguinte), martelo invertido, estrela cadente, enforcado, dark cloud
  cover/piercing line, marubozu só em rompimento estrutural, kicker
  alta/baixa e rising/falling windows só com gap real, hikkake,
  J-hook/pullback breakout, three white/black strike, tasuki gap
  alta/baixa só com gap real, separating lines, inside bar
  breakout/fakey, tri-star (moderado, sem confirmação não veta),
  mat hold só com gap real por preencher, three outside up/down e
  desaceleração de 3 velas no topo/fundo. Divergência RSI regular
  (reversão) e escondida (continuação), só com swings reais e
  diferença de RSI >= 3 pontos. Bases de continuação saucer/flat/
  square box/ascending/high tight flag/3 tight closes/short stroke
  só confirmadas por rompimento do pivot no fecho após avanço real
  (em formação = neutro); objetivo medido só como referência de
  espaço, TP continua 1:1/1:2/1:3. Spinning
  top e doji libélula/lápide/pernas longas são só alerta contextual
  moderado, sem veto isolado nem fecho extra do filtro. Gatilho de entrada por confirmação de rompimento ou
  pullback + reteste do nível rompido quando existirem (sem os tornar
  obrigatórios); rompimento válido exige HH/HL ou LH/LL/BOS alinhado;
  zonas de demanda/oferta (base + impulso), rejeição de suporte/
  resistência com vela de confirmação, liquidez acima do último topo/
  abaixo do último fundo, força + volume fiável e pullback a confirmar
  pontuam simétricos compra/venda. Regra 3 green flags (suporte/
  resistência com espaço, tendência do timeframe maior, vela forte/
  rejeição a favor) como checklist/confluência — exige pelo menos 3
  confirmações no total já existente, sem fechar demais. SL além da
  Padrões GRÁFICOS só confirmados por quebra da neckline/linha no
  fecho (nunca antecipados em formação; swings reais, tolerância ATR):
  cabeça e ombros/invertido, topo/fundo duplo e triplo, três
  montanhas/rios, bandeira e flâmula alta/baixa, cunha
  ascendente/descendente, triângulo ascendente/descendente/simétrico,
  retângulo, canal alta/baixa, alargamento, cup and handle/invertido e onda de Wolfe alta/baixa
  (5 pontos, ponto 5 na sweet zone além da linha 1-3, só confirma
  com fecho de volta para dentro; objetivo linha 1-4).
  Confirmado a favor pontua (+8) e conta como estrutura/green flag;
  confirmado contra retém o VIP. Quebra + reteste da neckline é
  gatilho próprio e o stop fica além da estrutura (neckline + buffer,
  dentro de 1,6–2,4× ATR). Objetivo medido (altura/neckline/mastro)
  vai na mensagem só como referência de espaço até aos TP — TP
  continua 1:1/1:2/1:3 do risco real.
  estrutura (reteste/rompimento/zona/suporte-resistência + buffer
  0,1× ATR) só se ficar entre 1,6× e 2,4× ATR; TP 1:1/1:2/1:3 do
  risco real; gestão scale out/trailing sugerida nas mensagens.
  Sessões Londres (08:00–16:30) e Nova Iorque (09:30–16:00, horas
  locais com DST) entram só como contexto de volatilidade do ouro
  (sobreposição = janela mais ativa; fora = cautela) — não dão
  direção nem pontuam compra/venda. Pin bar/pavio de rejeição já
  existia com contexto. Nomes sem definição (Ticksban/Docking/
  TheFich) não foram inventados.
  A mensagem mostra rompimento, padrão (forte/moderado), green flags,
  gatilho/reteste e zona. Sem promessa de acerto.
- **Fora por redundância:** Ichimoku (sobrepõe EMA/estrutura, com
  atraso) e RSI estocástico (sobrepõe RSI + Stochastic).
- **Gestão da operação:** parcial sugerida no TP1 + stop no breakeven;
  parcial no TP2 + stop protegido no TP1; resto até TP3. Fechos BE e
  stop protegido são registados como tal, não como SL completo.
  O robô sugere a gestão no sinal — não executa ordens numa corretora.
- **Risco:** máximo 2 operações abertas (1 por ativo, 2 na mesma
  direção), sem duplicar a mesma operação ativa
  ativo+timeframe+direção nem oposta no mesmo ativo+timeframe em <4h;
  2 SL recentes sobem a fasquia (confiança ≥75), 3 SL seguidos pausam
  4h, −3R no dia pausa o resto do dia. Uma perda não bloqueia o dia.
- **Qualidade de dados:** velas ordenadas/sem duplicados, OHLC
  coerente, dados desatualizados ou fonte em baixo = não abre sinal
  nem dispara TP/SL com preço inventado.
- **Journal:** resultado em R ponderado por parciais, MFE/MAE e
  estatísticas no Admin (e linha honesta no VIP só com ≥10 fechadas).
- **Notícias:** aba no site com RSS real gratuito sem chave —
  CoinDesk, Cointelegraph, FXStreet e Federal Reserve — atualizada a
  cada 5 minutos, com fonte, hora e link. Calendário económico
  gratuito Forex Factory/Fair Economy (não oficial, cache de 6h):
  eventos USD de alto impacto a ±30 min retêm novos sinais VIP
  (blackout). Se o calendário falhar, não há blackout inventado.
- **Limites honestos:** Render grátis adormece (~15 min sem visitas) e
  pode atrasar horários; notícias RSS não são feed institucional em
  tempo real; sem order flow, spread real da corretora, execução
  broker/slippage nem backtest longo validado. Mais indicadores não
  garantem acertos nem lucro. Esperado no VIP por padrão confirmado (sem filtro de qualidade): tentativas nos dois ativos de dia
  e até 10 a decorrer quando o mercado der
  (até 15/dia é teto), sem garantia de quantidade, TP3 nem resultado.

## Backtest, custos, execução opcional e EA MT5 demo

- **Backtest honesto no Admin** (botões Ouro/BTC 30m/1h): histórico
  público gratuito paginado das mesmas fontes do site (OKX/Binance/
  Kraken públicas), walk-forward sem lookahead, mesmo filtro VIP,
  gestão em terços com breakeven/protegido, relatório com operações,
  win rate, bruto/líquido em R, drawdown e limites declarados.
  Passado não garante futuro.
- **Custos**: spread+slippage ESTIMADOS por ativo/hora/sessão aplicados
  ao journal (cost_r/net_result_r; líquido no Admin) e ao backtest.
  Não é o spread real de nenhuma corretora.
- **Ponte de execução opcional DESLIGADA por defeito**: webhook só com
  `EXECUTION_WEBHOOK_ENABLED=true`, `EXECUTION_WEBHOOK_URL=https://...`
  e `EXECUTION_WEBHOOK_SECRET=...` nas Environment Variables do Render
  (nunca no código/GitHub/chat), assinado HMAC-SHA256. Só entrega o
  evento abertura/fecho ao endpoint configurado — não é corretora
  ligada nem garante execução real.
- **EA MetaTrader 5 demo**: `BlackDiamondDemoEA.mq5` + guia simples
  `GUIA-EA-MT5-DEMO.md`. WebRequest ao site, só demo por defeito
  (`InpAllowReal=false`), lote fixo pequeno configurável, SL/TP,
  parciais/breakeven/trailing protegido, magic number, sem
  credenciais no código.

## Etiquetas BUY/SELL nos gráficos (23 dez 2026)
As fotos do gráfico VIP (abertura e fecho) e os gráficos do site mostram
etiquetas **BUY verde abaixo da vela** e **SELL vermelho acima da vela**
só de operações reais já registadas no journal VIP
(`telegram_vip_trades`), na hora de abertura guardada. Sem repaint: a
etiqueta nunca se move, não é derivada do indicador atual e operação
que não abriu no VIP não ganha etiqueta. No site, `/api/market` expõe
só direção+hora de cada marcador (sem Entry/SL/TP públicos).

## Aba Aprendizagem para principiantes (23 dez 2026, expandida)
O site passa a ter a aba **Aprendizagem** (`#aprendizagem`) para quem
começa do zero e também para quem já sabe, em 11 secções: o que é a
BLACK DIAMOND, BUY/SELL, Entry, SL, TP1/TP2/TP3, breakeven, spread e
confidence score; **lotes** XAUUSD (contrato comum 1.00 = 100 onças)
e BTCUSD (1.00 = 1 BTC) com tabelas de valor por movimento em dólar,
fórmula de risco, conversão ilustrativa para euro e margem — sempre
com aviso de que contrato/valores variam por corretora e devem ser
confirmados na especificação do símbolo; **três diagramas SVG
próprios** (não são capturas reais) do MT5 no computador, no telemóvel
e da janela Nova Ordem, com botões BUY/SELL, posições abertas
(Trade/Negociação) e histórico/recentes; **copiar no momento certo**
(nem cedo, nem perseguir preço) e resumo rápido para experientes;
checklist antes de copiar; passo a passo para copiar uma operação no
**MetaTrader 5**, gestão em TP1/TP2/TP3, risco/alavancagem/margem,
erros comuns e FAQ. **Demo primeiro**, aviso PAXG para não copiar
níveis desalinhados, nunca partilhar palavra-passe e sem promessas de
resultado. É conteúdo educativo estático: não muda o filtro VIP, a
frequência de aberturas nem executa ordens.

- **Padrão zona+tendência (23/12/2026):** oferta/procura + linha de
  tendência + rejeição na vela fechada + espaço até à extensão
  Fibonacci 1.272, tudo real, conta como gatilho/estrutura confirmado
  e pode abrir — e abre só pelo padrão confirmado
  (confiança/checklist/RSI/HTF/espaço são só informação; exposição,
  blackout). Em formação não abre; confirmado contra retém. Também
  AB=CD harmónico (só com reversão confirmada a partir de D), 3 vales
  (fundo triplo, só com quebra da neckline), quebra de resistência
  (só com fecho acima dela) e fundo em curva Entry LONG (U arredondado,
  só com quebra da linha de resistência dos bordos; distância ao alvo
  = profundidade do fundo, escrita na foto e nas razões, só referência
  de espaço — TP continua 1:1/1:2/1:3). A foto desenha também a linha
  de resistência real (topos no mesmo nível ou topo da oferta).
- **Triângulo ascendente (23/12/2026):** Resistance line plana (2+
  topos swing no mesmo nível) + Support line ascendente (fundos swing
  cada vez mais altos) a comprimir, desenhadas a magenta na foto com
  zigzag entre swings reais. Entry LONG (círculo laranja sobre a
  Resistance line) só com quebra confirmada — fecho fresco ≥0,08×ATR
  acima da Resistance line; toque/pavio é só formação e não abre.
  Target distance = altura inicial do triângulo, com seta vertical até
  ao objetivo medido (resistência + altura), só referência de espaço —
  TP continua 1:1/1:2/1:3 e sem filtro de qualidade a bloquear.
- **Resultados da semana:** no Admin, semana segunda–domingo
  (Europe/Lisbon) só das operações fechadas guardadas no journal VIP
  (ganhámos/perdemos/breakeven e total em R). Sem operações registadas
  diz isso mesmo — sem números inventados.
- **Admin profissional + visualizações (23/12/2026):** painel só do
  administrador com cartões (visualizações hoje/total, visitantes
  únicos hoje/total, utilizadores, VIP/FREE, pedidos pendentes,
  registos hoje, sinais desbloqueados hoje), gráfico dos últimos
  7 dias, pedidos VIP, utilizadores pesquisáveis com ativar
  VIP/FREE, convite do canal e suspender/reativar, journal e
  backtest. Cada abertura da página conta 1 visualização (cookie
  de visitante guardado só como hash, sem IP); as visitas do
  próprio Admin não contam e a contagem começa na ativação.
