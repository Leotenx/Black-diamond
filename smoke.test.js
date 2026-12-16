import test from 'node:test';import assert from 'node:assert';import {analyze} from './indicators.js';
test('motor gera sinal coerente',()=>{
 const cs=Array.from({length:120},(_,i)=>{const c=100+i*0.5+Math.sin(i/5);return{t:Date.now()+i*900000,o:c-0.2,h:c+0.6,l:c-0.6,c,v:10}});
 const s=analyze('BTCUSD','15m',cs);
 assert.ok(['BUY','SELL'].includes(s.direction));
 assert.ok(s.confidenceScore>=50&&s.confidenceScore<=95);
 if(s.direction==='BUY')assert.ok(s.stopLoss<s.entry&&s.entry<s.takeProfit1&&s.takeProfit1<s.takeProfit3);
 else assert.ok(s.stopLoss>s.entry&&s.entry>s.takeProfit1);
 assert.ok(s.reasons.length>0);
});
