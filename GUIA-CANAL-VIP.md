# 💎 BLACK DIAMOND — Canal VIP privado no Telegram

O que fica a funcionar:
- **Canal público** Tenxinvestpublic continua só com FREE (o bot copiador, como já está).
- **Canal privado BLACK DIAMOND VIP** recebe automaticamente **até 15 sinais VIP por dia**
  (XAU/USD e BTC/USD, com Entry, Stop Loss, TP1/TP2/TP3 e razões técnicas),
  mas **só quando o sinal está forte**: confiança >= 75 **e** tendência
  (EMA 9/21/50), MACD, RSI (sem extremo) e estrutura todos alinhados na
  mesma direção. Um horário com sinal fraco ou sem confluência fica retido,
  volta a tentar dentro da janela desse horário e, se nunca ficar forte,
  fica sem sinal — por isso num dia podem sair menos de 15. É de propósito:
  qualidade acima de quantidade, para não saírem sinais fracos em sequência.
- Cada operação VIP é acompanhada do início ao fim: quando o preço toca no
  **TP1, TP2 ou TP3**, o bot avisa no canal privado (**✅ TP1 atingido**, etc.,
  em resposta à mensagem da operação); se bater no **SL**, avisa também
  (**🛑 SL atingido**). No fim (TP3 ou SL) manda **⏳ À espera de novo sinal**.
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
   `telegram-vip.js`, `trade-chart.js` e `server.js`) → **Commit changes**.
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
   **08:00 · 09:00 · 10:00 · 11:00 · 12:00 · 13:00 · 14:00 · 15:00 · 16:00 · 17:00 · 18:00 · 19:00 · 20:00 · 21:00 · 22:00**
   Abre o site perto de um desses horários para o Render estar acordado e vê
   o sinal aparecer no canal VIP. ⚠️ Só aparece se o sinal estiver forte
   (confiança >= 75 + EMA/MACD/RSI/estrutura alinhados); se não estiver,
   fica retido a tentar dentro da janela do horário e pode não sair sinal
   nesse horário (é o filtro de qualidade combinado, não é avaria). Nos
   Logs do Render aparece o motivo: `sinal VIP HH:MM retido (não está
   forte): ...`.

## Como fica o dia a dia
1. Cliente regista-se no site, pede VIP e paga 160 € na Revolut (@leomonde).
2. Confirmas o pagamento e falas com ele em @leotenx.
3. Painel Admin → **✅ Aceitar / Ativar VIP** → aparece o convite único → envias-lhe
   o link (ele também o vê no dashboard do site).
4. Ele entra no canal VIP privado e passa a receber até 15 sinais/dia lá
   (só sinais fortes, pode sair menos) e até 15 sinais/dia no site.

Se despromoveres alguém de VIP no painel, o convite ainda não usado é anulado.
Quem **já entrou** no canal tem de ser removido à mão por ti no Telegram
(canal VIP → Subscritores → remover).

## Limites honestos
- No Render grátis o serviço **adormece após ~15 min sem visitas**. Se estiver
  a dormir à hora de um sinal, esse sinal pode atrasar (publica quando o site
  acordar, ainda dentro da janela de 55 min) ou falhar esse horário — nunca
  duplica e nunca publica sinais inventados. Com visitas ao site durante o dia,
  saem até 15 sinais nos horários.
- **Filtro de força (só sinais fortes):** se num horário o sinal tiver
  confiança abaixo de 75 ou falhar a confluência (EMA desalinhadas, MACD
  contra, RSI em extremo/contra, estrutura contra), ele não é publicado; o
  bot volta a tentar dentro da janela de 55 min desse horário e só publica
  se ficar forte. Se nunca ficar, esse horário fica sem sinal e o dia fica
  com menos de 15. Isto reduz sinais fracos, mas não garante acertos —
  SL continua a poder acontecer, com aviso e gestão de risco.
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
