// Text fields: a field its signer fills in with what they type, such as a printed name, a company or an
// address, labelled to say what to type. Assigned to a role like the other fields, required or optional, and drawn in its
// box as Title text is. The model, the renderer and the whole signing flow over HTTP. Synthetic data, in-process.
import {blobStore} from './helpers/platform.ts';
import {MIGRATIONS_DIR,splitSql} from './helpers/platform.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {PDFDocument} from 'pdf-lib';
import app from './helpers/gateway.ts';
import {assertEditorSigningFields,captureFields,FieldPlacementError,InvalidFieldInput,validateFields,validateTemplateFields,type TemplateField} from '../src/app/server/esign/fields.ts';
import {assertTextRoom,fieldRenderer,TEXT_RENDERER} from '../src/app/server/esign/field-render.ts';

const rect=(x:number,y:number,width=.4,height=.06)=>({x,y,width,height});
const sig:TemplateField={id:'sig',type:'Signature',role:'ana',page:1,required:true,rect:rect(.05,.1,.3,.08)};
const printed:TemplateField={id:'printed',type:'Text',role:'ana',page:1,required:true,rect:rect(.05,.3),label:'Printed name'};
const notes:TemplateField={id:'notes',type:'Text',role:'ana',page:1,required:false,rect:rect(.5,.3)};

test('a Text field is one its signer fills in: kept with its label, signed with a typed value, refused without one when required',()=>{
 // Stored as given: a Text field keeps its label; another type's label is not kept, as before.
 const [s,p,n,t]=validateTemplateFields([sig,printed,notes,{id:'title',type:'Title',role:'ana',page:1,required:true,rect:rect(.05,.5),label:'ignored'}],['ana'],1);
 assert.deepEqual([s,p,n],[sig,printed,notes]);assert.equal('label' in t!,false);
 for(const label of ['',' Printed name','x'.repeat(81),'Tab\there'])assert.throws(()=>validateTemplateFields([sig,{...printed,label}],['ana'],1),/Invalid text field/,JSON.stringify(label));
 // Signers sign it: the editor saves it, and the signing page accepts it.
 assert.doesNotThrow(()=>assertEditorSigningFields([sig,printed,notes],['ana']));
 assert.equal(validateFields([sig,printed,notes],['ana'],1).length,3);
 // What the signer typed is captured, printable ASCII trimmed, 1 to 128 characters; an optional one may be left empty.
 const captured=captureFields([sig,printed,notes],['ana'],1,'ana',Date.UTC(2026,11,15),{sig:'Ana',printed:'Ana Example'});
 assert.deepEqual(captured.fields.map(f=>[f.id,f.type,f.text]),[['sig','Signature','Ana'],['printed','Text','Ana Example']]);
 assert.throws(()=>captureFields([sig,printed],['ana'],1,'ana',0,{sig:'Ana'}),InvalidFieldInput,'a required Text field needs a value');
 for(const text of ['',' Ana','Zoë','x'.repeat(129),7])assert.throws(()=>captureFields([sig,printed],['ana'],1,'ana',0,{sig:'Ana',printed:text}),InvalidFieldInput,JSON.stringify(text));
 // Drawn as Title text is (the current text renderer), and a box must hold at least one letter.
 assert.equal(fieldRenderer('Text').name,TEXT_RENDERER);
});

test('a Text box too small for one letter is refused, naming it',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]);
 await assert.doesNotReject(()=>assertTextRoom([page],[printed]));
 await assert.rejects(()=>assertTextRoom([page],[{...printed,rect:{...printed.rect,height:20/800}}]),(e:unknown)=>e instanceof FieldPlacementError&&e.reason==='field_too_small'&&e.fields.join()==='printed');
});

test('a signer fills in a Text field over HTTP: previewed with a receipt, signed, and recorded with what they typed',async()=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
 try{
  const db=await mf.getD1Database('DB'),bucket=await blobStore(mf,'artifacts'),mail=await blobStore(mf,'test-mail');
  for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort())await db.batch(splitSql(await readFile(new URL(name,MIGRATIONS_DIR),'utf8')).map(s=>db.prepare(s)));
  const key='local-test-key-0123456789-abcdefghijklmnopqrstuvwxyz',origin='https://host.example.com',hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))).toString('hex');
  await db.batch([db.prepare("INSERT INTO tenants (id) VALUES ('a')"),db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,'a')").bind(hash)]);
  const env={DB:db,ARTIFACTS:bucket,TEST_MAIL:mail,SIGNING_PAGE_ORIGINS:origin,OTP_KEY:'local-test-pepper-at-least-32-bytes',TEST_SEAL_KEY:'local-test-seal-key-at-least-32-bytes'};
  const req=(path:string,init:RequestInit={})=>app.fetch(new Request('http://localhost'+path,init),env),mgmt={authorization:`Bearer ${key}`};
  const post=(body:unknown,headers:Record<string,string>)=>({method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
  const pdf=await PDFDocument.create();pdf.addPage([600,800]);const form=new FormData();form.set('file',new File([await pdf.save()],'synthetic.pdf'));form.set('roles','["ana"]');
  form.set('fields',JSON.stringify([sig,printed,notes]));
  const created=await req('/api/templates',{method:'POST',headers:mgmt,body:form});assert.equal(created.status,201,await created.clone().text());const template=await created.json();
  const envelope=await (await req('/api/envelopes',post({templateId:template.id,recipients:[{role:'ana',name:'Ana Example',email:'ana@example.com'}]},{...mgmt,'idempotency-key':'text-fields'}))).json();
  assert.equal((await req(`/api/envelopes/${envelope.id}/prepare`,{method:'POST',headers:mgmt})).status,204);
  const task=(await (await req(`/api/envelopes/${envelope.id}`,{headers:mgmt})).json()).tasks[0];
  const view=await (await req(`/api/envelopes/${envelope.id}/tasks/${task.id}/recipient-view`,post({signedInEmail:task.recipientEmail,origin},mgmt))).json();
  const session=await (await req('/api/public/page-sessions/exchange',post({code:view.code},{origin}))).json(),h={origin,'x-esign-session':session.token};
  const sent=await (await req('/api/public/signing/otp',post({},h))).json(),message=await (await mail.get(`test-mail/${sent.messageId}.json`))!.json() as {otp:string};
  assert.equal((await req('/api/public/signing/otp/verify',post({otp:message.otp},h))).status,204);
  // The page gets the fields with the label, which it shows the signer.
  const current=await (await req('/api/public/signing/current',{headers:h})).json();
  assert.deepEqual(current.fields,[sig,printed,notes]);assert.equal(current.v3,true);
  // A preview of what they typed, bound by a receipt; one too long for its box, or not drawable, is refused and says why.
  const preview=await req('/api/public/signing/preview',post({fieldId:'printed',text:'Ana Example'},h));assert.equal(preview.status,200);
  const receipt=preview.headers.get('X-Text-Preview')!;assert.match(receipt,/^[a-f0-9]{64}$/);assert.equal(preview.headers.get('X-Preview-Text'),'Ana Example');
  const long=await req('/api/public/signing/preview',post({fieldId:'printed',text:'W'.repeat(60)},h));assert.deepEqual([long.status,await long.json()],[422,{error:'text_does_not_fit'}]);
  assert.equal((await req('/api/public/signing/preview',post({fieldId:'printed',text:'Zoë'},h))).status,422);
  const signature=await req('/api/public/signing/preview',post({fieldId:'sig',text:'Ana Example'},h));assert.equal(signature.status,200);
  const base={artifactId:current.id,artifactHash:current.sha256,consent:true,signaturePreviews:{sig:signature.headers.get('X-Signature-Preview')}};
  // Required: refused without it, naming it. Its receipt is required, and must be for what is signed.
  const missing=await req('/api/public/signing/sign',post({...base,signatures:{sig:'Ana Example'}},h));
  assert.deepEqual([missing.status,await missing.json()],[422,{error:'required_fields_missing',fields:['printed']}]);
  assert.equal((await req('/api/public/signing/sign',post({...base,signatures:{sig:'Ana Example',printed:'Ana Example'}},h))).status,409,'a Text field\'s preview receipt is required');
  assert.equal((await req('/api/public/signing/sign',post({...base,signatures:{sig:'Ana Example',printed:'Someone Else'},textPreviews:{printed:receipt}},h))).status,409,'the receipt binds what was previewed');
  const signed=await req('/api/public/signing/sign',post({...base,signatures:{sig:'Ana Example',printed:'Ana Example'},textPreviews:{printed:receipt}},h));
  assert.equal(signed.status,202,await signed.clone().text());
  // Recorded with what they typed, drawn by the text renderer; the optional one left empty is not drawn.
  const render=JSON.parse((await db.prepare('SELECT render_json FROM signatures').first<{render_json:string}>())!.render_json);
  const text=render.fields.find((f:{id:string})=>f.id==='printed');
  assert.deepEqual([text.type,text.value,text.renderer.name],['Text','Ana Example',TEXT_RENDERER]);
  assert.equal(render.fields.some((f:{id:string})=>f.id==='notes'),false);
  assert.deepEqual(render.template,[sig,printed,notes],'the label is part of the fields every signer signs against');
 }finally{await mf.dispose();}
});
