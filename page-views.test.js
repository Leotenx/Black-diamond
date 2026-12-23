import test from 'node:test';import assert from 'node:assert';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawn} from 'node:child_process';

test('visualizações: hoje/total/únicos só no Admin, Admin não conta',async(t)=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bd-views-'));
 const port=20000+Math.floor(Math.random()*20000);
 const child=spawn(process.execPath,['server.js'],{
  cwd:path.dirname(new URL(import.meta.url).pathname),
  env:{...process.env,PORT:String(port),DATABASE_URL:'',
   DATABASE_PATH:path.join(dir,'data.db'),ADMIN_EMAIL:'admin@exemplo.pt',
   TELEGRAM_BOT_TOKEN:'',TELEGRAM_VIP_CHANNEL_ID:'',TELEGRAM_VIP_PUBLISH:'0'},
  stdio:['ignore','pipe','pipe']});
 t.after(()=>{child.kill();fs.rmSync(dir,{recursive:true,force:true})});
 const base=`http://127.0.0.1:${port}`;
 const call=async(p,{method='GET',body,cookie}={})=>{
  const r=await fetch(base+p,{method,
   headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
   body:body?JSON.stringify(body):undefined});
  return{status:r.status,data:await r.json().catch(()=>({})),
   cookie:(r.headers.get('set-cookie')||'').split(';')[0]}};
 for(let i=0;i<50;i++){try{if((await fetch(base+'/')).ok)break}catch{}
  await new Promise(r=>setTimeout(r,100))}

 // Visitante 1 abre 2x (mesmo cookie), visitante 2 abre 1x.
 const v1=await call('/api/page-view',{method:'POST',body:{}});
 assert.equal(v1.data.counted,true);assert.match(v1.cookie,/bd_visitor=[a-f0-9]{32}/);
 await call('/api/page-view',{method:'POST',body:{},cookie:v1.cookie});
 await call('/api/page-view',{method:'POST',body:{}});

 // Sem login não vê estatísticas.
 assert.equal((await call('/api/admin/users')).status,403);

 await call('/api/register',{method:'POST',body:{name:'Admin',email:'admin@exemplo.pt',password:'password-admin'}});
 const admin=await call('/api/login',{method:'POST',body:{email:'admin@exemplo.pt',password:'password-admin'}});
 // A visita do próprio Admin não conta.
 const own=await call('/api/page-view',{method:'POST',body:{},cookie:admin.cookie});
 assert.equal(own.data.counted,false);

 const d=await call('/api/admin/users',{cookie:admin.cookie});
 assert.equal(d.status,200);
 assert.deepEqual(
  {today:d.data.pageViews.today,uniquesToday:d.data.pageViews.uniquesToday,
   total:d.data.pageViews.total,uniquesTotal:d.data.pageViews.uniquesTotal},
  {today:3,uniquesToday:2,total:3,uniquesTotal:2});

 assert.equal(d.data.pageViews.last7.length,7);
 assert.equal(d.data.pageViews.last7.at(-1).views,3);
 assert.equal(d.data.unlocksToday,0);
 // Suspender bloqueia login; reativar volta a deixar entrar.
 await call('/api/register',{method:'POST',body:{name:'Cliente',email:'cliente@exemplo.pt',password:'password-cliente'}});
 const users2=await call('/api/admin/users',{cookie:admin.cookie});
 const cid=users2.data.users.find(u=>u.email==='cliente@exemplo.pt').id;
 assert.equal((await call('/api/admin/set-status',{method:'POST',cookie:admin.cookie,body:{userId:cid,status:'SUSPENDED'}})).status,200);
 assert.equal((await call('/api/login',{method:'POST',body:{email:'cliente@exemplo.pt',password:'password-cliente'}})).status,403);
 await call('/api/admin/set-status',{method:'POST',cookie:admin.cookie,body:{userId:cid,status:'ACTIVE'}});
 assert.equal((await call('/api/login',{method:'POST',body:{email:'cliente@exemplo.pt',password:'password-cliente'}})).status,200);

 const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8');
 assert.match(html,/Visualizações da página \(só Admin\)/);
 assert.match(html,/fetch\('\/api\/page-view'/);
 assert.match(html,/adminSearch/);
 assert.match(html,/Últimos 7 dias/);
 assert.match(html,/Pedidos VIP pendentes/);
});
