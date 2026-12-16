// A signer fills in a Text field in Chrome: its label on the document and in the panel, a box to type into,
// the server's preview drawn in the field, and what they typed recorded with the signature. Alongside it, a long name in a
// narrow Signature box is drawn smaller, inside the box (v3), so the field beside it on its line is never covered.
// Synthetic data; headless Chrome against the app in-process.
import {blobStore} from './helpers/platform.ts';
import {MIGRATIONS_DIR,splitSql} from './helpers/platform.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {createServer as createViteServer} from 'vite';
import {Miniflare} from 'miniflare';
import {PDFDocument} from 'pdf-lib';
import app from './helpers/gateway.ts';
import {withLocalTestOtp} from './helpers/local-otp-display.ts';
import {TEXT_RENDERER,TYPED_SIGNATURE_FONT} from '../src/app/server/esign/field-render.ts';
const chrome=process.env.ESIGN_TEST_CHROME ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

test('Chrome: a signer types into a labelled Text field, beside two signatures on one line, and signs',{skip:!chrome,timeout:120000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'esign-text-field-browser-'));
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
 const db=await mf.getD1Database('DB');
 for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort())await db.batch(splitSql(await readFile(new URL(name,MIGRATIONS_DIR),'utf8')).map(s=>db.prepare(s)));
 const secret='test-key-0123456789-abcdefghijklmnopqrstuvwxyz',digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),n=>n.toString(16).padStart(2,'0')).join('');
 await db.prepare("INSERT INTO tenants (id) VALUES ('a')").run();await db.prepare("INSERT INTO api_keys (key_hash,tenant_id) VALUES (?,'a')").bind(digest).run();
 const env={DB:db,ARTIFACTS:await blobStore(mf,'artifacts'),TEST_MAIL:await blobStore(mf,'test-mail'),SIGNING_PAGE_ORIGINS:'http://127.0.0.1:5173',OTP_KEY:'local-test-pepper-at-least-32-bytes',TEST_SEAL_KEY:'local-test-seal-key-at-least-32-bytes'};
 const req=(path:string,init:RequestInit={})=>app.fetch(new Request('http://127.0.0.1:8787'+path,init),env),mgmt={authorization:`Bearer ${secret}`};
 const post=(body:unknown,headers:Record<string,string>)=>({method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
 // On one line: Ana's Signature, narrow (78 points, just over the 72 a Signature box may be), then Marcus's; below, Ana's
 // Text field labelled Printed name.
 const fields=[
  {id:'ana-sig',type:'Signature',role:'ana',page:1,required:true,rect:{x:.1,y:.7,width:.13,height:.06}},
  {id:'marcus-sig',type:'Signature',role:'marcus',page:1,required:true,rect:{x:.23,y:.7,width:.3,height:.06}},
  {id:'printed',type:'Text',role:'ana',page:1,required:true,rect:{x:.1,y:.8,width:.5,height:.05},label:'Printed name'},
 ];
 const pdf=await PDFDocument.create();pdf.addPage([600,800]);const form=new FormData();form.set('file',new File([await pdf.save()],'synthetic.pdf'));form.set('roles','["ana","marcus"]');form.set('fields',JSON.stringify(fields));
 const created=await req('/api/templates',{method:'POST',headers:mgmt,body:form});assert.equal(created.status,201,await created.clone().text());const template=await created.json();
 const envelope=await (await req('/api/envelopes',post({templateId:template.id,recipients:[{role:'ana',name:'Alexandra Montgomery',email:'ana@example.com'},{role:'marcus',name:'Marcus',email:'marcus@example.com'}]},{...mgmt,'idempotency-key':'text-browser'}))).json();
 assert.equal((await req(`/api/envelopes/${envelope.id}/prepare`,{method:'POST',headers:mgmt})).status,204);
 const task=(await (await req(`/api/envelopes/${envelope.id}`,{headers:mgmt})).json()).tasks[0];
 const vite=await createViteServer({configFile:false,root:resolve('.'),appType:'spa',server:{middlewareMode:true,hmr:false}});
 const proxy=createServer(async(request,res)=>{try{const url=new URL(request.url!);if(url.origin==='http://127.0.0.1:5173'&&!url.pathname.startsWith('/api/')){request.url=url.pathname+url.search;vite.middlewares(request,res);return;}if(url.origin!=='http://127.0.0.1:8787'&&url.origin!=='http://127.0.0.1:5173'){res.writeHead(403).end();return;}const parts:Buffer[]=[];for await(const part of request)parts.push(Buffer.from(part));const body=Buffer.concat(parts);let response=await app.fetch(new Request(url,{method:request.method,headers:request.headers as HeadersInit,...(body.length?{body}:{})}),env);if(request.method==='POST'&&url.pathname==='/api/public/signing/otp')response=await withLocalTestOtp(response,env.TEST_MAIL);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}catch{res.writeHead(500).end();}});
 proxy.listen(0,'127.0.0.1');await once(proxy,'listening');const port=(proxy.address() as import('node:net').AddressInfo).port;
 const browser=spawn(chrome!,['--headless=new','--window-size=1280,1100','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0',`--user-data-dir=${temp}/chrome`,`--proxy-server=http://127.0.0.1:${port}`,'--proxy-bypass-list=<-loopback>','about:blank'],{stdio:'ignore'});
 let ws:WebSocket|undefined;
 try{
  let debugPort='';for(let i=0;i<200;i++){try{debugPort=(await readFile(join(temp,'chrome/DevToolsActivePort'),'utf8')).split('\n')[0]!;break;}catch{if(browser.exitCode!==null)throw new Error('Chrome exited');await sleep(100);}}assert.ok(debugPort);
  const target=await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`,{method:'PUT'})).json() as {webSocketDebuggerUrl:string};ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((done,fail)=>{ws!.onopen=()=>done();ws!.onerror=()=>fail(new Error('CDP unavailable'));});
  let seq=0;const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>();ws.onmessage=event=>{const m=JSON.parse(String(event.data));if(m.id&&pending.has(m.id)){const p=pending.get(m.id)!;pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}};
  const call=(method:string,params:Record<string,unknown>={})=>new Promise<any>((done,fail)=>{const id=++seq;pending.set(id,{resolve:done,reject:fail});ws!.send(JSON.stringify({id,method,params}));});
  const evaluate=async(expression:string)=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;};
  const wait=async(expression:string,label:string)=>{const end=Date.now()+30000;while(Date.now()<end){const value=await evaluate(expression);if(value)return value;await sleep(100);}throw new Error(`Timed out: ${label}: ${await evaluate('document.body.innerText')}`);};
  const click=(name:string)=>evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(name)}&&!b.disabled)?.click()`);
  const type=(selector:string,value:string)=>evaluate(`(()=>{const x=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,${JSON.stringify(value)});x.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const view=await (await req(`/api/envelopes/${envelope.id}/tasks/${task.id}/recipient-view`,post({signedInEmail:task.recipientEmail,origin:'http://127.0.0.1:5173'},mgmt))).json();
  await call('Page.navigate',{url:`http://127.0.0.1:5173/sign#code=${view.code}`});
  await wait("[...document.querySelectorAll('button')].some(b=>b.textContent==='Continue'&&!b.disabled)",'session');await click('Continue');
  const otp=await wait("document.body.innerText.match(/Local test verification code: (\\d{6})/)?.[1]",'OTP');
  await type('input',otp);await click('Verify code');await wait("Boolean(document.querySelector('input[aria-label=\"Full name\"]'))",'name input');
  // The Text field is listed by its label, with a box to type into; on the document, its button says the label too.
  assert.match(await evaluate("document.querySelector('[aria-label=\"Your fields\"]').textContent"),/Printed name · page 1 \*/);
  assert.equal(await evaluate("document.querySelector('[data-apply-field=\"printed\"]').textContent"),'Printed name*');
  // Selecting it on the document goes to its box in the panel.
  await evaluate("document.querySelector('[data-apply-field=\"printed\"]').click()");
  await wait("document.activeElement?.id==='esign-text-printed'",'the field\'s box is focused');
  // Characters a field can't show are refused with a reason; then a printed name is typed, previewed and drawn in the field.
  await type('#esign-text-printed','Zoë');await wait("document.querySelector('#esign-text-printed-error')?.textContent==='Use English letters, digits and common punctuation.'",'undrawable text says why');
  await type('#esign-text-printed','Alexandra Montgomery');await wait("!!document.querySelector('[data-signature-field=\"printed\"] img')",'the text is drawn in its field');
  await evaluate("document.querySelector('[data-apply-field=\"ana-sig\"]').click()");await wait("!!document.querySelector('[data-signature-field=\"ana-sig\"] img')",'the signature preview');
  // A long name in the narrow box: drawn smaller, inside it, so Marcus's box beside it on the line stays clear.
  const placed=await evaluate(`(()=>{const box=document.querySelector('[data-signature-field="ana-sig"]').getBoundingClientRect(),img=document.querySelector('[data-signature-field="ana-sig"] img').getBoundingClientRect(),next=document.querySelector('[data-signature-field="marcus-sig"]');return {box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom},img:{left:img.left,right:img.right,top:img.top,bottom:img.bottom},marcus:next&&next.getBoundingClientRect().left};})()`);
  assert.ok(placed.img.right<=placed.box.right+1&&placed.img.left>=placed.box.left-1,`inside its box: ${JSON.stringify(placed)}`);
  assert.ok(Math.abs(placed.img.bottom-placed.box.bottom)<1.5,'on its box\'s bottom edge');
  await evaluate("document.querySelector('input[aria-label=\"Consent to sign\"]').click()");
  await wait("[...document.querySelectorAll('button')].some(b=>b.textContent==='Sign document'&&!b.disabled)",'sign enabled');await click('Sign document');
  await wait("/recorded/.test(document.body.innerText)",'signature accepted');
  const render=JSON.parse((await db.prepare('SELECT render_json FROM signatures').first<{render_json:string}>())!.render_json) as {fields:{id:string;type:string;value:string;renderer:{name:string};geometry:{x:number;width:number}}[]};
  const printed=render.fields.find(f=>f.id==='printed')!,signature=render.fields.find(f=>f.id==='ana-sig')!;
  assert.deepEqual([printed.type,printed.value,printed.renderer.name],['Text','Alexandra Montgomery',TEXT_RENDERER]);
  assert.equal(signature.renderer.name,TYPED_SIGNATURE_FONT);assert.ok(signature.geometry.x+signature.geometry.width<=.23*600+1e-9,'recorded inside its box, clear of the signature beside it');
 }finally{ws?.close();browser.kill('SIGTERM');await Promise.race([once(browser,'exit'),sleep(3000)]).catch(()=>{});await new Promise<void>(done=>proxy.close(()=>done()));await vite.close();await mf.dispose();}
});
