# 💎 BLACK DIAMOND 5.0 — Canal VIP privado no Telegram

O que fica a funcionar:
- **Canal público** Tenxinvestpublic continua só com FREE (o bot copiador, como já está).
- **Canal privado BLACK DIAMOND VIP** recebe automaticamente **até 15 sinais
  VIP por dia no total** (XAU/USD e BTC/USD, com Entry, Stop Loss,
  TP1/TP2/TP3 e razões técnicas), de hora a hora **24h**: o **BTC decorre
  24h** (também à noite 23:00–07:00 e ao fim de semana) e o **ouro só das
  08:00 às 22:00 em dias úteis** (fim de semana o ouro está fechado e
  esses horários passam a BTC), **só nos momentos
  certos, sem abrir muitas**: filtro profissional equilibrado — confiança
  ≥ 65 coerente com o score, tendência EMA alinhada, confluência 3/4
  (MACD/estrutura/momentum/localização), RSI sem perseguir extremo
  (compra 40–70, venda 30–60), preço não esticado da EMA21, estrutura
  não contra, timeframe maior graduado (forte contra trava; fraco contra só com
  confiança ≥75), confirmação em vela fechada. Horário sem
  momento certo fica sem sinal — num dia normal espera-se algo como 4–9,
  dia bom pode aproximar-se dos 15, depende do mercado.
- **Sem operações de 15m:** a rotação de timeframes passa a ser só
  **30m**, 1h e 4h (de dia: 6× 30m, 5× 1h, 4× 4h; à noite o BTC:
  5× 30m, 3× 1h, 1× 4h). Não muda a quantidade — são os mesmos
  horários de hora a hora e o mesmo limite de até 15/dia, só muda o
  gráfico de onde sai cada operação. O site também já não mostra
  cartões 15m: só 30m, 1h e 4h de XAU/USD e BTC/USD.
- Cada operação VIP é acompanhada do início ao fim: quando o preço toca no
  **TP1, TP2 ou TP3**, o bot avisa no canal privado (**✅ TP1 atingido**, etc.,
  em resposta à mensagem da operação); se bater no **SL**, avisa também
  (**🛑 SL atingido**). No fim (TP3 ou SL) manda **⏳ À espera do próximo momento certo**.
  Cada aviso sai uma única vez, mesmo que o site reinicie.
- **Foto do gráfico real de cada operação:** logo na abertura e depois do
  fecho (TP3 ou SL), o bot manda no canal privado uma imagem do gráfico ao
  vivo — velas verdes/vermelhas reais da mesma fonte pública, zona verde
  (Entry→TP3), zona vermelha (Entry→SL) e linhas Entry/TP1/TP2/TP3/SL com
  os preços marcados. É a foto para explicares às pessoas de onde veio o
  resultado: no TP3 vês o preço atravessar a zona verde; no SL vês o preço
  voltar à zona vermelha. A foto do fecho sai uma única vez; se a fonte de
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
   o sinal aparecer no canal VIP. Só publica nos momentos certos: se nesse
   horário o mercado estiver fraco/misto, não sai nada nessa hora (é de
   propósito, sem abrir muitas). Também não sai se a fonte de mercado
   falhar ou o serviço estiver a dormir para lá da janela desse horário.

## Como fica o dia a dia
1. Cliente regista-se no site, pede VIP e paga 160 € na Revolut (@leomonde).
2. Confirmas o pagamento e falas com ele em @leotenx.
3. Painel Admin → **✅ Aceitar / Ativar VIP** → aparece o convite único → envias-lhe
   o link (ele também o vê no dashboard do site).
4. Ele entra no canal VIP privado e passa a receber até 15 sinais/dia lá
   (só nos momentos certos; BTC 24h, ouro 08:00–22:00 dias úteis) e até 15 sinais/dia no site.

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
- **Só nos momentos certos (filtro profissional equilibrado):** confiança
  ≥ 65 coerente com o score, tendência EMA alinhada, confluência 3/4,
  RSI compra 40–70 / venda 30–60 (não persegue entrada tardia — um BUY
  com RSI 72 fica à espera de pullback e pode sair ainda na mesma
  janela), preço não esticado da EMA21, estrutura não contra e
  timeframe maior graduado (forte contra trava; fraco contra só com
  confiança ≥75; volume do ouro/PAXG sem veto),
  confirmação em vela fechada, sem oposta no mesmo ativo em
  <4h nem duplicada em <2h no mesmo sítio. Retém os fracos e os tardios
  sem ficar horas sem sair como no filtro forte completo,
  mas a quantidade depende do mercado: dia bom pode aproximar-se dos 15,
  dia fraco pode dar poucos. Nada garante acertos; SL continua possível.
  Gestão de risco sempre.
- Se a fonte de preços (Binance/Kraken pública) falhar num horário, esse sinal
  não é publicado com preços inventados; tenta outra vez dentro da janela.
- O convite único vale 7 dias e só para 1 pessoa. Se expirar ou se gastar,
  gera outro no painel Admin (**Gerar convite canal VIP**).
- Sem `TELEGRAM_VIP_CHANNEL_ID` no Render, esta parte fica desligada e o site
  e o bot copiador funcionam normalmente.
- Os avisos TP/SL vigiam o preço de minuto a minuto **enquanto o site estiver
  acordado**. Se o Render adormecer, o aviso pode atrasar até alguém abrir o
  site — nunca duplica e nunca inventa preços. Ao fim de semana o ouro está
  fechado, por isso não há avisos de XAU/USD; o BTC funciona 24/7.
- O preço vigiado vem das fontes públicas gratuitas (Binance/Kraken, XAU via
  XAUUSDT/PAXGUSDT) e pode diferir ligeiramente do preço da corretora de
  cada pessoa — um TP pode ser avisado um pouco antes/depois do que ela vê.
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
- **Momentum:** RSI (compra 40–70, venda 30–60), MACD, Stochastic, CCI,
  divergência RSI, padrões engulfing/pin bar/doji.
- **Volatilidade:** ATR (SL 1,6×ATR, TP 1:1/1:2/1:3), Bollinger,
  Keltner, squeeze, percentil de volatilidade, regime
  tendência forte/tendência/transição/lateral.
- **Volume (só se a fonte o der de forma fiável):** volume relativo,
  OBV, MFI, VWAP da sessão UTC. Sem volume fiável fica neutro. O volume
  do ouro (proxy PAXG) nunca veta um sinal VIP — só bónus/malus no
  score/checklist; o BTC com volume fiável mantém a trava de volume
  demasiado baixo (<0,3× a mediana) e de MFI extremo.
- **Níveis/estrutura:** suporte/resistência de swings, pivots clássicos
  do dia anterior, Donchian 20, Fibonacci (zona dourada 38,2–61,8%),
  HH/HL/LH/LL, BOS, CHoCH, liquidity sweep, FVG, order block.
  Não comprar colado à resistência nem vender colado ao suporte
  (< 0,35× ATR retém o sinal VIP).
- **Fora por redundância:** Ichimoku (sobrepõe EMA/estrutura, com
  atraso) e RSI estocástico (sobrepõe RSI + Stochastic).
- **Gestão da operação:** parcial sugerida no TP1 + stop no breakeven;
  parcial no TP2 + stop protegido no TP1; resto até TP3. Fechos BE e
  stop protegido são registados como tal, não como SL completo.
  O robô sugere a gestão no sinal — não executa ordens numa corretora.
- **Risco:** máximo 6 operações abertas (2 por ativo, 3 na mesma
  direção), sem oposta no mesmo ativo em <4h nem duplicada em <2h;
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
  garantem acertos nem lucro. Esperado: cerca de 4–9 sinais/dia em dia
  normal (até 15 em dia bom), sem garantia.
