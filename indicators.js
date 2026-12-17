// BLACK DIAMOND signal engine — technical analysis only, no profit promises.
// Qualidade profissional (17/12/2026): indicadores calculados na última
// vela FECHADA quando o servidor passa `now` (a vela atual ainda a formar
// não confirma nada nem faz o sinal "repintar"); a entrada usa o preço
// real atual. RSI extremo na direção da entrada (BUY > 70, SELL < 30),
// preço demasiado esticado da EMA21, vela de confirmação forte contra ou
// impulso já gasto penalizam o score — não se persegue entrada tardia.
// Distância do Stop Loss: 1.6× ATR (antes 1.2×, +33% — aprovado a
// 16/12/2026 porque entradas cedo tocavam no SL com o ruído normal).
// Chão mínimo 0.13% do preço (antes 0.10%); teto de segurança 2% do
// preço mantém-se, para volatilidade extrema não criar um SL absurdo.
// TP1/TP2/TP3 derivam da mesma distância: risco/recompensa 1:1 / 1:2 / 1:3.
// Aviso honesto: SL mais longe = perda maior quando ele bate, e TPs
// também mais longe (demoram mais / podem não chegar).
export const SL_ATR_MULTIPLIER=1.6;
export const SL_MIN_PCT=0.0013;
export const SL_MAX_PCT=0.02;
// Limites profissionais de entrada (usados também pelo filtro VIP):
// BUY só com RSI 40–70, SELL só com RSI 30–60; preço a mais de 2.5× ATR
// da EMA21 na direção da entrada está esticado demais para entrar agora.
export const RSI_BUY_MIN=40,RSI_BUY_MAX=70,RSI_SELL_MIN=30,RSI_SELL_MAX=60;
export const MAX_EMA21_EXTENSION_ATR=2.5;
const TF_MS={'30m':30*60e3,'1h':60*60e3,'4h':4*60*60e3,'1d':24*60*60e3};
// Timeframe maior para confirmar a tendência (top-down): 30m/1h olham
// para o 4h; o 4h olha para o diário. Só dados reais das mesmas fontes.
export const higherTimeframeFor=tf=>({'30m':'4h','1h':'4h','4h':'1d'}[tf]||null);
// Viés de tendência de um sinal já analisado: 'bullish' só com EMA
// 9>21>50 e preço acima da EMA50 (inverso para 'bearish'); resto é
// 'neutral' — neutro não trava, tendência maior CONTRA trava no VIP.
export function trendBias(signal){
 const ind=signal?.indicators||{},entry=Number(signal?.entry);
 const e9=Number(ind.ema9),e21=Number(ind.ema21),e50=Number(ind.ema50);
 if(![entry,e9,e21,e50].every(Number.isFinite))return 'neutral';
 if(e9>e21&&e21>e50&&entry>e50)return 'bullish';
 if(e9<e21&&e21<e50&&entry<e50)return 'bearish';
 return 'neutral';
}
export const ema=(v,p)=>{const k=2/(p+1);let e=v[0];const o=[e];for(let i=1;i<v.length;i++){e=v[i]*k+e*(1-k);o.push(e)}return o};
export const sma=(v,p)=>v.map((_,i)=>i<p-1?null:v.slice(i-p+1,i+1).reduce((a,b)=>a+b,0)/p);
export function rsi(c,p=14){let g=0,l=0;for(let i=c.length-p;i<c.length;i++){const d=c[i]-c[i-1];if(d>0)g+=d;else l-=d}if(l===0)return 100;const rs=(g/p)/(l/p);return 100-100/(1+rs)}
export function atr(cs,p=14){const trs=cs.slice(1).map((c,i)=>Math.max(c.h-c.l,Math.abs(c.h-cs[i].c),Math.abs(c.l-cs[i].c)));return trs.slice(-p).reduce((a,b)=>a+b,0)/p}
export function macd(c){const f=ema(c,12),s=ema(c,26),m=c.map((_,i)=>f[i]-s[i]),sig=ema(m,9);return{macd:m.at(-1),signal:sig.at(-1),hist:m.at(-1)-sig.at(-1)}}
const swings=(cs,k=3)=>{const hi=[],lo=[];for(let i=k;i<cs.length-k;i++){if(cs.slice(i-k,i+k+1).every((x,j)=>j===k||x.h<cs[i].h))hi.push({i,p:cs[i].h});if(cs.slice(i-k,i+k+1).every((x,j)=>j===k||x.l>cs[i].l))lo.push({i,p:cs[i].l})}return{hi,lo}};
export function analyze(asset,tf,cs,options={}){
 if(!cs||cs.length<60)throw new Error('Dados insuficientes');
 const last=cs.at(-1),price=last.c;
 // Confirmação profissional: se a última vela ainda está a formar,
 // os indicadores saem das velas fechadas; só a entrada usa o preço
 // atual. Sem `now` (testes/dados históricos), todas contam fechadas.
 const now=Number(options.now),tfMs=TF_MS[tf];
 const liveOpen=Number.isFinite(now)&&tfMs&&last.t+tfMs>now&&cs.length>61;
 const closed=liveOpen?cs.slice(0,-1):cs;
 const confirm=closed.at(-1),c=closed.map(x=>x.c);
 const e9=ema(c,9).at(-1),e21=ema(c,21).at(-1),e50=ema(c,50).at(-1),r=rsi(c),a=atr(closed),m=macd(c);
 const recent=closed.slice(-50),hi=Math.max(...recent.map(x=>x.h)),lo=Math.min(...recent.map(x=>x.l)),range=hi-lo;
 const fib=[0.236,0.382,0.5,0.618,0.786].map(f=>({level:f,price:+(hi-range*f).toFixed(2)}));
 const sw=swings(closed.slice(-80)),lastHi=sw.hi.at(-1)?.p,prevHi=sw.hi.at(-2)?.p,lastLo=sw.lo.at(-1)?.p,prevLo=sw.lo.at(-2)?.p;
 const hh=lastHi>prevHi,hl=lastLo>prevLo,lh=lastHi<prevHi,ll=lastLo<prevLo;
 // BOS só conta com FECHO da vela de confirmação além do swing —
 // pavio intra-vela não confirma rompimento.
 const bosBull=lastHi&&confirm.c>lastHi,bosBear=lastLo&&confirm.c<lastLo;
 // FVG: gap between candle i-2 and i (só velas fechadas)
 let fvg=null;for(let i=Math.max(2,closed.length-20);i<closed.length;i++){if(closed[i].l>closed[i-2].h)fvg='bullish';if(closed[i].h<closed[i-2].l)fvg='bearish'}
 // Liquidity sweep: wick beyond swing, close back inside (vela fechada)
 const sweepBull=lastLo&&confirm.l<lastLo&&confirm.c>lastLo,sweepBear=lastHi&&confirm.h>lastHi&&confirm.c<lastHi;
 // Order block proxy: last opposite candle before strong move
 let ob=null;for(let i=Math.max(0,closed.length-15);i<closed.length-1;i++){if(closed[i].c<closed[i].o&&closed[i+1].c>closed[i].h)ob='bullish';if(closed[i].c>closed[i].o&&closed[i+1].c<closed[i].l)ob='bearish'}
 let score=0;const reasons=[];
 const add=(pts,txt)=>{score+=pts;reasons.push(txt)};
 if(liveOpen)reasons.push(`Confirmação na última vela ${tf} fechada`);
 if(e9>e21&&e21>e50)add(20,'EMA 9 > 21 > 50 (tendência de alta)');else if(e9<e21&&e21<e50)add(-20,'EMA 9 < 21 < 50 (tendência de baixa)');
 if(price>e50)add(10,'Preço acima da EMA 50');else add(-10,'Preço abaixo da EMA 50');
 if(m.hist>0)add(15,'MACD acima da linha de sinal');else add(-15,'MACD abaixo da linha de sinal');
 if(r>50&&r<70)add(10,`RSI ${r.toFixed(1)} em força compradora sem sobrecompra extrema`);
 else if(r<50&&r>30)add(-10,`RSI ${r.toFixed(1)} em força vendedora sem sobrevenda extrema`);
 else reasons.push(`RSI ${r.toFixed(1)} em zona extrema — cautela`);
 if(hh&&hl)add(15,'Estrutura bullish: máximos e mínimos ascendentes (HH/HL)');
 if(lh&&ll)add(-15,'Estrutura bearish: máximos e mínimos descendentes (LH/LL)');
 if(bosBull)add(10,'Break of Structure (BOS) bullish');if(bosBear)add(-10,'Break of Structure (BOS) bearish');
 if(sweepBull)add(10,'Liquidity sweep abaixo de mínimo com recuperação');
 if(sweepBear)add(-10,'Liquidity sweep acima de máximo com rejeição');
 if(fvg==='bullish')add(5,'Fair Value Gap bullish recente');if(fvg==='bearish')add(-5,'Fair Value Gap bearish recente');
 if(ob==='bullish')add(5,'Order Block bullish recente');if(ob==='bearish')add(-5,'Order Block bearish recente');
 const dir=score>=0?'BUY':'SELL',s=dir==='BUY'?1:-1;
 // Penalizações de qualidade: entrada tardia/esticada não é "momento
 // certo" mesmo com tendência a favor. Baixam o score/confiança e o
 // filtro VIP retém os casos extremos (ver assessVipMoment).
 const extensionAtr=a>0?(price-e21)/a:0; // assinado: + acima da EMA21
 const dirExtension=s*extensionAtr;
 const bodyAtr=a>0?(confirm.c-confirm.o)/a:0; // corpo da vela fechada
 const dirBody=s*bodyAtr;
 let penalty=0;
 if(dir==='BUY'&&r>RSI_BUY_MAX){penalty+=15;reasons.push(`RSI ${r.toFixed(1)} acima de 70 — não perseguir compra tardia`)}
 if(dir==='SELL'&&r<RSI_SELL_MIN){penalty+=15;reasons.push(`RSI ${r.toFixed(1)} abaixo de 30 — não perseguir venda tardia`)}
 if(dirExtension>MAX_EMA21_EXTENSION_ATR){penalty+=15;reasons.push(`Preço esticado ${dirExtension.toFixed(1)}× ATR da EMA 21 — esperar pullback`)}
 else if(dirExtension>2){penalty+=8;reasons.push(`Preço afastado ${dirExtension.toFixed(1)}× ATR da EMA 21 — entrada menos favorável`)}
 if(dirBody<=-0.8){penalty+=10;reasons.push('Vela de confirmação forte contra a direção')}
 else if(dirBody>=1.8&&((dir==='BUY'&&r>=65)||(dir==='SELL'&&r<=35))){penalty+=10;reasons.push('Impulso já gasto na vela de confirmação — risco de entrada tardia')}
 score-=s*penalty;
 const slDist=Math.min(Math.max(a*SL_ATR_MULTIPLIER,price*SL_MIN_PCT),price*SL_MAX_PCT);
 const entry=price,sl=entry-s*slDist,tp1=entry+s*slDist*1,tp2=entry+s*slDist*2,tp3=entry+s*slDist*3;
 const confidence=Math.min(95,Math.round(50+Math.abs(score)/2)); // technical score, NOT a win probability
 const fmt=v=>+v.toFixed(asset==='BTCUSD'?1:2);
 return{id:`${asset}-${tf}-${last.t}-${dir}`,asset,timeframe:tf,direction:dir,entry:fmt(entry),stopLoss:fmt(sl),
  takeProfit1:fmt(tp1),takeProfit2:fmt(tp2),takeProfit3:fmt(tp3),riskReward:'1:1 / 1:2 / 1:3',
  confidenceScore:confidence,score,reasons,status:'ACTIVE',
  createdAt:new Date(Number.isFinite(now)?now:last.t).toISOString(),
  indicators:{ema9:fmt(e9),ema21:fmt(e21),ema50:fmt(e50),rsi:+r.toFixed(1),atr:fmt(a),macd:+m.macd.toFixed(4),macdSignal:+m.signal.toFixed(4),macdHist:+m.hist.toFixed(4),support:fmt(lo),resistance:fmt(hi),fibonacci:fib,structure:hh&&hl?'Bullish HH/HL':lh&&ll?'Bearish LH/LL':'Mista / transição (possível CHOCH a vigiar)',bos:bosBull?'bullish':bosBear?'bearish':null,sweep:sweepBull?'bullish':sweepBear?'bearish':null,fvg,orderBlock:ob,
   ema21DistanceAtr:+extensionAtr.toFixed(2),candleBodyAtr:+bodyAtr.toFixed(2),
   confirmation:liveOpen?'vela fechada':'última vela',closedCandleAt:new Date(confirm.t).toISOString()}};
}
