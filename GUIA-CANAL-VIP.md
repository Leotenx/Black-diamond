# 💎 BLACK DIAMOND 5.0 — Canal VIP privado no Telegram

O que fica a funcionar:
- **Canal público** Tenxinvestpublic continua só com FREE (o bot copiador, como já está).
- **Canal privado BLACK DIAMOND VIP** recebe automaticamente **até 15 sinais
  VIP por dia no total** (XAU/USD e BTC/USD; mensagem de abertura
  curta só com ativo/timeframe, direção, confiança, Entry, SL e
  TP1/TP2/TP3, seguida da foto do gráfico — sem texto grande),
  tentativas de hora a hora **24h**
  (nas janelas diurnas tenta os dois ativos): o **BTC decorre 24h**
  (também à noite 23:00–07:00 e ao fim de semana) e o **ouro só das
  08:00 às 22:00 em dias úteis** (com o ouro fechado só tenta BTC), **VIP por padrão confirmado (sem filtro de qualidade)**: tentativas nos dois ativos nas janelas
  diurnas e operações por padrão confirmado (máx. 2 abertas, 1 por ativo)
  (até 15/dia é teto, não promessa). Só abre com
  confiança ≥ 68, |score| ≥ 18, checklist pelo menos 4/6 a favor e no máx. 1 contra e
  no máximo 2 contra, confluência 3/4 E estrutura a favor, tendência EMA50/MACD e timeframe maior alinhados, gatilho de vela fechada, estrutura
  não contra e travas de segurança — RSI de entrada cedo (compra 35–68, venda
  32–65), preço esticado (>2,0× ATR da EMA21 retém), resistência/suporte colado, timeframe maior
  contra, blackout USD, dados desatualizados e limites de exposição/
  cooldown. Sem garantia de quantidade, TP3 nem resultado.
- **Sem operações de 15m:** nas janelas diurnas tenta os dois ativos,
  cada um com rotação própria só **30m**, 1h e 4h (ouro 30m→1h→4h,
  BTC 1h→4h→30m); à noite só BTC (5× 30m, 3× 1h, 1× 4h). Não
  duplica a mesma operação ativa ativo+timeframe+direção e o limite
  continua até 15 publicados/dia (teto). O site mostra cartões 30m,
  1h e 4h de XAU/USD e BTC/USD.
- Cada operação VIP é acompanhada do início ao fim: quando o preço toca no
  **TP1, TP2 ou TP3**, o bot avisa no canal privado (**✅ TP1 atingido**, etc.,
  em resposta à mensagem da operação); se bater no **SL**, avisa também
  (**🛑 SL atingido**). No fim (TP3 ou SL) manda **⏳ À espera do próximo sinal**.
  Cada aviso sai uma única vez, mesmo que o site reinicie.
- **Foto do gráfico real de cada operação:** sempre logo na abertura e depois de
  qualquer fecho (TP3, SL, breakeven ou stop protegido), o bot manda no
  canal privado uma imagem do gráfico ao
  vivo — velas verdes/vermelhas reais da mesma fonte pública, zona verde
  (Entry→TP3), zona vermelha (Entry→SL) e linhas Entry/TP1/TP2/TP3/SL com
  os preços marcados. É a foto para explicares às pessoas de onde veio o
  resultado: no TP3 vês o preço atravessar a zona verde; no SL vês o preço
  voltar à zona vermelha. Foto limpa: velas bem visíveis por cima, sem
  caixa Entry Long/Short no meio nem caixas a tapar o gráfico; preços
  só à direita. A foto do fecho leva uma seta bem visível a dizer
  **COMPLETO**, a apontar para o ponto onde a operação fechou. A foto do fecho sai uma única vez; se a fonte de
  velas falhar nesse momento, o bot tenta outra vez no minuto seguinte —
  nunca manda gráfico inventado.
- **Stop Loss mais longe um pouco:** a distância do SL passou de 1,2× para
  **1,6× o ATR** (+33%), para a entrada não tocar no SL só com o ruído
  normal do mercado. Os TP1/TP2/TP3 acompanham a nova distância
  (1:1 / 1:2 / 1:3), por isso também ficam mais longe. ⚠️ Aviso honesto:
  quando o SL bate, **a perda é maior** do que antes, e os alvos podem
  demorar mais a chegar (ou não chegar). Dá mais espaço, não garante nada.
- Quando aceitares um cliente VIP no painel Admin do site (depois de ele pagar),
  o site gera um **link de convite único** (só entra 1 pessoa, válido 7 dias).
  O link aparece no painel Admin para enviares ao cliente e também no dashboard dele.
  Sem pagar e sem aceitares, ninguém recebe link nem entra.

## Passo 1 — Criar o canal privado (no Telegram, no telemóvel)
1. Telegram → botão de nova mensagem → **Novo canal**.
2. Nome: **BLACK DIAMOND VIP**. Podes pôr a foto do diamante.
3. Tipo de canal: **Privado**. Não partilhes o link geral do canal com ninguém.

## Passo 2 — Adicionar o bot como admin do canal VIP
1. Abre o canal VIP → toca no nome do canal (topo) → **Administradores** → **Adicionar admin**.
2. Pesquisa **BLACKDIAMONDSSINAISBOTBOT** e escolhe o bot.
3. Liga estas permissões (as duas são obrigatórias):
   - ✅ **Publicar mensagens** (para os sinais automáticos)
   - ✅ **Convidar utilizadores através de link** (para os convites únicos)
4. Confirma/grava.

## Passo 3 — Descobrir o ID do canal (começa por -100)
1. Publica uma mensagem de teste no canal VIP (ex.: "teste").
2. Reencaminha essa mensagem para o bot **@userinfobot** no Telegram.
3. Ele responde com os dados da mensagem reencaminhada — copia o **ID que começa
   por `-100`** (ex.: `-1001234567890`). É esse número inteiro, com o sinal menos.

Se o @userinfobot não mostrar o ID do canal: abre **web.telegram.org** no navegador,
entra no canal VIP e olha para o endereço da página — o número que começa por
`-100` no fim do link é o ID.

> O ID do canal não é uma palavra-passe, mas cola-o só no Render (passo 4).
> O **token do bot** é que nunca vai para o chat, GitHub ou código — só no Render.

## Passo 4 — Colar o ID no Render
1. Render → o teu serviço **black-diamond** → **Environment**.
2. **Add Environment Variable**:
   - KEY: `TELEGRAM_VIP_CHANNEL_ID`
   - VALUE: cola o ID completo (ex.: `-1001234567890`)
3. **Save**. (O `TELEGRAM_BOT_TOKEN` já lá está do bot copiador — não mexas.)

## Passo 5 — Subir os ficheiros novos ao GitHub
1. Descompacta o ZIP novo que te mandei.
2. GitHub → repositório **Black-diamond** → **Upload files** → seleciona **todos**
   os ficheiros soltos (não o ZIP fechado; é importante irem juntos
   `indicators.js` — motor profissional: vela fechada, RSI sem perseguir
   extremo, preço esticado —, `telegram-vip.js` — filtro de momentos
   certos, rotação sem 15m (30m/1h/4h) e BTC 24h —, `server.js` —
   timeframe maior e cartões 30m/1h/4h do site —, `index.html`, `sw.js`
   e `trade-chart.js`) → **Commit changes**.
   Os com o mesmo nome são substituídos;
   contas, cores e o bot copiador ficam iguais. Não é preciso nenhuma
   variável nova no Render para as fotos do gráfico.
3. Espera o Render acabar de atualizar e abre o site uma vez.

## Passo 6 — Testar
1. No site, entra como admin → 👑 **Admin**.
2. Aceita um utilizador VIP de teste (ou usa o botão **Gerar convite canal VIP**
   ao lado de quem já é VIP). Deve aparecer o link de convite único.
   - ⚠️ O link só funciona **uma vez**. Se entrares tu com ele, gasta-se —
     gera outro no botão para o cliente.
3. Os sinais VIP caem no canal privado **de hora a hora** nestes horários
   (hora de Lisboa), e os avisos de TP1/TP2/TP3/SL aparecem sozinhos quando
   o preço lá chegar:
   **de hora a hora, 24h** (BTC também 23:00–07:00 e fim de semana; ouro
   só 08:00–22:00 em dias úteis), até 15 sinais publicados por dia no total
   Abre o site perto de um desses horários para o Render estar acordado e vê
   o sinal aparecer no canal VIP. Abre na maioria dos horários com sinal
   decente; só fica retido se bater numa trava de segurança. Também não
   sai se a fonte de mercado
   falhar ou o serviço estiver a dormir para lá da janela desse horário.

## Como fica o dia a dia
1. Cliente manda mensagem a @leotenx no Telegram.
2. Envia 160 € de entrada vitalício conforme as tuas instruções; confirmas a receção.
3. Painel Admin → **✅ Aceitar / Ativar VIP** → aparece o convite único → envias-lhe
   o link (ele também o vê no dashboard do site).
4. Ele entra no canal VIP privado e passa a receber até 15 sinais/dia lá
   (BTC 24h, ouro 08:00–22:00 dias úteis) e até 15 sinais/dia no site.

Se despromoveres alguém de VIP no painel, o convite ainda não usado é anulado.
Quem **já entrou** no canal tem de ser removido à mão por ti no Telegram
(canal VIP → Subscritores → remover).

## Limites honestos
- No Render grátis o serviço **adormece após ~15 min sem visitas**. Se estiver
  a dormir à hora de um sinal, esse sinal pode atrasar (publica quando o site
  acordar, ainda dentro da janela de 55 min) ou falhar esse horário — nunca
  duplica e nunca publica sinais inventados. Isto vale também para o BTC
  à noite: 24h é o horário do bot, mas com o site a dormir a noite toda os
  sinais da madrugada falham esses horários (sem rajada de manhã).
- **VIP por padrão confirmado (sem filtro de qualidade):** confiança ≥ 68 coerente com o score,
  |score| ≥ 18, checklist pelo menos 4/6 a favor e no máx. 1 contra e no máximo 2
  contra, confluência 3/4 E estrutura a favor, tendência EMA50/MACD e timeframe maior alinhados, gatilho de vela fechada, estrutura não contra,
  RSI compra 35–68 / venda 32–65, preço esticado >2,0× ATR da EMA21 retém,
  resistência/suporte não colado, timeframe maior contra forte trava
  (fraco só com confiança ≥75), blackout USD, dados válidos, sem duplicar a mesma operação ativa ativo+timeframe+direção nem
  oposta no mesmo ativo+timeframe em <4h, exposição máxima
  2 abertas / 2 mesma direção / 1 por ativo e cooldown como estava.
  Tentativas nos dois ativos de dia e até 10 a decorrer
  quando o mercado der, sem garantia de quantidade, TP3, acertos nem
  resultado positivo; SL continua possível. Gestão de risco sempre.
- Se a fonte de preços (OKX/Binance/Kraken pública) falhar num horário, esse sinal
  não é publicado com preços inventados; tenta outra vez dentro da janela.
- O convite único vale 7 dias e só para 1 pessoa. Se expirar ou se gastar,
  gera outro no painel Admin (**Gerar convite canal VIP**).
- Sem `TELEGRAM_VIP_CHANNEL_ID` no Render, esta parte fica desligada e o site
  e o bot copiador funcionam normalmente.
- Os avisos TP/SL vigiam o preço de minuto a minuto **enquanto o site estiver
  acordado**. Se o Render adormecer, o aviso pode atrasar até alguém abrir o
  site — nunca duplica e nunca inventa preços. Ao fim de semana o ouro está
  fechado, por isso não há avisos de XAU/USD; o BTC funciona 24/7.
- O preço vigiado vem das fontes públicas gratuitas: ouro primário OKX
  pública (XAU-USDT-SWAP, alinhado com o spot/corretora); só se a OKX
  falhar é que cai para PAXG (Binance/Kraken), e nesse caso a mensagem,
  o site e a foto avisam que os níveis podem diferir ~20–25 do XAUUSD
  da corretora. Cada operação fica guardada com a sua fonte e o preço
  TP/SL e a foto do fecho usam sempre a mesma classe de fonte da
  abertura (OKX nunca fecha uma operação PAXG antiga, nem o contrário).
- A foto do gráfico usa as velas reais dessas mesmas fontes no momento da
  abertura/fecho. Se a fonte estiver em baixo no fecho, a foto atrasa para
  o ciclo seguinte em vez de sair com velas inventadas. Para desligar só
  as fotos (sinais e avisos ficam), põe `TELEGRAM_VIP_CHART=0` no Render.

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

## Regra interna de verdade VIP (23 dez 2026)
Prompt/regra permanente: trades boas e verdade acima de quantidade.
Filtro VIP por padrão confirmado (sem filtro de qualidade): confiança >=68 coerente com score |>=18|,
checklist >=3/6 e <=2 contra, confluência/estrutura/green flags,
RSI não tardio, preço não esticado >2 ATR, espaço até TP1, timeframe
maior não contra forte, padrões confirmados contra vetam, blackout,
exposição/cooldown. Sem prova, retém; nunca inflacionar confiança.
Monitorização a cada 60s reconstrói a sequência por high/low reais das
velas 30m da mesma fonte desde a abertura/última verificação.
Preço pontual nunca cria TP. TP só com toque real da vela; ambiguidade
TP+stop na mesma vela resolve contra a operação. Se atravessou o SL
original, fecha SL — nunca BE/TRAIL nem GANHAMOS. BE/TRAIL só com TP
validado antes e sem atravessar o SL original. Fecho/journal usa o
nível de trigger (preço atual vai separado); gap de abertura além do
stop regista resultado pior que -1R. Sem velas reais/frescas, nenhum
TP/SL é creditado nesse ciclo.
