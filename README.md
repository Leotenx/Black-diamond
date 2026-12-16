# 💎 BLACK DIAMOND — NOT EVERYONE GETS ACCESS

Plataforma de sinais XAU/USD e BTC/USD. FREE: 2 sinais/dia. VIP vitalício: 160 € (pagamento único, Revolut @leomonde, ativação manual), 10 sinais/dia.
Suporte Telegram: @leotenx · Telegram FREE: https://t.me/Tenxinvestpublic

## Stack (e porquê)
- **Node.js puro (≥22.5), sem dependências** — nada para instalar, arranca em qualquer alojamento grátis.
- **Neon Postgres grátis** (com `DATABASE_URL`) — contas, sessões, pedidos VIP e desbloqueios guardados para sempre, mesmo que o Render adormeça/reinicie. Acedido por SQL-over-HTTP com `fetch`, sem drivers para instalar. Sem `DATABASE_URL`, usa **SQLite local** (`node:sqlite`) só para testes.
- **Frontend** HTML/CSS/JS numa página, com PWA (adicionar ao ecrã principal).
- **Dados de mercado**: fontes públicas gratuitas (Binance pública; XAU via XAUUSDT/PAXGUSDT). Se a fonte falhar, o sinal aparece **indisponível** — nunca há preços inventados nem modo DEMO.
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
npm test         # testes do motor de sinais e do bot copiador (sem token real)
```

## Variáveis de ambiente
Ver `.env.example`. Nunca ponhas tokens/chaves no código nem no GitHub.

## Bot copiador Telegram (opcional)
O `telegram-copier.js` republica automaticamente os posts **novos** do canal
público de origem (`t.me/eliteroombyten`, com autorização do dono) no canal
`t.me/Tenxinvestpublic`, como mensagens novas do bot `@BLACKDIAMONDSSINAISBOTBOT`
(sem “reencaminhado de”, e sem links/menções ao canal de origem).
Menções a `@joaoten` nas mensagens copiadas são substituídas por `@leotenx`
(case-insensitive, palavra inteira; links `t.me/joaoten` também).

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
- Copia texto (com negrito/itálico/links), fotos com legenda, álbuns
  (`sendMediaGroup`) e vídeos/documentos/áudio quando a página pública expõe
  URL direta. Erros de rede/API não derrubam o site; tenta outra vez no ciclo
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
1. A pessoa regista-se, clica “Pedir ativação VIP” e envia 160 € na Revolut para **@leomonde**.
2. Fala contigo em @leotenx. Confirmas o pagamento.
3. No painel Admin, clicas **Ativar VIP** — só então abre a área VIP (10 sinais/dia, vitalício).

## Aviso de risco
BLACK DIAMOND provides market analysis and educational trading information. Trading financial instruments involves substantial risk and may result in the loss of capital. All trading decisions are made at the user’s own responsibility. Past performance does not guarantee future results. BLACK DIAMOND does not guarantee profits or trading success.

## Versão FLAT (upload pelo telemóvel)
Todos os ficheiros ficam na raiz do repositório, sem pastas public/, src/ ou test/. Start: `node server.js`. No GitHub, seleciona todos os ficheiros desta pasta e faz Commit changes; no Render, New Web Service, plano Free, start `node server.js`.
