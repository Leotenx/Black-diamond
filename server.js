import http from 'node:http';import fs from 'node:fs';import path from 'node:path';
import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';import {analyze,higherTimeframeFor,trendBias,validateCandles,BOT_VERSION} from './indicators.js';
import {createNewsService} from './news.js';
import {startTelegramCopier} from './telegram-copier.js';
import {createTelegramVip} from './telegram-vip.js';
const root=path.dirname(fileURLToPath(import.meta.url)); // flat: tudo na raiz
const PORT=process.env.PORT||3000, ADMIN=(process.env.ADMIN_EMAIL||'Yakusaladeira6@hotmail.com').toLowerCase();

// ---- Base de dados ----
// Com DATABASE_URL (Postgres do Neon, grátis e persistente): contas, sessões,
// pedidos VIP e desbloqueios ficam guardados para sempre, mesmo que o Render
// adormeça/reinicie. Sem DATABASE_URL: SQLite local (só para testes).
// O Neon é acedido pelo protocolo SQL-over-HTTP dele (POST /sql) com fetch,
// por isso não é preciso instalar drivers nem mudar o build no Render.
const DATABASE_URL=(process.env.DATABASE_URL||'').trim();
const usePg=/^postgres(ql)?:\/\//.test(DATABASE_URL);
let sqlite=null;
if(!usePg){
 const DB_PATH=process.env.DATABASE_PATH||path.join(root,'data.db');
 fs.mkdirSync(path.dirname(DB_PATH),{recursive:true});
 sqlite=new DatabaseSync(DB_PATH);
}
function neonEndpoint(){
 if(process.env.NEON_HTTP_ENDPOINT)return process.env.NEON_HTTP_ENDPOINT; // só para testes
 const host=new URL(DATABASE_URL).hostname.replace('-pooler',''); // HTTP exige host sem -pooler
 return `https://${host}/sql`;
}
async function pgQuery(sql,params){
 const r=await fetch(neonEndpoint(),{method:'POST',
  headers:{'Content-Type':'application/json','Neon-Connection-String':DATABASE_URL},
  body:JSON.stringify({query:sql,params}),signal:AbortSignal.timeout(15000)});
 const j=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error(j.message||`Neon HTTP ${r.status}`);e.code=j.code;throw e}
 return j.rows||[];
}
// q(sqlCom?, params) -> linhas. Converte ? para $1,$2... no Postgres.
async function q(sql,params=[]){
 if(usePg){let i=0;return pgQuery(sql.replace(/\?/g,()=>'$'+(++i)),params)}
 const st=sqlite.prepare(sql);
 return /^\s*select/i.test(sql)?st.all(...params):(st.run(...params),[]);
}
const SCHEMA_PG=[
 `CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY,name TEXT,email TEXT UNIQUE,password TEXT,role TEXT DEFAULT 'FREE',status TEXT DEFAULT 'ACTIVE',created TEXT)`,
 `CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER,created TEXT)`,
 `CREATE TABLE IF NOT EXISTS unlocks(id SERIAL PRIMARY KEY,user_id INTEGER,signal_id TEXT,day TEXT,UNIQUE(user_id,signal_id))`,
 `CREATE TABLE IF NOT EXISTS vip_requests(id SERIAL PRIMARY KEY,user_id INTEGER,status TEXT DEFAULT 'PENDING',created TEXT)`];
const SCHEMA_SQLITE=SCHEMA_PG.map(s=>s.replace('SERIAL PRIMARY KEY','INTEGER PRIMARY KEY'));
let initDone=null;
function initDb(){
 if(!initDone)initDone=(async()=>{for(const s of(usePg?SCHEMA_PG:SCHEMA_SQLITE))await q(s)})()
  .catch(e=>{initDone=null;throw e});
 return initDone;
}
console.log(usePg?'BLACK DIAMOND 5.0: base de dados Neon (persistente)':'BLACK DIAMOND 5.0: SQLite local (sem DATABASE_URL)');

const hashPw=p=>{const s=crypto.randomBytes(16).toString('hex');return s+':'+crypto.scryptSync(p,s,64).toString('hex')};
const checkPw=(p,h)=>{try{const[s,x]=String(h).split(':');return crypto.timingSafeEqual(Buffer.from(x,'hex'),crypto.scryptSync(p,s,64))}catch{return false}};
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:process.env.TIMEZONE||'Europe/Lisbon'}).format(new Date());
const json=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))};
const body=req=>new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch{r({})}})});
async function user(req){const t=(req.headers.cookie||'').match(/bd_session=([^;]+)/)?.[1];if(!t)return null;
 const th=crypto.createHash('sha256').update(t).digest('hex');
 const rows=await q('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?',[th]);
 const u=rows[0]||null;
 // O e-mail do dono é sempre ADMIN: repõe o role se tiver sido alterado
 // (ex.: clicar "VIP" ao lado do próprio nome despromovia o admin e o
 // painel desaparecia). Assim ele recupera o acesso sem recriar conta.
 if(u&&u.email.toLowerCase()===ADMIN&&u.role!=='ADMIN'){
  await q("UPDATE users SET role='ADMIN' WHERE id=?",[u.id]);u.role='ADMIN'}
 return u}
const pub=u=>u&&({id:u.id,name:u.name,email:u.email,role:u.role,status:u.status});
const limit=u=>u.role==='VIP'||u.role==='ADMIN'?15:2;
async function usedToday(u){const rows=await q('SELECT COUNT(*) n FROM unlocks WHERE user_id=? AND day=?',[u.id,day()]);return Number(rows[0]?.n||0)}

// ---- Market data: free public sources, no invented prices ----
const cache=new Map();
const newsService=createNewsService();
function assertCandles(cs,tf){const v=validateCandles(cs,tf,Date.now());
 if(!v.ok)throw new Error('Dados de mercado inválidos/desatualizados: '+v.issues.join('; '))}
// Qualidade de dados 5.0: ordena, remove duplicados e velas incoerentes.
// Velas antigas reais só servem para foto de fecho (allowStale), nunca
// para abrir sinal nem disparar TP/SL.
function cleanCandles(raw){
 const byT=new Map();
 for(const k of raw||[]){
  const c={t:Number(k.t),o:Number(k.o),h:Number(k.h),l:Number(k.l),c:Number(k.c),v:Number(k.v)};
  if([c.t,c.o,c.h,c.l,c.c].every(Number.isFinite)&&c.c>0&&c.h>=Math.max(c.o,c.c)&&c.l<=Math.min(c.o,c.c)&&c.h>=c.l)
   byT.set(c.t,c);
 }
 return[...byT.values()].sort((a,b)=>a.t-b.t);
}
async function candles(asset,tf,opts={}){
 const key=asset+tf;const hit=cache.get(key);if(hit&&Date.now()-hit.at<60000){if(!opts.allowStale)assertCandles(hit.data.candles,tf);return hit.data}
 const interval={'30m':'30m','1h':'1h','4h':'4h','1d':'1d'}[tf];
 const symbols=asset==='BTCUSD'?['BTCUSDT']:['XAUUSDT','PAXGUSDT'];
 let lastErr;
 for(const sym of symbols){
  for(const base of ['https://api.binance.com/api/v3/klines','https://fapi.binance.com/fapi/v1/klines']){
   try{const r=await fetch(`${base}?symbol=${sym}&interval=${interval}&limit=200`,{signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw new Error(r.status);const raw=await r.json();
    const data=cleanCandles(raw.map(k=>({t:k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5]})));
    if(data.length<60)throw new Error('poucos dados');if(!opts.allowStale)assertCandles(data,tf);
    const out={candles:data,source:`Binance pública (${sym})`};cache.set(key,{at:Date.now(),data:out});return out;
   }catch(e){lastErr=e}
  }
 }
 // Fallback: Kraken pública
 try{const pair=asset==='BTCUSD'?'XBTUSD':'PAXGUSD',mins={'30m':30,'1h':60,'4h':240,'1d':1440}[tf];
  const r=await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${mins}`,{signal:AbortSignal.timeout(8000)});
  const j=await r.json();const raw=Object.values(j.result||{}).find(Array.isArray);
  const data=cleanCandles((raw||[]).map(k=>({t:k[0]*1000,o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[6]})));
  if(data.length>=60){if(!opts.allowStale)assertCandles(data,tf);const out={candles:data,source:`Kraken pública (${pair})`};cache.set(key,{at:Date.now(),data:out});return out}
 }catch(e){lastErr=e}
 throw new Error('Fonte de mercado indisponível neste momento');
}
async function signals(){
 const out=[];const now=Date.now();
 for(const asset of['XAUUSD','BTCUSD'])for(const tf of['30m','1h','4h']){
  try{const{candles:cs,source}=await candles(asset,tf);
   // Indicadores na última vela fechada; entrada no preço real atual.
   out.push({...analyze(asset,tf,cs,{now}),source,candles:cs.slice(-80)})}
  catch(e){out.push({asset,timeframe:tf,unavailable:true,error:e.message})}
 }
 return out;
}
// Canal VIP privado Telegram: convite único ao aceitar VIP + até 15 sinais
// VIP/dia no total automáticos (de hora a hora 24h Europe/Lisbon: BTC
// 24h, ouro 08:00–22:00 dias úteis), só nos
// momentos certos (filtro profissional equilibrado em telegram-vip.js:
// sem perseguir RSI extremo, sem preço esticado, timeframe maior
// graduado: forte contra trava, fraco contra só com confiança ≥75). Só com TELEGRAM_BOT_TOKEN + TELEGRAM_VIP_CHANNEL_ID
// no Render; sem eles fica desligado sem partir o site. O público continua
// só com FREE (copiador). getSignal usa o mesmo motor/fontes reais do site:
// se a fonte falhar, lança e nada é publicado (nunca sinal inventado).
async function vipSignal(asset,tf){
 const now=Date.now();
 const{candles:cs,source}=await candles(asset,tf);
 const signal={...analyze(asset,tf,cs,{now}),source,candles:cs.slice(-80)};
 // Confirmação top-down com dados reais: 30m/1h olham para o 4h, o 4h
 // para o diário. Se o timeframe maior falhar, fica marcado indisponível
 // e o filtro não inventa tendência — decide só com o timeframe do sinal.
 const htf=higherTimeframeFor(tf);
 if(htf){
  try{
   const{ candles:hcs,source:hsource}=await candles(asset,htf);
   const higher=analyze(asset,htf,hcs,{now});
   signal.higherTimeframe={timeframe:htf,trend:trendBias(higher),
    direction:higher.direction,score:higher.score,source:hsource};
  }catch{signal.higherTimeframe={timeframe:htf,unavailable:true}}
 }
 return signal;
}
// Velas reais (mesma fonte pública) para a foto do gráfico de cada
// operação VIP, na abertura e depois do fecho (TP3/SL).
async function vipCandles(asset,tf){
 const{candles:cs,source}=await candles(asset,tf,{allowStale:true});
 return{candles:cs.slice(-80),source};
}
// Preço real atual (fecho da vela 30m atual, mesmas fontes públicas) para os
// avisos TP1/TP2/TP3/SL das operações VIP. Fonte falhou = lança, e nenhum
// aviso dispara com preço inventado.
async function vipPrice(asset){
 const{candles:cs,source}=await candles(asset,'30m');
 const price=cs.at(-1)?.c;
 if(!Number.isFinite(price)||price<=0)throw new Error('Preço indisponível neste momento');
 assertCandles(cs,'30m'); // preço stale não dispara TP/SL
 return{price,source};
}
const telegramVip=createTelegramVip({q,env:process.env,getSignal:vipSignal,getPrice:vipPrice,getCandles:vipCandles,getBlackout:(at)=>newsService.getBlackout(at)});
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
export const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://x'),p=url.pathname;
 try{
  if(p.startsWith('/api/'))await initDb();
  if(p==='/api/register'&&req.method==='POST'){const{name,email,password}=await body(req);
   if(!name||!/@/.test(email||'')||(password||'').length<8)return json(res,400,{error:'Nome, e-mail válido e palavra-passe com 8+ caracteres.'});
   const role=email.toLowerCase()===ADMIN?'ADMIN':'FREE';
   try{await q('INSERT INTO users(name,email,password,role,created) VALUES(?,?,?,?,?)',[name,email.toLowerCase(),hashPw(password),role,new Date().toISOString()])}
   catch(e){if(e.code==='23505'||/unique|duplicate/i.test(e.message))return json(res,409,{error:'E-mail já registado.'});throw e}
   return json(res,201,{ok:true,message:'Conta criada. Faz login.'})}
  if(p==='/api/login'&&req.method==='POST'){const{email,password}=await body(req);
   const u=(await q('SELECT * FROM users WHERE email=?',[(email||'').toLowerCase()]))[0];
   if(!u||!checkPw(password||'',u.password))return json(res,401,{error:'E-mail ou palavra-passe errados.'});
   if(u.status==='SUSPENDED')return json(res,403,{error:'Conta suspensa. Contacta @leotenx no Telegram.'});
   if(u.email.toLowerCase()===ADMIN&&u.role!=='ADMIN'){
    await q("UPDATE users SET role='ADMIN' WHERE id=?",[u.id]);u.role='ADMIN'}
   const t=crypto.randomBytes(32).toString('hex');
   await q('INSERT INTO sessions VALUES(?,?,?)',[crypto.createHash('sha256').update(t).digest('hex'),u.id,new Date().toISOString()]);
   res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':`bd_session=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`});
   return res.end(JSON.stringify({user:pub(u)}))}
  if(p==='/api/logout'){const t=(req.headers.cookie||'').match(/bd_session=([^;]+)/)?.[1];
   if(t)await q('DELETE FROM sessions WHERE token=?',[crypto.createHash('sha256').update(t).digest('hex')]).catch(()=>{});
   res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'bd_session=; Path=/; Max-Age=0'});return res.end('{"ok":true}')}
  if(p==='/api/me'){const u=await user(req);
   // Link único do canal VIP só para quem já é VIP/ADMIN (aceite e pago).
   const vipInviteLink=u&&(u.role==='VIP'||u.role==='ADMIN')?await telegramVip.getInviteForUser(u.id):null;
   return json(res,200,{user:pub(u),usedToday:u?await usedToday(u):0,limit:u?limit(u):2,
    vipInviteLink,vipChannelConfigured:telegramVip.enabled})}
  if(p==='/api/market'){return json(res,200,{version:BOT_VERSION,signals:await signals(),at:new Date().toISOString()})}
  if(p==='/api/news'){const[news,calendar]=await Promise.all([newsService.getNews(),newsService.getCalendar()]);return json(res,200,{version:BOT_VERSION,news,calendar,at:new Date().toISOString()})}
  if(p==='/api/unlock'&&req.method==='POST'){const u=await user(req);if(!u)return json(res,401,{error:'Faz login primeiro.'});
   const{signalId}=await body(req);
   const already=(await q('SELECT 1 AS x FROM unlocks WHERE user_id=? AND signal_id=?',[u.id,signalId]))[0];
   if(!already&&await usedToday(u)>=limit(u))return json(res,403,{error:u.role==='FREE'?'Limite FREE atingido: 2 sinais/dia. VIP vitalício 160 € dá até 15/dia.':'Limite VIP atingido: 15 sinais/dia.'});
   if(!already)await q('INSERT INTO unlocks(user_id,signal_id,day) VALUES(?,?,?)',[u.id,signalId,day()]);
   const all=await signals();const sig=all.find(s=>s.id===signalId);
   if(!sig)return json(res,404,{error:'Sinal já não está ativo. Atualiza a página.'});
   return json(res,200,{signal:sig,usedToday:await usedToday(u),limit:limit(u)})}
  if(p==='/api/vip-request'&&req.method==='POST'){const u=await user(req);if(!u)return json(res,401,{error:'Faz login primeiro.'});
   await q('INSERT INTO vip_requests(user_id,created) VALUES(?,?)',[u.id,new Date().toISOString()]);
   return json(res,201,{ok:true,message:'Pedido registado. Envia 160 € para Revolut @leomonde e fala com @leotenx no Telegram. O VIP só ativa após confirmação manual.'})}
  if(p.startsWith('/api/admin/')){const u=await user(req);if(!u||u.role!=='ADMIN')return json(res,403,{error:'Só administrador.'});
   if(p==='/api/admin/users')return json(res,200,{version:BOT_VERSION,vipChannelConfigured:telegramVip.enabled,vipStats:await telegramVip.getStats(),
     users:await q('SELECT u.id,u.name,u.email,u.role,u.status,u.created,i.invite_link FROM users u LEFT JOIN vip_invites i ON i.user_id=u.id ORDER BY u.id DESC')
      .catch(()=>q('SELECT id,name,email,role,status,created FROM users ORDER BY id DESC')),
     requests:await q("SELECT r.id,r.user_id,r.status,r.created,u.name,u.email FROM vip_requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC")});
   const b=await body(req);
   if(p==='/api/admin/set-role'){
    if(!['FREE','VIP'].includes(b.role))return json(res,400,{error:'Role inválido.'});
    const target=(await q('SELECT * FROM users WHERE id=?',[b.userId]))[0];
    if(!target)return json(res,404,{error:'Utilizador não encontrado.'});
    if(target.email.toLowerCase()===ADMIN||target.role==='ADMIN')
     return json(res,400,{error:'O administrador não pode ser despromovido.'});
    await q('UPDATE users SET role=? WHERE id=?',[b.role,b.userId]);
    if(b.role==='VIP'){await q("UPDATE vip_requests SET status='APPROVED' WHERE user_id=?",[b.userId]);
     // Aceite = pagamento confirmado pelo admin: gera o convite único do
     // canal VIP privado e devolve-o para o admin enviar ao cliente (fica
     // também guardado para o cliente ver no dashboard). Se o Telegram
     // falhar, o VIP fica ativo na mesma e o admin pode gerar outra vez.
     const invite=await telegramVip.createInviteForUser({...target,role:'VIP'});
     return json(res,200,{ok:true,vipInviteLink:invite.link||null,
      vipChannelConfigured:telegramVip.enabled,vipInviteError:invite.ok?null:invite.error})}
    // Despromoção: revoga o convite guardado ainda não usado.
    await telegramVip.revokeInviteForUser(b.userId);
    return json(res,200,{ok:true})}
   if(p==='/api/admin/vip-invite'){
    const target=(await q('SELECT * FROM users WHERE id=?',[b.userId]))[0];
    if(!target)return json(res,404,{error:'Utilizador não encontrado.'});
    if(target.role!=='VIP'&&target.role!=='ADMIN')
     return json(res,400,{error:'Só utilizadores VIP aceites recebem convite do canal privado.'});
    const invite=await telegramVip.createInviteForUser(target);
    if(!invite.ok)return json(res,invite.configured?502:503,
     {error:invite.error||'Não consegui gerar o convite VIP.',vipChannelConfigured:telegramVip.enabled});
    return json(res,200,{ok:true,vipInviteLink:invite.link,vipChannelConfigured:true})}
   if(p==='/api/admin/set-status'){await q('UPDATE users SET status=? WHERE id=?',[b.status,b.userId]);return json(res,200,{ok:true})}
  }
  // static
  // flat: estáticos na raiz, só whitelist (nunca servir server.js, data.db, .env)
  const STATIC={'/':'index.html','/index.html':'index.html','/manifest.webmanifest':'manifest.webmanifest','/sw.js':'sw.js','/logo.jpg':'logo.jpg'};
  const file=STATIC[p];if(!file){res.writeHead(404);return res.end('404')}
  const fp=path.join(root,file);
  if(!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){res.writeHead(404);return res.end('404')}
  res.writeHead(200,{'Content-Type':mime[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);
 }catch(e){json(res,500,{error:e.message})}
});
if(process.argv[1]===fileURLToPath(import.meta.url)){
 initDb().catch(e=>console.error('Erro a preparar a base de dados:',e.message));
 server.listen(PORT,()=>console.log(`BLACK DIAMOND 5.0 em http://localhost:${PORT}`));
 // Bot copiador Telegram: corre neste mesmo serviço (sem worker separado),
 // usando a mesma camada q/BD. Só arranca com TELEGRAM_BOT_TOKEN definido
 // (colado no Render Environment, nunca no código/GitHub/chat). Sem token,
 // regista o aviso e o site funciona exatamente igual.
 if((process.env.TELEGRAM_BOT_TOKEN||'').trim()){
  try{startTelegramCopier({q,env:process.env})}
  catch(e){console.error('Bot copiador Telegram não arrancou (site continua):',e.message)}
 }else{
  console.log('[bot-copiador] desligado: TELEGRAM_BOT_TOKEN não definido. '+
   'O site funciona normalmente; cola o token no Render (Environment) para ativar.');
 }
 // Canal VIP privado: arranca sempre (regista aviso se faltar token/ID).
 try{telegramVip.start()}
 catch(e){console.error('Canal VIP Telegram não arrancou (site continua):',e.message)}
}
