# BLACK DIAMOND — EA MetaTrader 5 (DEMO)

EA pronto: `BlackDiamondDemoEA.mq5`. Recebe os sinais do site por
WebRequest seguro (HTTPS), abre **só em conta demo por defeito**, lote
fixo pequeno, SL/TP do sinal, parcial no TP1 + breakeven, parcial no
TP2 + stop protegido no TP1, resto até ao TP3. Sem credenciais no
código — a conta é a que estiver aberta no MT5.

> Demo primeiro, sempre. Passado não garante futuro e nenhum sinal é
> garantido. Não ligues conta real sem testares semanas em demo.

## Passo a passo simples

1. **Conta demo**: no MT5, Ficheiro → Abrir uma conta → escolhe uma
   corretora → **Conta demo**. Entra nessa conta.
2. **Copiar o EA**: Ficheiro → Abrir pasta de dados → `MQL5/Experts` →
   cola lá o ficheiro `BlackDiamondDemoEA.mq5`.
3. **Compilar**: abre o MetaEditor (F4), abre o ficheiro e prime
   **Compilar** (F7). Tem de dizer 0 erros.
4. **Permitir o site (WebRequest)**: Ferramentas → Opções → Expert
   Advisors → marca **“Permitir WebRequest para os seguintes URL”** e
   adiciona exatamente:
   `https://black-diamond-m3ln.onrender.com`
5. **Gráfico**: abre o gráfico do ouro (XAUUSD) ou BTCUSD da tua
   corretora, timeframe 1h. Arrasta o EA (Navegador → Expert Advisors)
   para o gráfico.
6. **Definições do EA**:
   - `InpAsset`: `XAUUSD` ou `BTCUSD` (igual ao gráfico)
   - `InpTimeframe`: `30m`, `1h` ou `4h`
   - `InpLot`: `0.01` (começa pequeno)
   - `InpMagic`: deixa o número (identifica as operações do EA)
   - `InpAllowReal`: **false** (só demo; se a conta não for demo, o EA
     recusa arrancar)
   - Marca **“Permitir negociação algorítmica”** e prime OK.
7. **Ligar**: botão **Algo Trading** no topo do MT5 tem de estar verde.
   O EA consulta o site de 30 em 30 segundos e só abre com confiança
   ≥ 62, uma operação de cada vez por gráfico.

## O que ele faz sozinho

- Abre BUY/SELL com o SL e TP3 do sinal.
- TP1: fecha 1/3 e move o stop para breakeven.
- TP2: fecha outro 1/3 e protege o stop no TP1.
- Resto: corre até ao TP3 ou ao stop protegido.
- Não abre duas vezes o mesmo sinal nem duas operações ao mesmo tempo
  no mesmo gráfico/magic.

## Se não abrir

- Vê o separador **Experts/Journal** no MT5: a mensagem diz o motivo
  (WebRequest não permitido, spread, confiança baixa, já há operação).
- Confirma que o símbolo do gráfico corresponde ao `InpAsset` (algumas
  corretoras chamam `XAUUSD.` ou `GOLD` — o EA abre no símbolo do
  gráfico, mas lê o sinal do ativo que configurares).
- O site grátis pode adormecer; a primeira consulta pode demorar.

## Ponte webhook (alternativa, desligada por defeito)

O site também tem uma ponte de execução opcional por webhook, desligada
por defeito. Só ativa com variáveis no Render (Environment), nunca no
código/chat: `EXECUTION_WEBHOOK_ENABLED=true`,
`EXECUTION_WEBHOOK_URL=https://...` e `EXECUTION_WEBHOOK_SECRET=...`
(assina HMAC-SHA256). Isto só entrega o evento de abertura/fecho ao
endpoint configurado — **não é uma corretora ligada** e não garante
execução real. Para MT5, o EA acima é o caminho simples.
