import {blobStore} from './helpers/platform.ts';
import {MIGRATIONS_DIR,splitSql as unstable_splitSqlQuery} from './helpers/platform.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {PDFDocument} from 'pdf-lib';
import app from './helpers/gateway.ts';
import {finalizeEnvelopeStep,processEnvelopeStep} from '../src/app/server/esign/envelope-completion.ts';

test('isolated HTTP flow with Title and Date signed fields binds role input, server date and exact retry',async()=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
 try{
  const db=await mf.getD1Database('DB'),bucket=await blobStore(mf,'artifacts'),mail=await blobStore(mf,'test-mail');
  for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort()){const sql=await readFile(new URL(name,MIGRATIONS_DIR),'utf8');await db.batch(unstable_splitSqlQuery(sql).map(s=>db.prepare(s)));}
  const key='local-test-key-0123456789-abcdefghijklmnopqrstuvwxyz',origin='https://host.example.com',hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))).toString('hex');
  await db.batch([db.prepare("INSERT INTO tenants (id) VALUES ('a')"),db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,'a')").bind(hash)]);
  const env={DB:db,ARTIFACTS:bucket,TEST_MAIL:mail,SIGNING_PAGE_ORIGINS:origin,OTP_KEY:'local-test-pepper-at-least-32-bytes',TEST_SEAL_KEY:'local-test-seal-key-at-least-32-bytes'};
  const req=(path:string,init:RequestInit={})=>app.fetch(new Request('http://localhost'+path,init),env),mgmt={authorization:`Bearer ${key}`};
  const post=(body:unknown,headers:Record<string,string>)=>({method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
  const count=async()=>(await db.prepare('SELECT count(*) AS n FROM signatures').first<{n:number}>())!.n;
  const pdf=await PDFDocument.create();pdf.addPage([600,800]);const form=new FormData();form.set('file',new File([await pdf.save()],'synthetic.pdf'));form.set('roles','["ana","marcus"]');
  const template=await (await req('/api/templates',{method:'POST',headers:mgmt,body:form})).json();
  const fields=[{id:'a',type:'Signature',role:'ana',page:1,required:true,rect:{x:.05,y:.1,width:.25,height:.08}},{id:'date',type:'Date signed',role:'ana',page:1,required:true,rect:{x:.35,y:.1,width:.4,height:.08}},{id:'title',type:'Title',role:'ana',page:1,required:true,rect:{x:.05,y:.3,width:.4,height:.08}},{id:'b',type:'Signature',role:'marcus',page:1,required:true,rect:{x:.05,y:.7,width:.25,height:.08}},{id:'title-b',type:'Title',role:'marcus',page:1,required:true,rect:{x:.35,y:.7,width:.4,height:.08}},{id:'date-b',type:'Date signed',role:'marcus',page:1,required:true,rect:{x:.05,y:.85,width:.4,height:.08}}];
  const setFields=(value:unknown)=>db.batch([db.prepare('UPDATE templates SET fields_json=? WHERE id=?').bind(JSON.stringify(value),template.id),db.prepare('UPDATE envelopes SET fields_json=? WHERE template_id=? AND fields_json IS NOT NULL').bind(JSON.stringify(value),template.id)]);
  await setFields(fields);
  const body={templateId:template.id,recipients:[{role:'ana',name:'Ana',email:'ana@example.com'},{role:'marcus',name:'Marcus',email:'marcus@example.com'}]},headers={...mgmt,'idempotency-key':'v3-http'};
  const created=await req('/api/envelopes',post(body,headers));assert.equal(created.status,201,'the Worker accepts Date signed and Title');const envelope=await created.json();assert.equal((await req(`/api/envelopes/${envelope.id}/prepare`,{method:'POST',headers:mgmt})).status,204);
  const tasks=(await (await req(`/api/envelopes/${envelope.id}`,{headers:mgmt})).json()).tasks;let previous='';
  for(let i=0;i<2;i++){
   const view=await (await req(`/api/envelopes/${envelope.id}/tasks/${tasks[i].id}/recipient-view`,post({signedInEmail:tasks[i].recipientEmail,origin},mgmt))).json(),session=await (await req('/api/public/page-sessions/exchange',post({code:view.code},{origin}))).json(),h={origin,'x-esign-session':session.token};
   const sent=await (await req('/api/public/signing/otp',post({},h))).json(),message=await (await mail.get(`test-mail/${sent.messageId}.json`))!.json() as {otp:string};assert.equal((await req('/api/public/signing/otp/verify',post({otp:message.otp},h))).status,204);
   const current=await (await req('/api/public/signing/current',{headers:h})).json();assert.deepEqual(current.fields,fields.filter(f=>f.role===(i?'marcus':'ana')));assert.equal(current.v3,true);if(i)assert.equal(current.sha256,previous);
   const fieldId=i?'date-b':'date';

   // The date preview is the server's UTC date; nothing about it is stored.
   const date=await req('/api/public/signing/preview',post({fieldId},h));assert.equal(date.status,200);assert.equal(date.headers.get('content-type'),'image/png');
   const previewDate=date.headers.get('x-preview-text')!;assert.match(previewDate,/^\d{4}-\d{2}-\d{2}$/);assert.equal(previewDate,new Date().toISOString().slice(0,10));
   assert.equal(date.headers.get('x-date-preview-id'),null);assert.match(date.headers.get('access-control-expose-headers')!,/X-Preview-Text/);
   const datePreviews={[fieldId]:previewDate};
   if(!i){
    assert.equal((await req('/api/public/signing/preview',post({fieldId:'date',text:'client'},h))).status,422);assert.equal((await req('/api/public/signing/preview',post({fieldId:'title',text:'Director'},h))).status,200);const tooLong=await req('/api/public/signing/preview',post({fieldId:'title',text:'X'.repeat(128)},h));assert.equal(tooLong.status,422,'unrenderably small title must not receive a preview');assert.equal((await tooLong.json()).error,'title_does_not_fit');assert.equal((await req('/api/public/signing/preview',post({fieldId:'title',text:'X'.repeat(27)},h))).status,200,'fixed-size title fits');assert.equal((await req('/api/public/signing/preview',post({fieldId:'title',text:'X'.repeat(28)},h))).status,422,'title exceeding fixed width is rejected');
    await setFields(fields.map(f=>f.id==='title'?{...f,rect:{...f.rect,width:.02}}:f));const tooSmall=await req('/api/public/signing/preview',post({fieldId:'title',text:'X'},h));assert.equal(tooSmall.status,422,'unsupported physical field must not receive a preview');assert.match((await tooSmall.json()).error,/invalid_preview|title_does_not_fit/);await setFields(fields);
    await setFields(fields.map(f=>f.id==='date'?{...f,rect:{...f.rect,height:.02}}:f));
    assert.equal((await req('/api/public/signing/preview',post({fieldId:'date'},h))).status,422,'fixed date must fit before preview');
    assert.equal((await req('/api/public/signing/sign',post({artifactId:current.id,artifactHash:current.sha256,consent:true,title:'Director',signatures:{a:'ANA',title:'Director'},datePreviews},h))).status,409,'date must fit before signing');
    assert.equal(await count(),0);await setFields(fields);
    await setFields(fields.map(f=>f.id==='a'?{...f,rect:{...f.rect,width:.04}}:f.id==='date'?{...f,rect:{...f.rect,x:.12}}:f));
    // A long name in a narrow box beside another field: drawn inside its box, made smaller, never over the date.
    const narrow=await req('/api/public/signing/preview',post({fieldId:'a',text:'Alexander'},h));assert.equal(narrow.status,200,'a long name is drawn smaller in a narrow box');
    assert.ok(Math.abs(Number(narrow.headers.get('X-Signature-Width'))-1)<1e-9,'exactly its box\'s width');assert.ok(Number(narrow.headers.get('X-Signature-Height'))<1);
    assert.ok(Math.abs(Number(narrow.headers.get('X-Signature-Top'))+Number(narrow.headers.get('X-Signature-Height'))-1)<1e-9,'on the box\'s bottom edge');
    assert.equal((await req('/api/public/signing/sign',post({artifactId:current.id,artifactHash:current.sha256,consent:true,title:'Director',signatures:{a:'Alexander',title:'Director'},signaturePreviews:{a:'0'.repeat(64)},datePreviews},h))).status,409);
    assert.equal(await count(),0);
    await setFields(fields.map(f=>f.id==='a'?{...f,rect:{...f.rect,x:.95,width:.05}}:f));
    // At the page's right edge: drawn inside the box, so never off the page.
    const edge=await req('/api/public/signing/preview',post({fieldId:'a',text:'Alexander'},h));assert.equal(edge.status,200,'a signature at the page\'s edge stays in its box');
    assert.ok(Number(edge.headers.get('X-Signature-Width'))<=1+1e-9);
    await setFields(fields);
   }else assert.equal((await req('/api/public/signing/preview',post({fieldId:'title',text:'Director'},h))).status,422,'another role\'s field gets no preview');
   const signatureId=i?'b':'a',signaturePreview=await req('/api/public/signing/preview',post({fieldId:signatureId,text:i?'MARCUS':'ANA'},h));assert.equal(signaturePreview.status,200);const titleId=i?'title-b':'title',titlePreview=await req('/api/public/signing/preview',post({fieldId:titleId,text:i?'Manager':'Director'},h));assert.equal(titlePreview.status,200);const base={artifactId:current.id,artifactHash:current.sha256,consent:true,title:i?'Manager':'Director',signaturePreviews:{[signatureId]:signaturePreview.headers.get('X-Signature-Preview')},textPreviews:{[titleId]:titlePreview.headers.get('X-Text-Preview')}},values=i?{b:'MARCUS','title-b':'Manager'}:{a:'ANA',title:'Director'};
   if(i)assert.equal((await req('/api/public/signing/sign',post({...base,signatures:{b:'MARCUS','title-b':'Manager',title:'wrong'},datePreviews},h))).status,409,'only the signer\'s own fields');
   else{const missing=await req('/api/public/signing/sign',post({...base,signatures:{a:'ANA'},datePreviews},h));assert.equal(missing.status,422,'a required Title field must be filled in');assert.deepEqual(await missing.json(),{error:'required_fields_missing',fields:['title']});}
   assert.equal((await req('/api/public/signing/sign',post({...base,title:'Someone else',signatures:values,datePreviews},h))).status,422,'Title field and Review title must match');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:{...values,[fieldId]:previewDate},datePreviews},h))).status,409,'the date is never taken from the signer');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values},h))).status,409,'the previewed date is required');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews:{[fieldId]:'forged'}},h))).status,409,'a malformed date is rejected');
   // A page showing another day's date is told to refresh it.
   const stale=await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews:{[fieldId]:'2000-01-01'}},h));assert.equal(stale.status,409);assert.equal((await stale.json()).error,'date_changed');
   assert.equal(await count(),i);
   await setFields(fields.map(f=>f.id===fieldId?{...f,rect:{...f.rect,x:f.rect.x+.01}}:f));assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews},h))).status,409,'a changed template invalidates the previews');await setFields(fields);
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews,textPreviews:{}},h))).status,409,'title preview binding is required');
   const before=Date.now();const signed=await Promise.all([req('/api/public/signing/sign',post({...base,signatures:values,datePreviews,now:0},h)),req('/api/public/signing/sign',post({...base,signatures:values,datePreviews,now:0},h))]);const after=Date.now();assert.deepEqual(signed.map(r=>r.status),[202,202]);const first=await signed[0].json(),second=await signed[1].json(),id=first.id;assert.equal(second.id,id,'concurrent identical signing returns one committed fact');
   assert.equal(await count(),i+1);
   assert.equal((await (await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews},h))).json()).id,id,'an exact retry returns the same signature');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews:{[fieldId]:'2000-01-01'}},h))).status,409,'a retry repeats the date that was drawn');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:{...values,[i?'b':'title']:'Changed'},datePreviews},h))).status,409);
   const row=(await db.prepare('SELECT * FROM signatures WHERE id=?').bind(id).first<any>())!;const facts=JSON.parse(row.facts_json),render=JSON.parse(row.render_json);
   assert.equal(row.status,'PENDING');assert.equal(row.sequence,i+1);assert.equal(render.kind,'fields');assert.equal(facts.recipientEmail,i?'marcus@example.com':'ana@example.com');
   assert.ok(facts.consentedAt>=before&&facts.consentedAt<=after&&facts.consentedAt>=facts.otpVerifiedAt);
   assert.equal(render.fields.find((f:any)=>f.id===fieldId).value,previewDate,'date artwork must exactly match the server preview');
   assert.deepEqual(render.fields.map((f:any)=>f.id),fields.filter(f=>f.role===(i?'marcus':'ana')).map(f=>f.id));
   assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');
   const output=(await db.prepare('SELECT output_sha256 AS sha256,output_artifact_id FROM signatures WHERE id=?').bind(id).first<{sha256:string;output_artifact_id:string}>())!,objectKey=`envelopes/${envelope.id}/${output.output_artifact_id}.pdf`;
   const saved=await (await bucket.get(objectKey))!.arrayBuffer();await bucket.put(objectKey,'tampered');
   assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processing_failed');
   assert.equal((await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews},h))).status,409,'a changed signed PDF fails closed');
   await bucket.put(objectKey,saved);assert.equal((await (await req('/api/public/signing/sign',post({...base,signatures:values,datePreviews},h))).json()).id,id);
   previous=output.sha256;
  }
 }finally{await mf.dispose();}
});

test('a signer with only a Date signed field is asked, signs with no Signature, and the envelope completes',async()=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
 try{
  const db=await mf.getD1Database('DB'),bucket=await blobStore(mf,'artifacts'),mail=await blobStore(mf,'test-mail');
  for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort()){const sql=await readFile(new URL(name,MIGRATIONS_DIR),'utf8');await db.batch(unstable_splitSqlQuery(sql).map(s=>db.prepare(s)));}
  const key='local-test-key-0123456789-abcdefghijklmnopqrstuvwxyz',origin='https://host.example.com',hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))).toString('hex');
  await db.batch([db.prepare("INSERT INTO tenants (id) VALUES ('a')"),db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,'a')").bind(hash)]);
  const env={DB:db,ARTIFACTS:bucket,TEST_MAIL:mail,SIGNING_PAGE_ORIGINS:origin,OTP_KEY:'local-test-pepper-at-least-32-bytes',TEST_SEAL_KEY:'local-test-seal-key-at-least-32-bytes'};
  const req=(path:string,init:RequestInit={})=>app.fetch(new Request('http://localhost'+path,init),env),mgmt={authorization:`Bearer ${key}`};
  const post=(body:unknown,headers:Record<string,string>)=>({method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
  const pdf=await PDFDocument.create();pdf.addPage([600,800]);
  const fields=[{id:'sig',type:'Signature',role:'holder',page:1,required:true,rect:{x:.05,y:.1,width:.4,height:.08}},{id:'date',type:'Date signed',role:'company',page:1,required:true,rect:{x:.05,y:.5,width:.4,height:.08}}];
  const form=new FormData();form.set('file',new File([await pdf.save()],'synthetic.pdf'));form.set('roles','["holder","company"]');form.set('fields',JSON.stringify(fields));
  const uploaded=await req('/api/templates',{method:'POST',headers:mgmt,body:form});assert.equal(uploaded.status,201,await uploaded.clone().text());const template=await uploaded.json();
  const created=await req('/api/envelopes',post({templateId:template.id,recipients:[{role:'holder',name:'Ana',email:'ana@example.com'},{role:'company',name:'Marcus',email:'marcus@example.com'}]},{...mgmt,'idempotency-key':'date-only'}));assert.equal(created.status,201,await created.clone().text());const envelope=await created.json();
  assert.equal((await req(`/api/envelopes/${envelope.id}/prepare`,{method:'POST',headers:mgmt})).status,204);
  const shown=async()=>(await req(`/api/envelopes/${envelope.id}`,{headers:mgmt})).json() as Promise<any>;
  const tasks=(await shown()).tasks;assert.equal(tasks.length,2,'both are asked');
  for(const [i,field] of fields.entries()){
   const view=await (await req(`/api/envelopes/${envelope.id}/tasks/${tasks[i].id}/recipient-view`,post({signedInEmail:tasks[i].recipientEmail,origin},mgmt))).json(),session=await (await req('/api/public/page-sessions/exchange',post({code:view.code},{origin}))).json(),h={origin,'x-esign-session':session.token};
   const sent=await (await req('/api/public/signing/otp',post({},h))).json(),message=await (await mail.get(`test-mail/${sent.messageId}.json`))!.json() as {otp:string};assert.equal((await req('/api/public/signing/otp/verify',post({otp:message.otp},h))).status,204);
   const current=await (await req('/api/public/signing/current',{headers:h})).json();assert.deepEqual(current.fields,[field]);
   const preview=await req('/api/public/signing/preview',post({fieldId:field.id,...(i?{}:{text:'ANA'})},h));assert.equal(preview.status,200);
   const base={artifactId:current.id,artifactHash:current.sha256,consent:true},body=i?{...base,signatures:{},datePreviews:{date:preview.headers.get('x-preview-text')}}:{...base,signatures:{sig:'ANA'},signaturePreviews:{sig:preview.headers.get('X-Signature-Preview')}};
   const signed=await req('/api/public/signing/sign',post(body,h));assert.equal(signed.status,202,await signed.clone().text());
   assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');
  }
  const render=JSON.parse((await db.prepare('SELECT render_json FROM signatures WHERE sequence=2').first<{render_json:string}>())!.render_json);
  assert.deepEqual(render.fields.map((f:any)=>f.type),['Date signed']);
  assert.equal(await finalizeEnvelopeStep(env,'a',envelope.id),'finalized');assert.equal((await shown()).status,'COMPLETED');
  assert.deepEqual((await shown()).tasks.map((t:any)=>t.status),['SIGNED','SIGNED']);
 }finally{await mf.dispose();}
});
