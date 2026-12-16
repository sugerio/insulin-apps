import {blobStore} from './helpers/platform.ts';
import {MIGRATIONS_DIR,splitSql as unstable_splitSqlQuery} from './helpers/platform.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {PDFDocument,PDFName,PDFNumber} from 'pdf-lib';
import app from './helpers/gateway.ts';

test('editor sessions enforce scope and persist immutable template versions with field signing blocked',async()=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
 try {
  const db=await mf.getD1Database('DB');
  for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort()){
   const sql=await readFile(new URL(name,MIGRATIONS_DIR),'utf8');await db.batch(unstable_splitSqlQuery(sql).map(s=>db.prepare(s)));
  }
  const a='local-test-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',b='local-test-key-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const digest=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
  await db.prepare("INSERT INTO tenants(id) VALUES ('a'),('b')").run();
  await db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?, 'a'), (?, 'b')").bind(await digest(a),await digest(b)).run();
  const env={DB:db,ARTIFACTS:await blobStore(mf,'artifacts'),ASSETS:{fetch:async()=>new Response('<html>editor</html>',{headers:{'content-type':'text/html'}})}};
  const req=(path:string,options:RequestInit={})=>app.fetch(new Request('https://esign.example.com'+path,options),env);
  const management=(key:string,body:unknown)=>({method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify(body)});
  // Any origin the host names gets a session bound to it (no list); what isn't an origin is refused.
  assert.equal((await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://elsewhere.example.com'}))).status,201);
  assert.equal((await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com/'}))).status,422);
  assert.equal((await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com',sourceTemplateId:''}))).status,422);
  const created=await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com',roles:['Partner','Seller']}));
  assert.equal(created.status,201,await created.clone().text());const first=await created.json() as any;
  assert.ok(first.sessionId && first.url.includes('#'));assert.match(new URL(first.url).hash,/^#[a-f0-9]{64}$/);assert.equal(new URL(first.url).search,'');assert.ok(!first.url.split('#')[0].includes(new URL(first.url).hash.slice(1)));
  const url=new URL(first.url);assert.equal(url.pathname,`/editor/page/${first.sessionId}`,'the editor page of the app');
  // The page reports who frames it; a frame on an origin the session wasn't made for is refused, and the code stays unused.
  for(const embedder of ['https://evil.example.com',''])assert.equal((await req('/api/public/editor/exchange',{method:'POST',headers:{'content-type':'application/json',origin:'https://esign.example.com'},body:JSON.stringify({pageId:first.sessionId,code:url.hash.slice(1),embedded:true,embedder})})).status,403,embedder||'an unknown embedder');
  assert.equal((await req('/api/public/editor/exchange',management(a,{pageId:first.sessionId,code:first.sessionId}))).status,401);
  const code=url.hash.slice(1);const exchange=()=>req('/api/public/editor/exchange',{method:'POST',headers:{'content-type':'application/json',origin:'https://esign.example.com'},body:JSON.stringify({pageId:first.sessionId,code,embedded:true,embedder:'https://host.example.com'})});
  const race=await Promise.all([exchange(),exchange()]);assert.deepEqual(race.map(r=>r.status).sort(),[200,401]);const token=((await race.find(r=>r.status===200)!.json()) as any).token;
  const editorHeaders={'x-esign-session':token,origin:'https://esign.example.com'};
  assert.equal((await req('/api/public/editor/current',{headers:{...editorHeaders,origin:'https://evil.example.com'}})).status,403);
  const current=await req('/api/public/editor/current',{headers:editorHeaders});assert.deepEqual((await current.json() as any).roles,['Partner','Seller']);
  const pdf=await PDFDocument.create();pdf.addPage();const bytes=await pdf.save();
  const field={id:'field-1',type:'Signature',role:'Partner',page:1,required:true,rect:{x:.1,y:.2,width:.2,height:.1}};
  // Partner signs in two places. Each signature is on its own line: it extends to the right of its box.
  const fields=[field,{...field,id:'field-2',role:'Seller',rect:{...field.rect,x:.4,y:.35}},{...field,id:'field-3',role:'Legal',rect:{...field.rect,x:.7,y:.5}},{...field,id:'field-4',rect:{...field.rect,y:.65}}];
  const invalidForm=(items:unknown[])=>{const f=new FormData();f.set('file',new File([bytes],'test.pdf'));f.set('roles',JSON.stringify(['Partner','Seller','Legal']));f.set('fields',JSON.stringify(items));return f;};
  for(const invalid of [[],[field], [{...field,type:'Text box'},...fields.slice(1)]])assert.equal((await req('/api/public/editor/save',{method:'POST',headers:editorHeaders,body:invalidForm(invalid)})).status,422);
  const missing=await req('/api/public/editor/save',{method:'POST',headers:editorHeaders,body:invalidForm(fields.filter(f=>f.role!=='Partner'))});
  assert.equal(missing.status,422);assert.deepEqual(await missing.json(),{error:'invalid_signing_fields',message:'Role Partner: missing Signature field'});
  // More than can be signed: 21 fields.
  const many=Array.from({length:21},(_,i)=>({...field,id:`many-${i}`,role:['Partner','Seller','Legal'][i%3],rect:{x:(i%7)*.14,y:i*.045,width:.13,height:.04}}));// 77 points wide: a Signature box is at least 72
  const tooMany=await req('/api/public/editor/save',{method:'POST',headers:editorHeaders,body:invalidForm(many)});
  assert.equal(tooMany.status,422);assert.deepEqual(await tooMany.json(),{error:'invalid_signing_fields',message:'At most 20 fields'});
  const form=()=>{const f=new FormData();f.set('file',new File([bytes],'test.pdf',{type:'application/pdf'}));f.set('roles',JSON.stringify(['Partner','Seller','Legal']));f.set('fields',JSON.stringify(fields));return f;};
  const saves=await Promise.all([req('/api/public/editor/save',{method:'POST',headers:editorHeaders,body:form()}),req('/api/public/editor/save',{method:'POST',headers:editorHeaders,body:form()})]);
  assert.deepEqual(saves.map(r=>r.status).sort(),[201,409]);const one=(await saves.find(r=>r.status===201)!.json() as any).id;
  const confirmed=await req(`/api/template-editing-sessions/${first.sessionId}`,{headers:{authorization:`Bearer ${a}`}});assert.equal((await confirmed.json() as any).templateId,one);
  assert.equal((await req(`/api/template-editing-sessions/${first.sessionId}`,{headers:{authorization:`Bearer ${b}`}})).status,404);
  const fieldInfo=await req(`/api/templates/${one}`,{headers:{authorization:`Bearer ${a}`}});const fieldInfoBody=await fieldInfo.json() as any;assert.equal(fieldInfoBody.hasPositionedFields,true);
  // The host previews the placed fields: type, role, page and box only.
  assert.deepEqual(fieldInfoBody.fields,fields.map(f=>({type:f.type,role:f.role,page:f.page,rect:f.rect,required:f.required})));
  assert.equal((await req(`/api/templates/${one}`,{headers:{authorization:`Bearer ${b}`}})).status,404);
  assert.equal((await req('/api/envelopes',{...management(a,{templateId:one,recipients:[{role:'Partner',name:'Ana',email:'ana@example.com'},{role:'Seller',name:'Bo',email:'bo@example.com'},{role:'Legal',name:'Cam',email:'cam@example.com'}]}),headers:{...management(a,{}).headers,'idempotency-key':'fields-1'}})).status,201);
  assert.equal((await req('/api/template-editing-sessions',management(b,{allowedParentOrigin:'https://other.example.com',sourceTemplateId:one}))).status,404);
  const next=await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com',sourceTemplateId:one}));const nextData=await next.json() as any;const nextUrl=new URL(nextData.url);
  const ex2=await req('/api/public/editor/exchange',{method:'POST',headers:{'content-type':'application/json',origin:'https://esign.example.com'},body:JSON.stringify({pageId:nextData.sessionId,code:nextUrl.hash.slice(1)})});const token2=(await ex2.json() as any).token;
  const headers2={'x-esign-session':token2,origin:'https://esign.example.com'};const loaded=await req('/api/public/editor/current',{headers:headers2});const details=await loaded.json() as any;assert.deepEqual(details.fields,fields);assert.deepEqual(details.roles,['Partner','Seller','Legal']);
  const source=await req('/api/public/editor/pdf',{headers:headers2});assert.deepEqual(new Uint8Array(await source.arrayBuffer()),bytes);
  const secondForm=new FormData();secondForm.set('roles',JSON.stringify(details.roles));secondForm.set('fields','[]');assert.equal((await req('/api/public/editor/save',{method:'POST',headers:headers2,body:secondForm})).status,422);secondForm.set('fields',JSON.stringify(fields));const saved=await req('/api/public/editor/save',{method:'POST',headers:headers2,body:secondForm});assert.equal(saved.status,201,await saved.clone().text());const two=(await saved.json() as any).id;assert.notEqual(one,two);
  const emptyInfo=await req(`/api/templates/${two}`,{headers:{authorization:`Bearer ${a}`}});assert.equal((await emptyInfo.json() as any).hasPositionedFields,true);
  const old=await db.prepare('SELECT fields_json FROM templates WHERE id=?').bind(one).first() as any;assert.deepEqual(JSON.parse(old.fields_json),fields);
  const legacyForm=new FormData();legacyForm.set('file',new File([bytes],'legacy.pdf',{type:'application/pdf'}));legacyForm.set('roles','["Signer","signer"]');
  const legacyResponse=await req('/api/templates',{method:'POST',headers:{authorization:`Bearer ${a}`},body:legacyForm});assert.equal(legacyResponse.status,201);const legacy=(await legacyResponse.json() as any).id;assert.deepEqual(((await (await req(`/api/templates/${legacy}`,{headers:{authorization:`Bearer ${a}`}})).json()) as any).fields,[]);const legacyBefore=await db.prepare('SELECT object_key,roles_json,fields_json FROM templates WHERE id=?').bind(legacy).first();
  const legacySessionResponse=await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com',sourceTemplateId:legacy}));assert.equal(legacySessionResponse.status,201);const legacySession=await legacySessionResponse.json() as any;const legacyUrl=new URL(legacySession.url);
  const legacyExchange=await req('/api/public/editor/exchange',{method:'POST',headers:{'content-type':'application/json',origin:'https://esign.example.com'},body:JSON.stringify({pageId:legacySession.sessionId,code:legacyUrl.hash.slice(1)})});const legacyToken=(await legacyExchange.json() as any).token;const legacyHeaders={'x-esign-session':legacyToken,origin:'https://esign.example.com'};
  const legacyCurrent=await req('/api/public/editor/current',{headers:legacyHeaders});assert.deepEqual((await legacyCurrent.json() as any).roles,['Signer','signer']);
  const invalidLegacySave=new FormData();invalidLegacySave.set('roles','["Signer","signer","SIGNER"]');invalidLegacySave.set('fields','[]');assert.equal((await req('/api/public/editor/save',{method:'POST',headers:legacyHeaders,body:invalidLegacySave})).status,422);
  const legacySave=new FormData();legacySave.set('roles','["Signer","signer"]');legacySave.set('fields',JSON.stringify([{...field,id:'upper',role:'Signer'},{...field,id:'lower',role:'signer',rect:{...field.rect,x:.5,y:.5}}]));const legacySaved=await req('/api/public/editor/save',{method:'POST',headers:legacyHeaders,body:legacySave});assert.equal(legacySaved.status,201,await legacySaved.clone().text());const legacyVersion=(await legacySaved.json() as any).id;
  assert.deepEqual(await db.prepare('SELECT object_key,roles_json,fields_json FROM templates WHERE id=?').bind(legacy).first(),legacyBefore);
  for(const id of [legacy,legacyVersion]){const row=await db.prepare('SELECT roles_json,object_key FROM templates WHERE id=?').bind(id).first() as any;assert.deepEqual(JSON.parse(row.roles_json),['Signer','signer']);const object=await env.ARTIFACTS.get(row.object_key);assert.deepEqual(new Uint8Array(await object!.arrayBuffer()),bytes);}
  const emptyEnvelope=await req('/api/envelopes',{...management(a,{templateId:two,recipients:[{role:'Partner',name:'Ana',email:'ana@example.com'},{role:'Seller',name:'Bo',email:'bo@example.com'},{role:'Legal',name:'Cam',email:'cam@example.com'}]}),headers:{...management(a,{}).headers,'idempotency-key':'empty-1'}});assert.equal(emptyEnvelope.status,201,await emptyEnvelope.clone().text());
  // Turned by an angle that isn't a quarter turn, which Esign can't redraw upright (a quarter turn is: editor-prepared-pdf.test.ts).
  const rotated=await PDFDocument.create();rotated.addPage().node.set(PDFName.of('Rotate'),PDFNumber.of(45));
  const rotateSession=await req('/api/template-editing-sessions',management(a,{allowedParentOrigin:'https://host.example.com',roles:['Partner']}));const rotateData=await rotateSession.json() as any;const rotateUrl=new URL(rotateData.url);
  const rotateExchange=await req('/api/public/editor/exchange',{method:'POST',headers:{'content-type':'application/json',origin:'https://esign.example.com'},body:JSON.stringify({pageId:rotateData.sessionId,code:rotateUrl.hash.slice(1)})});const rotateToken=(await rotateExchange.json() as any).token;
  const sameRoleForm=new FormData();sameRoleForm.set('file',new File([bytes],'synthetic.pdf'));sameRoleForm.set('roles','["Partner","Seller"]');sameRoleForm.set('fields',JSON.stringify([field,{...field,id:'field-2',rect:{...field.rect,x:.15}}]));
  assert.equal((await req('/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:sameRoleForm})).status,422,'overlapping same-role fields cannot be saved');
  const overlappingForm=new FormData();overlappingForm.set('file',new File([bytes],'synthetic.pdf'));overlappingForm.set('roles','["Partner","Seller"]');overlappingForm.set('fields',JSON.stringify([field,{...field,id:'field-2',role:'Seller',rect:{...field.rect,x:.15}}]));
  // A refused placement names the fields, by the ids the editor gave them, so the editor can show which.
  const overlapping=await req('/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:overlappingForm});
  assert.deepEqual([overlapping.status,await overlapping.json()],[422,{error:'invalid_pdf_or_fields',reason:'fields_overlap',fields:['field-1','field-2']}],'overlapping cross-role fields cannot be saved');
  const offPageForm=new FormData();offPageForm.set('file',new File([bytes],'synthetic.pdf'));offPageForm.set('roles','["Partner","Seller"]');offPageForm.set('fields',JSON.stringify([field,{...field,id:'field-2',role:'Seller',rect:{...field.rect,x:.9}}]));
  const offPage=await req('/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:offPageForm});
  assert.deepEqual([offPage.status,await offPage.json()],[422,{error:'invalid_pdf_or_fields',reason:'field_off_page',fields:['field-2']}],'a field past its page\'s edge cannot be saved');
  // Every editor save checks each box holds what is drawn in it, now that boxes can be resized: a Date signed box narrower
  // than a date (about 65 points; this one is 30) is refused, naming it. A field beside the signature, on its line, isn't.
  const smallForm=new FormData();smallForm.set('file',new File([bytes],'synthetic.pdf'));smallForm.set('roles','["Partner","Seller"]');smallForm.set('fields',JSON.stringify([field,{...field,id:'field-2',type:'Date signed',role:'Seller',rect:{...field.rect,x:.5,width:.05}}]));
  const small=await req('/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:smallForm});
  assert.deepEqual([small.status,await small.json()],[422,{error:'invalid_pdf_or_fields',reason:'field_too_small',fields:['field-2']}],'a Date signed box too narrow for a date cannot be saved');
  // Refused for the page's rotation, with the role's Signature placed: the save is otherwise valid.
  const rotateForm=new FormData();rotateForm.set('file',new File([await rotated.save()],'rotated.pdf'));rotateForm.set('roles','["Partner"]');rotateForm.set('fields',JSON.stringify([field]));
  const warn=console.warn;console.warn=()=>{};let rotatedSave:Response;try{rotatedSave=await req('/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:rotateForm});}finally{console.warn=warn;}
  assert.deepEqual([rotatedSave.status,await rotatedSave.json()],[422,{error:'invalid_pdf_or_fields',reason:'pdf_page_rotation',page:1}]);
  assert.equal((await req('/api/me',{headers:{'x-esign-session':rotateToken}})).status,401);
  assert.equal((await req('/api/public/editor/current',{headers:{authorization:`Bearer ${a}`}})).status,401);
  const before=(await env.ARTIFACTS.list()).objects.length;
  const brokenDb=new Proxy(db,{get(target,property){if(property==='batch')return async()=>{throw new Error('injected database failure');};const value=Reflect.get(target,property,target);return typeof value==='function'?value.bind(target):value;}});
  const failedForm=new FormData();failedForm.set('file',new File([bytes],'test.pdf'));failedForm.set('roles','["Partner"]');failedForm.set('fields',JSON.stringify([field]));
  const failed=await app.fetch(new Request('https://esign.example.com/api/public/editor/save',{method:'POST',headers:{'x-esign-session':rotateToken,origin:'https://esign.example.com'},body:failedForm}),{...env,DB:brokenDb});assert.equal(failed.status,503);assert.equal((await env.ARTIFACTS.list()).objects.length,before+1,'ambiguous failure preserves uploaded object');
 }finally{await mf.dispose();}
});
