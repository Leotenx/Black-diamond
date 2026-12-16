import test from 'node:test';import assert from 'node:assert';import {analyze,atr,SL_ATR_MULTIPLIER,SL_MIN_PCT,SL_MAX_PCT} from './indicators.js';
test('motor gera sinal coerente',()=>{
 const cs=Array.from({length:120},(_,i)=>{const c=100+i*0.5+Math.sin(i/5);return{t:Date.now()+i*900000,o:c-0.2,h:c+0.6,l:c-0.6,c,v:10}});
 const s=analyze('BTCUSD','30m',cs);
 assert.ok(['BUY','SELL'].includes(s.direction));
 assert.ok(s.confidenceScore>=50&&s.confidenceScore<=95);
 if(s.direction==='BUY')assert.ok(s.stopLoss<s.entry&&s.entry<s.takeProfit1&&s.takeProfit1<s.takeProfit3);
 else assert.ok(s.stopLoss>s.entry&&s.entry>s.takeProfit1);
 assert.ok(s.reasons.length>0);
});
test('SL mais longe: 1.6x ATR (+33% vs 1.2x) e TP1/TP2/TP3 a 1:1/1:2/1:3 da nova distância',()=>{
 assert.equal(SL_ATR_MULTIPLIER,1.6);
 assert.ok(SL_ATR_MULTIPLIER/1.2>1.25&&SL_ATR_MULTIPLIER/1.2<1.4,'alargamento entre +25% e +40%');
 assert.equal(SL_MIN_PCT,0.0013);
 assert.equal(SL_MAX_PCT,0.02);
 const cs=Array.from({length:120},(_,i)=>{const c=100+i*0.5+Math.sin(i/5);return{t:Date.now()+i*900000,o:c-0.2,h:c+0.6,l:c-0.6,c,v:10}});
 const s=analyze('BTCUSD','30m',cs);
 const price=cs.at(-1).c;
 const expected=Math.min(Math.max(atr(cs)*SL_ATR_MULTIPLIER,price*SL_MIN_PCT),price*SL_MAX_PCT);
 const slDist=Math.abs(s.entry-s.stopLoss);
 // tolerância = arredondamento BTC a 1 casa decimal em entry/SL/TP
 assert.ok(Math.abs(slDist-expected)<=0.11,`distância SL ${slDist} ≈ 1.6×ATR ${expected}`);
 assert.ok(slDist>atr(cs)*1.2,'mais longe do que o SL antigo de 1.2×ATR');
 assert.ok(Math.abs(Math.abs(s.takeProfit1-s.entry)-slDist)<=0.21,'TP1 a 1× a distância do SL');
 assert.ok(Math.abs(Math.abs(s.takeProfit2-s.entry)-2*slDist)<=0.31,'TP2 a 2× a distância do SL');
 assert.ok(Math.abs(Math.abs(s.takeProfit3-s.entry)-3*slDist)<=0.41,'TP3 a 3× a distância do SL');
 assert.equal(s.riskReward,'1:1 / 1:2 / 1:3');
});
test('SL respeita chão mínimo e teto de segurança',()=>{
 // Velas quase paradas: ATR minúsculo -> manda o chão de 0.13% do preço.
 const flat=Array.from({length:120},(_,i)=>({t:Date.now()+i*900000,o:100,h:100.01,l:99.99,c:100,v:10}));
 const s1=analyze('XAUUSD','30m',flat);
 assert.ok(Math.abs(Math.abs(s1.entry-s1.stopLoss)-100*SL_MIN_PCT)<=0.011,'chão mínimo aplicado');
 // Velas selvagens: ATR enorme -> manda o teto de 2% do preço.
 const wild=Array.from({length:120},(_,i)=>{const c=100+(i%2?8:-8);return{t:Date.now()+i*900000,o:c,h:c+10,l:c-10,c,v:10}});
 const s2=analyze('XAUUSD','30m',wild);
 const price2=wild.at(-1).c;
 assert.ok(Math.abs(Math.abs(s2.entry-s2.stopLoss)-price2*SL_MAX_PCT)<=0.011,'teto de segurança aplicado');
});
