import http from 'node:http';import fs from 'node:fs';import path from 'node:path';
import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';import {analyze,higherTimeframeFor,trendBias,validateCandles,BOT_VERSION} from './indicators.js';
import {createNewsService} from './news.js';
import {createMarketData,sourceClassFor} from './market-data.js';
import {startTelegramCopier} from './telegram-copier.js';
import {createTelegramVip} from './telegram-vip.js';
import {runBacktest} from './backtest.js';
import {buildRadar,buildMacroBriefing,buildOperationalPlan} from './radar.js';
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
 `CREATE TABLE IF NOT EXISTS vip_requests(id SERIAL PRIMARY KEY,user_id INTEGER,status TEXT DEFAULT 'PENDING',created TEXT)`,
 // Visualizações da página (só Admin vê): uma linha por abertura da
 // página, visitante = hash de cookie aleatório (sem IP nem nome).
 `CREATE TABLE IF NOT EXISTS page_views(id SERIAL PRIMARY KEY,day TEXT,visitor TEXT,path TEXT,created TEXT)`];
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
// Cartão público nunca leva Entry/SL/TP (nem no JSON): níveis só na
// resposta de /api/unlock, depois de login e dentro do limite do plano.
const publicSignal=sig=>{if(!sig||sig.unavailable)return sig;
 const{entry,stopLoss,takeProfit1,takeProfit2,takeProfit3,...rest}=sig;
 return{...rest,levelsLocked:true}};
const limit=u=>u.role==='VIP'||u.role==='ADMIN'?15:2;
async function usedToday(u){const rows=await q('SELECT COUNT(*) n FROM unlocks WHERE user_id=? AND day=?',[u.id,day()]);return Number(rows[0]?.n||0)}
// Visualizações: hoje/total e visitantes únicos (cookie bd_visitor).
async function pageViewStats(){
 const[tot,td,rows]=await Promise.all([
  q('SELECT COUNT(*) n,COUNT(DISTINCT visitor) u FROM page_views'),
  q('SELECT COUNT(*) n,COUNT(DISTINCT visitor) u FROM page_views WHERE day=?',[day()]),
  q('SELECT day,COUNT(*) n,COUNT(DISTINCT visitor) u FROM page_views GROUP BY day ORDER BY day DESC LIMIT 7')]);
 const byDay=new Map(rows.map(r=>[r.day,{day:r.day,views:Number(r.n||0),uniques:Number(r.u||0)}]));
 const last7=[];const base=new Date(day()+'T12:00:00Z');
 for(let i=6;i>=0;i--){const d=new Date(base.getTime()-i*86400e3).toISOString().slice(0,10);
  last7.push(byDay.get(d)||{day:d,views:0,uniques:0})}
 return{day:day(),today:Number(td[0]?.n||0),uniquesToday:Number(td[0]?.u||0),
  total:Number(tot[0]?.n||0),uniquesTotal:Number(tot[0]?.u||0),last7}}

// ---- Market data: free public sources, no invented prices ----
// Ouro primário OKX pública XAU-USDT-SWAP; PAXG só fallback com aviso
// (market-data.js). BTC Binance pública com fallback Kraken.
const marketData=createMarketData();
const candles=(asset,tf,opts)=>marketData.candles(asset,tf,opts);
function assertCandles(cs,tf){const v=validateCandles(cs,tf,Date.now());
 if(!v.ok)throw new Error('Dados de mercado inválidos/desatualizados: '+v.issues.join('; '))}
async function signals(){
 const out=[];const now=Date.now();
 for(const asset of['XAUUSD','BTCUSD'])for(const tf of['30m','1h','4h']){
  try{const{candles:cs,source,sourceClass,sourceWarning}=await candles(asset,tf);
   // Indicadores na última vela fechada; entrada no preço real atual.
   // Etiquetas BUY/SELL do gráfico do site: só operações reais do
   // journal VIP (direção+hora de abertura, sem Entry/SL/TP públicos
   // e sem repaint). Journal indisponível = sem etiquetas, nunca
   // etiquetas inventadas a partir do indicador atual.
   const markers=await telegramVip.getJournalMarkers(asset,tf)
     .then(ms=>ms.map(m=>({direction:m.direction,at:m.at}))).catch(()=>[]);
   out.push({...analyze(asset,tf,cs,{now}),source,sourceClass,sourceWarning,candles:cs.slice(-80),markers})}
  catch(e){out.push({asset,timeframe:tf,unavailable:true,error:e.message})}
 }
 return out;
}
// Canal VIP privado Telegram: convite único ao aceitar VIP + até 15 sinais
// VIP/dia no total automáticos (de hora a hora 24h Europe/Lisbon: BTC
// 24h, ouro 08:00–22:00 dias úteis), só nos
// padrão confirmado (telegram-vip.js: dois ativos/janela diurna,
// máx. 2 abertas/1 por ativo, SEM filtro de qualidade — abre só com
// padrão das fotos/candles confirmado a favor e nenhum contra;
// blackout USD e dados válidos mantêm-se). Só com TELEGRAM_BOT_TOKEN + TELEGRAM_VIP_CHANNEL_ID
// no Render; sem eles fica desligado sem partir o site. O público continua
// só com FREE (copiador). getSignal usa o mesmo motor/fontes reais do site:
// se a fonte falhar, lança e nada é publicado (nunca sinal inventado).
async function vipSignal(asset,tf){
 const now=Date.now();
 const{candles:cs,source,sourceClass,sourceWarning}=await candles(asset,tf);
 const signal={...analyze(asset,tf,cs,{now}),source,sourceClass,sourceWarning,candles:cs.slice(-80)};
 // Confirmação top-down com dados reais: 30m/1h olham para o 4h, o 4h
 // para o diário. Se o timeframe maior falhar, fica marcado indisponível
 // e nada inventa tendência — HTF é só informação, já não bloqueia.
 const htf=higherTimeframeFor(tf);
 if(htf){
  try{
   const{ candles:hcs,source:hsource}=await candles(asset,htf,{sourceClass});
   const higher=analyze(asset,htf,hcs,{now});
   signal.higherTimeframe={timeframe:htf,trend:trendBias(higher),
    direction:higher.direction,score:higher.score,source:hsource};
  }catch{signal.higherTimeframe={timeframe:htf,unavailable:true}}
 }
 return signal;
}
// Velas reais (mesma fonte pública) para a foto do gráfico de cada
// operação VIP, na abertura e depois do fecho (TP3/SL).
async function vipCandles(asset,tf,preferredSource=null,opts={}){
 const{candles:cs,source,sourceClass,sourceWarning}=await candles(asset,tf,
  {allowStale:opts.allowStale!==false,sourceClass:sourceClassFor(preferredSource)});
 return{candles:cs.slice(-80),source,sourceClass,sourceWarning};
}
// Preço real atual (fecho da vela 30m atual, mesmas fontes públicas) para os
// avisos TP1/TP2/TP3/SL das operações VIP. Fonte falhou = lança, e nenhum
// aviso dispara com preço inventado.
async function vipPrice(asset,preferredSource=null){
 const{candles:cs,source,sourceClass,sourceWarning}=await candles(asset,'30m',
  {sourceClass:sourceClassFor(preferredSource)});
 const price=cs.at(-1)?.c;
 if(!Number.isFinite(price)||price<=0)throw new Error('Preço indisponível neste momento');
 assertCandles(cs,'30m'); // preço stale não dispara TP/SL
 return{price,source,sourceClass,sourceWarning};
}
// Notícias RSS + calendário/blackout: instanciar antes do VIP e de
// /api/news (sem isto, newsService fica undefined e a aba parte).
const newsService=createNewsService();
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
  // Conta 1 visualização por abertura da página (beacon do index).
  // Admin não conta (é o dono a ver o painel); keep-awake/crawlers sem
  // JavaScript não disparam o beacon. Visitante único = cookie
  // aleatório de 1 ano, guardado só como hash — sem IP.
  if(p==='/api/page-view'&&req.method==='POST'){
   const u=await user(req);
   if(u&&u.role==='ADMIN')return json(res,200,{ok:true,counted:false});
   let vid=(req.headers.cookie||'').match(/bd_visitor=([a-f0-9]{32})/)?.[1];
   const headers={'Content-Type':'application/json'};
   if(!vid){vid=crypto.randomBytes(16).toString('hex');
    headers['Set-Cookie']=`bd_visitor=${vid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=31536000`}
   const visitor=crypto.createHash('sha256').update(vid).digest('hex');
   await q('INSERT INTO page_views(day,visitor,path,created) VALUES(?,?,?,?)',
    [day(),visitor,'/',new Date().toISOString()]);
   res.writeHead(200,headers);return res.end('{"ok":true,"counted":true}')}
  if(p==='/api/me'){const u=await user(req);
   // Link único do canal VIP só para quem já é VIP/ADMIN (aceite e pago).
   const vipInviteLink=u&&(u.role==='VIP'||u.role==='ADMIN')?await telegramVip.getInviteForUser(u.id):null;
   return json(res,200,{user:pub(u),usedToday:u?await usedToday(u):0,limit:u?limit(u):2,
    vipInviteLink,vipChannelConfigured:telegramVip.enabled})}
  if(p==='/api/aprendizagem-avancada'){
   const u=await user(req);
   res.setHeader('Cache-Control','no-store');
   if(!u)return json(res,401,{error:'Faz login primeiro. Aprendizagem avançada é só para VIP autenticado.'});
   if(u.role!=='VIP'&&u.role!=='ADMIN')
    return json(res,403,{error:'Aprendizagem avançada só para VIP. A parte básica é grátis.'});
   const fp=path.join(root,'aprendizagem-avancada.html');
   if(!fs.existsSync(fp))return json(res,503,{error:'Aprendizagem avançada indisponível neste momento.'});
   return json(res,200,{html:fs.readFileSync(fp,'utf8')})}
  if(p==='/api/market'){return json(res,200,{version:BOT_VERSION,signals:(await signals()).map(publicSignal),at:new Date().toISOString()})}
  if(p==='/api/news'){const[news,calendar]=await Promise.all([newsService.getNews(),newsService.getCalendar()]);return json(res,200,{version:BOT_VERSION,news,calendar,at:new Date().toISOString()})}
  // Radar/briefing/plano: SÓ VIP pago (regra 23 dez) — FREE não tem
  // radar, só 2 sinais/dia e o grupo grátis do Telegram. Gate no
  // servidor (não só esconder no site): anónimo 401, FREE 403, e
  // nenhum dado do radar sai antes da verificação.
  if(p==='/api/radar'){
   const u=await user(req);res.setHeader('Cache-Control','no-store');
   if(!u)return json(res,401,{error:'Faz login primeiro. O radar é só para VIP pago. FREE: 2 sinais/dia no grupo grátis do Telegram, sem radar.'});
   if(u.role!=='VIP'&&u.role!=='ADMIN')
    return json(res,403,{error:'Radar só para VIP pago. FREE: 2 sinais/dia no grupo grátis do Telegram, sem radar. VIP vitalício 160 €: mensagem a @leotenx.'});
   const[all,news,calendar]=await Promise.all([signals(),newsService.getNews(),newsService.getCalendar()]);
   const now=Date.now();
   return json(res,200,{version:BOT_VERSION,at:new Date(now).toISOString(),
    radar:buildRadar(all,news,calendar,now),briefing:buildMacroBriefing(news,calendar,now),
    plans:all.filter(x=>!x.unavailable).map(x=>buildOperationalPlan(x,{calendar,now,revealLevels:false}))})}
  if(p==='/api/plan'&&req.method==='POST'){
   // Plano operacional vai com o radar: também só VIP pago.
   const pu=await user(req);res.setHeader('Cache-Control','no-store');
   if(!pu)return json(res,401,{error:'Faz login primeiro. Radar e plano operacional são só para VIP pago.'});
   if(pu.role!=='VIP'&&pu.role!=='ADMIN')
    return json(res,403,{error:'Radar e plano operacional só para VIP pago. FREE: 2 sinais/dia no grupo grátis do Telegram, sem radar.'});
   const{signalId,capital,riskPct,eurUsd}=await body(req);
   const cap=Number(capital),risk=Number(riskPct),fx=Number(eurUsd);
   if(!(cap>0)||!(risk>0)||risk>100)return json(res,400,{error:'Indica capital (>0) e risco por operação em % (0–100).'});
   if(!(fx>0.2&&fx<5))return json(res,400,{error:'Indica a cotação EUR/USD atual (ex.: 1.05) para converter o risco em euros.'});
   const[all,calendar,u]=await Promise.all([signals(),newsService.getCalendar(),user(req)]);
   const sig=all.find(x=>x.id===signalId);
   if(!sig)return json(res,404,{error:'Sinal já não está ativo. Atualiza a página.'});
   // Níveis do plano só para quem já desbloqueou este sinal.
   const unlocked=u?Boolean((await q('SELECT 1 AS x FROM unlocks WHERE user_id=? AND signal_id=?',[u.id,signalId]))[0]):false;
   return json(res,200,{version:BOT_VERSION,plan:buildOperationalPlan(sig,{capital:cap,riskPct:risk,eurUsd:fx,calendar,now:Date.now(),revealLevels:unlocked})})}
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
   return json(res,201,{ok:true,message:'Pedido registado. 1. Manda mensagem a @leotenx no Telegram. 2. Envia 160 € de entrada vitalício conforme as instruções dele. 3. Acesso VIP após confirmação.'})}
  if(p.startsWith('/api/admin/')){const u=await user(req);if(!u||u.role!=='ADMIN')return json(res,403,{error:'Só administrador.'});
   if(p==='/api/admin/users')return json(res,200,{version:BOT_VERSION,vipChannelConfigured:telegramVip.enabled,vipStats:await telegramVip.getStats(),execution:telegramVip.executionStatus(),pageViews:await pageViewStats().catch(()=>null),
     unlocksToday:Number((await q('SELECT COUNT(*) n FROM unlocks WHERE day=?',[day()]).catch(()=>[]))[0]?.n||0),
     users:await q('SELECT u.id,u.name,u.email,u.role,u.status,u.created,i.invite_link FROM users u LEFT JOIN vip_invites i ON i.user_id=u.id ORDER BY u.id DESC')
      .catch(()=>q('SELECT id,name,email,role,status,created FROM users ORDER BY id DESC')),
     requests:await q("SELECT r.id,r.user_id,r.status,r.created,u.name,u.email FROM vip_requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC")});
   if(p==='/api/admin/backtest'){
    const asset=['XAUUSD','BTCUSD'].includes(url.searchParams.get('asset'))?url.searchParams.get('asset'):'XAUUSD';
    const tf=['30m','1h','4h'].includes(url.searchParams.get('tf'))?url.searchParams.get('tf'):'1h';
    const hist=await marketData.history(asset,tf,4);
    return json(res,200,{version:BOT_VERSION,execution:telegramVip.executionStatus(),
     backtest:runBacktest({asset,timeframe:tf,candles:hist.candles,source:hist.source}),
     sourceWarning:hist.sourceWarning});}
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
   if(p==='/api/admin/set-status'){
    if(!['ACTIVE','SUSPENDED'].includes(b.status))return json(res,400,{error:'Estado inválido.'});
    const target=(await q('SELECT * FROM users WHERE id=?',[b.userId]))[0];
    if(!target)return json(res,404,{error:'Utilizador não encontrado.'});
    if(target.role==='ADMIN')return json(res,400,{error:'O administrador não pode ser suspenso.'});
    await q('UPDATE users SET status=? WHERE id=?',[b.status,b.userId]);
    if(b.status==='SUSPENDED')await q('DELETE FROM sessions WHERE user_id=?',[b.userId]).catch(()=>{});
    return json(res,200,{ok:true})}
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
