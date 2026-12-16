// BLACK DIAMOND signal engine — technical analysis only, no profit promises.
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
export const ema=(v,p)=>{const k=2/(p+1);let e=v[0];const o=[e];for(let i=1;i<v.length;i++){e=v[i]*k+e*(1-k);o.push(e)}return o};
export const sma=(v,p)=>v.map((_,i)=>i<p-1?null:v.slice(i-p+1,i+1).reduce((a,b)=>a+b,0)/p);
export function rsi(c,p=14){let g=0,l=0;for(let i=c.length-p;i<c.length;i++){const d=c[i]-c[i-1];if(d>0)g+=d;else l-=d}if(l===0)return 100;const rs=(g/p)/(l/p);return 100-100/(1+rs)}
export function atr(cs,p=14){const trs=cs.slice(1).map((c,i)=>Math.max(c.h-c.l,Math.abs(c.h-cs[i].c),Math.abs(c.l-cs[i].c)));return trs.slice(-p).reduce((a,b)=>a+b,0)/p}
export function macd(c){const f=ema(c,12),s=ema(c,26),m=c.map((_,i)=>f[i]-s[i]),sig=ema(m,9);return{macd:m.at(-1),signal:sig.at(-1),hist:m.at(-1)-sig.at(-1)}}
const swings=(cs,k=3)=>{const hi=[],lo=[];for(let i=k;i<cs.length-k;i++){if(cs.slice(i-k,i+k+1).every((x,j)=>j===k||x.h<cs[i].h))hi.push({i,p:cs[i].h});if(cs.slice(i-k,i+k+1).every((x,j)=>j===k||x.l>cs[i].l))lo.push({i,p:cs[i].l})}return{hi,lo}};
export function analyze(asset,tf,cs){
 if(!cs||cs.length<60)throw new Error('Dados insuficientes');
 const c=cs.map(x=>x.c),last=cs.at(-1),price=last.c;
 const e9=ema(c,9).at(-1),e21=ema(c,21).at(-1),e50=ema(c,50).at(-1),r=rsi(c),a=atr(cs),m=macd(c);
 const recent=cs.slice(-50),hi=Math.max(...recent.map(x=>x.h)),lo=Math.min(...recent.map(x=>x.l)),range=hi-lo;
 const fib=[0.236,0.382,0.5,0.618,0.786].map(f=>({level:f,price:+(hi-range*f).toFixed(2)}));
 const sw=swings(cs.slice(-80)),lastHi=sw.hi.at(-1)?.p,prevHi=sw.hi.at(-2)?.p,lastLo=sw.lo.at(-1)?.p,prevLo=sw.lo.at(-2)?.p;
 const hh=lastHi>prevHi,hl=lastLo>prevLo,lh=lastHi<prevHi,ll=lastLo<prevLo;
 const bosBull=lastHi&&price>lastHi,bosBear=lastLo&&price<lastLo;
 // FVG: gap between candle i-2 and i
 let fvg=null;for(let i=cs.length-20;i<cs.length;i++){if(cs[i].l>cs[i-2].h)fvg='bullish';if(cs[i].h<cs[i-2].l)fvg='bearish'}
 // Liquidity sweep: wick beyond swing, close back inside
 const sweepBull=lastLo&&last.l<lastLo&&price>lastLo,sweepBear=lastHi&&last.h>lastHi&&price<lastHi;
 // Order block proxy: last opposite candle before strong move
 let ob=null;for(let i=cs.length-15;i<cs.length-1;i++){if(cs[i].c<cs[i].o&&cs[i+1].c>cs[i].h)ob='bullish';if(cs[i].c>cs[i].o&&cs[i+1].c<cs[i].l)ob='bearish'}
 let score=0;const reasons=[];
 const add=(pts,txt)=>{score+=pts;reasons.push(txt)};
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
 const slDist=Math.min(Math.max(a*SL_ATR_MULTIPLIER,price*SL_MIN_PCT),price*SL_MAX_PCT);
 const entry=price,sl=entry-s*slDist,tp1=entry+s*slDist*1,tp2=entry+s*slDist*2,tp3=entry+s*slDist*3;
 const confidence=Math.min(95,Math.round(50+Math.abs(score)/2)); // technical score, NOT a win probability
 const fmt=v=>+v.toFixed(asset==='BTCUSD'?1:2);
 return{id:`${asset}-${tf}-${last.t}-${dir}`,asset,timeframe:tf,direction:dir,entry:fmt(entry),stopLoss:fmt(sl),
  takeProfit1:fmt(tp1),takeProfit2:fmt(tp2),takeProfit3:fmt(tp3),riskReward:'1:1 / 1:2 / 1:3',
  confidenceScore:confidence,score,reasons,status:'ACTIVE',createdAt:new Date(last.t).toISOString(),
  indicators:{ema9:fmt(e9),ema21:fmt(e21),ema50:fmt(e50),rsi:+r.toFixed(1),atr:fmt(a),macd:+m.macd.toFixed(4),macdSignal:+m.signal.toFixed(4),macdHist:+m.hist.toFixed(4),support:fmt(lo),resistance:fmt(hi),fibonacci:fib,structure:hh&&hl?'Bullish HH/HL':lh&&ll?'Bearish LH/LL':'Mista / transição (possível CHOCH a vigiar)',bos:bosBull?'bullish':bosBear?'bearish':null,sweep:sweepBull?'bullish':sweepBear?'bearish':null,fvg,orderBlock:ob}};
}
