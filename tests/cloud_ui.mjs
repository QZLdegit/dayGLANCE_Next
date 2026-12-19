// Run after npm run build. Pass Playwright's package path if it is not installed locally.
// Two real UI bundles and two in-memory SQLite databases. All network requests intercepted.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {openDatabase} from '../packages/database/node.mjs';
import {Store} from '../packages/database/store.ts';
const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true});
let stallMobileRead=false;
const phrase=crypto.randomUUID(),slots=[null,null],requests=[0,0],keys=['',''];
const databases=[openDatabase(':memory:'),openDatabase(':memory:')];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
const url='https://appassets.androidplatform.net/';
async function client(i){
 const page=await browser.newPage(i?{viewport:{width:393,height:830},isMobile:true,hasTouch:true}:{});
 page.setDefaultTimeout(6000);
 page.on('pageerror',e=>console.error(e.message));
 await page.route('**/*',async route=>{
   if(!route.request().url().startsWith(url))return route.abort();
   const file=route.request().url().slice(url.length);
   if(file==='db'){
     const [op,k,args]=route.request().postDataJSON();
     const db=databases[i];
     const value=op==='query'?db.query(k,args):db.batch(args);
     return route.fulfill({json:{value}});
   }
   if(file==='')return route.fulfill({contentType:'text/html; charset=utf-8',body:
     readFileSync('build/app/index.html','utf8').replace("connect-src 'none'","connect-src 'self'")});
   if(['app.js','app.css'].includes(file))return route.fulfill({path:'build/app/'+file});
   return route.abort();
 });
 await page.exposeFunction('mockDav',async (action,p={})=>{
   if(action==='syncSeed')return {key:phrase};
   if(action==='davStatus')return {saved:true};
   if(action==='autoKey')return {key:keys[i]};
   if(action==='setAutoKey'){keys[i]=p.key;return {};}
   if(action==='readSlot'){
     requests[i]++;
     if(i===1&&stallMobileRead){
       await pause(1200);
       return {error:'network timeout'};
     }
     const text=slots[p.own?i:1-i];
     return text?{text}:{empty:true};
   }
   if(action==='sendPack'){slots[i]=p.text;return {};}
   return {};
 });
 await page.addInitScript(mobile=>{
   function storage(action,k,args){
     const xhr=new XMLHttpRequest();
     xhr.open('POST','/db',false);
     xhr.setRequestHeader('Content-Type','application/json');
     xhr.send(JSON.stringify([action,k,args]));
     return xhr.responseText;
   }
   if(mobile)window.androidHost={
     systemDark:()=>false,theme:()=>{},
     storage:(a,k,args)=>storage(a,k,JSON.parse(args)),
     request:async(id,a,json)=>window.syncReply(id,JSON.stringify(await window.mockDav(a,JSON.parse(json))))
   };
   else window.desktop={ai:window.mockDav,query:(k,args=[])=>JSON.parse(storage('query',k,args)).value,
     batch:args=>storage('batch','',args)};
 },i===1);
 await page.goto(url);
 await page.locator('footer button').waitFor();
 return page;
}
async function pull(page,dy=130){
 const cdp=await page.context().newCDPSession(page);
 const touch=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y?[{x:174,y}]:[]});
 await touch('touchStart',242);
 for(const ratio of [.25,.6,1])await touch('touchMove',242+ratio*dy);
 if(dy>=76)await page.getByText('松开同步',{exact:true}).waitFor();
 await touch('touchEnd');await cdp.detach();
}
async function enable(p){

 await click(p,'开启自动同步');
 await p.locator('.cloud-sync [role=status]').filter({hasText:'同步完成'}).waitFor();
}
async function add(p,title){
 await click(p,'新建待办');
 await p.getByLabel('标题',{exact:true}).fill(title);
 await p.locator('dialog form button.primary').click();
 await p.getByRole('button',{name:'标记完成'}).waitFor();
}
try{
 const desk=await client(0),phone=await client(1);
 await pause(1500);
 assert.ok(requests.every(n=>n>=2));
 console.log('PASS both devices auto-sync with saved login and no passphrase');
 const idle=requests[1];
 await pull(phone,35);await pause(250);
 assert.equal(requests[1],idle);
 console.log('PASS short pull ignored');
 await click(phone,'今日');await click(phone,'待办');
 await add(desk,'测试取件');
 await pause(2500);
 assert.ok(slots[0]&&!slots[0].includes('测试取件'));
 await pull(phone);
 await phone.getByText('测试取件',{exact:true}).waitFor();
 await phone.screenshot({path:'evidence/m5/simulated-pull.png'});
 console.log('PASS save triggers encrypted auto push, mobile pull receives');
 await desk.keyboard.press('Escape');
 await phone.getByText('测试取件',{exact:true}).click();
 stallMobileRead=true;
 await click(phone,'标记完成');
 await phone.locator('footer').getByText(/同步失败/).waitFor();
 assert.equal(new Store(databases[1]).items()[0].data.status,'completed');
 assert.equal(new Store(databases[0]).items()[0].data.status,'pending');
 stallMobileRead=false;
 await phone.evaluate(()=>window.dispatchEvent(new Event('online')));
 await phone.locator('footer').getByText(/已同步/).waitFor();
 console.log('PASS delayed mobile timeout keeps local change and reconnect retries');
 await desk.evaluate(()=>window.dispatchEvent(new Event('online')));
 await pause(1800);
 assert.equal(new Store(databases[0]).items()[0].data.status,'completed');
 console.log('PASS mobile completion propagates on desktop reconnect');
 const last=requests[1];
 await phone.reload();await pause(1800);
 assert.ok(requests[1]>last);
 const at=requests[1];
 await phone.evaluate(()=>window.dispatchEvent(new Event('dayresume')));await pause(1000);
 assert.ok(requests[1]>at);
 await phone.locator('footer button').click();
 await click(phone,'关闭自动同步');
 await phone.getByText('开启自动同步',{exact:true}).waitFor();
 assert.equal(keys[1],'');
 const after=requests[1];
 await phone.reload();await pause(1800);assert.equal(requests[1],after);
 console.log('PASS start, resume, disable, restart without requests');
 await pull(phone);await phone.locator('.cloud-sync').waitFor();
 await enable(phone);
 console.log('PASS manual re-enable without entering a code');
}finally{await browser.close();for(const db of databases)db.close();}
