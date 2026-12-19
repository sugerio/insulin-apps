import {mailRelay} from './helpers/mail-relay.ts';
import {sendSignedCopies} from '../src/app/server/esign/signed-copies.ts';
import {signedCopyFile} from '../src/app/server/esign/signed-copy-file.ts';
import {mailerFor} from '../src/app/server/esign/mail.ts';
import {blobStore} from './helpers/platform.ts';
import {MIGRATIONS_DIR,splitSql as unstable_splitSqlQuery} from './helpers/platform.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { PDFDocument } from 'pdf-lib';
import app from './helpers/gateway.ts';
import {verifyLocalTestSeal} from '../src/app/server/esign/seal/local.ts';
import {processEnvelopeStep,finalizeEnvelopeStep} from '../src/app/server/esign/envelope-completion.ts';

test('local HTTP Ana then Marcus authenticate, inspect and sign consecutive PDFs', async () => {
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']});
  try {
    const db=await mf.getD1Database('DB'), bucket=await blobStore(mf,'artifacts'), mail=await blobStore(mf,'test-mail');
    for(const name of (await readdir(MIGRATIONS_DIR)).filter(n=>n.endsWith('.sql')).sort()) {
      const sql=await readFile(new URL(name,MIGRATIONS_DIR),'utf8');
      await db.batch(unstable_splitSqlQuery(sql).map(s=>db.prepare(s)));
    }
    const secret='test-key-0123456789-abcdefghijklmnopqrstuvwxyz';
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),n=>n.toString(16).padStart(2,'0')).join('');
    await db.prepare("INSERT INTO tenants (id) VALUES ('a')").run();
    await db.prepare("INSERT INTO api_keys (key_hash,tenant_id) VALUES (?,'a')").bind(hash).run();
    const origin='https://host.example.com';
    const env={DB:db,ARTIFACTS:bucket,TEST_MAIL:mail,SIGNING_PAGE_ORIGINS:origin,OTP_KEY:'local-test-pepper-at-least-32-bytes',TEST_SEAL_KEY:'local-test-seal-key-at-least-32-bytes'};
    const management={authorization:`Bearer ${secret}`};
    const req=(path:string,init:RequestInit={})=>app.fetch(new Request('http://localhost'+path,init),env);
    const json=(body:unknown,headers:Record<string,string>={})=>({method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
    const pdf=await PDFDocument.create();pdf.addPage();const form=new FormData();form.set('file',new File([await pdf.save()],'sample.pdf',{type:'application/pdf'}));form.set('roles','["ana","marcus"]');
    const templateResponse=await req('/api/templates',{method:'POST',headers:management,body:form});assert.equal(templateResponse.status,201);const template=await templateResponse.json();
    const create=await req('/api/envelopes',json({templateId:template.id,recipients:[{role:'ana',name:'Ana',email:'ana@example.com'},{role:'marcus',name:'Marcus',email:'marcus@example.com'}]},{...management,'idempotency-key':'env-1'}));assert.equal(create.status,201);const envelope=await create.json();
    assert.equal((await req(`/api/envelopes/${envelope.id}/prepare`,{method:'POST',headers:management})).status,204);
    const details=await (await req(`/api/envelopes/${envelope.id}`,{headers:management})).json();
    // Every tenant signs on the Worker's own origin, plus SIGNING_PAGE_ORIGINS; nothing else.
    const firstTask=details.tasks[0].id;
    assert.deepEqual(await (await req(`/api/envelopes/${envelope.id}/tasks/${firstTask}/recipient-view`,json({origin:'https://other.example.com',signedInEmail:details.tasks[0].recipientEmail},management))).json(),{error:'invalid_origin'});
    const ownView=await req(`/api/envelopes/${envelope.id}/tasks/${firstTask}/recipient-view`,json({signedInEmail:details.tasks[0].recipientEmail},management));assert.equal(ownView.status,201);
    const ownExchange=await req('/api/public/page-sessions/exchange',json({code:(await ownView.json()).code},{origin:'http://localhost'}));assert.equal(ownExchange.status,200,'the default code is for the Worker\'s own origin');
    assert.equal((await req('/api/public/page-sessions/exchange',json({code:'0'.repeat(64)},{origin:'https://other.example.com'}))).status,403,'other origins are refused before the exchange');
    async function sign(task:any,index:number) {
      const view=await req(`/api/envelopes/${envelope.id}/tasks/${task.id}/recipient-view`,json({signedInEmail:task.recipientEmail,origin},management));assert.equal(view.status,201,await view.clone().text());const {code}=await view.json();
      const exchange=await req('/api/public/page-sessions/exchange',json({code},{origin}));assert.equal(exchange.status,200);const {token}=await exchange.json();
      const headers={origin,'x-esign-session':token};
      // The document can be read before the code; signing it cannot (below, and in the record layer).
      assert.equal((await req('/api/public/signing/pdf',{headers})).status,200);
      const early=await (await req('/api/public/signing/current',{headers})).json();assert.equal(early.verified,false);
      assert.equal((await req('/api/public/signing/sign',json({artifactId:early.id,artifactHash:early.sha256,consent:true},headers))).status,409);
      assert.equal((await req('/api/public/signing/decline',json({reason:'No'},headers))).status,401);
      assert.equal((await req('/api/public/signing/current',{headers:{origin,authorization:management.authorization}})).status,401);
      assert.equal((await req('/api/public/signing/current',{headers:{origin,authorization:`Bearer ${token}`}})).status,401,'a page session in Authorization never arrives: the gateway drops that header on public paths');
      assert.equal((await req('/api/public/signing/current',{headers:{origin,'x-esign-session':token,'x-suger-user-id':'spoofed','x-suger-organization-id':'other-org','x-suger-app-role':'ADMIN'}})).status,200,'spoofed identity headers are stripped, and the page session still works');
      assert.equal((await req('/api/public/signing/current',{headers:{...headers,origin:'https://wrong.example.com'}})).status,403);
      const send=await app.fetch(new Request('https://public.example.com/api/public/signing/otp',json({},headers)),env);assert.equal(send.status,202);
      const shown=await send.json();assert.deepEqual(Object.keys(shown),['messageId','testMailbox']);
      const objects=await mail.list();const item=objects.objects[0];assert.ok(item);const message=await (await mail.get(item.key))!.json() as {to:string;otp:string};assert.equal(message.to,task.recipientEmail);assert.equal(item.key,`test-mail/${shown.messageId}.json`);await mail.delete(item.key);
      const disabled=await app.fetch(new Request('http://localhost/api/public/signing/otp',json({},headers)),{...env,OTP_KEY:''});assert.equal(disabled.status,404);assert.equal((await disabled.text()).includes(message.otp),false);
      assert.equal((await req('/api/public/signing/otp/verify',json({otp:message.otp},headers))).status,204);
      assert.equal((await req('/api/public/signing/otp/verify',json({otp:message.otp},headers))).status,204);
      const current=await req('/api/public/signing/current',{headers});assert.equal(current.status,200);const artifact=await current.json();
      const content=await req('/api/public/signing/pdf',{headers});assert.equal(content.status,200);assert.equal((await PDFDocument.load(await content.arrayBuffer())).getPageCount(),index===0?1:2);
      const signed=await req('/api/public/signing/sign',json({artifactId:artifact.id,artifactHash:artifact.sha256,consent:true},headers));assert.equal(signed.status,202,await signed.clone().text());
      const answer=await signed.json(),signedId=answer.id;
      // The page is told whether anyone is left to sign, and that no copy is emailed where there is no mail relay.
      assert.deepEqual({everyoneSigned:answer.everyoneSigned,copyByEmail:answer.copyByEmail},{everyoneSigned:index===1,copyByEmail:false});
      const replay=await req('/api/public/signing/sign',json({artifactId:artifact.id,artifactHash:artifact.sha256,consent:true},headers));assert.equal(replay.status,202);
      assert.deepEqual(await replay.json(),{id:signedId,everyoneSigned:index===1,copyByEmail:false},'a retried request gets the same answer');
      // With the platform's mail relay, every signer is emailed the completed copy (signed-copies.ts), and the page says so.
      const relayed=await app.fetch(new Request('http://localhost/api/public/signing/sign',json({artifactId:artifact.id,artifactHash:artifact.sha256,consent:true},headers)),{...env,...mailRelay().env});
      assert.deepEqual(await relayed.json(),{id:signedId,everyoneSigned:index===1,copyByEmail:true});
      assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');
      assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'a',envelope.id),'processed');
      return artifact;
    }
    const d0=await sign(details.tasks[0],0);const d1=await sign(details.tasks[1],1);assert.notEqual(d0.sha256,d1.sha256);
    const pending=await (await req(`/api/envelopes/${envelope.id}`,{headers:management})).json();assert.equal(pending.status,'FINALIZING');
    assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`,{headers:management})).status,404);
    assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management})).status,404);
    const finalOutput=await db.prepare("SELECT 'envelopes/'||envelope_id||'/'||output_artifact_id||'.pdf' AS object_key FROM signatures WHERE envelope_id=? AND status='DONE' ORDER BY sequence DESC LIMIT 1").bind(envelope.id).first<{object_key:string}>();
    const original=await (await bucket.get(finalOutput!.object_key))!.arrayBuffer();await bucket.put(finalOutput!.object_key,'tampered');
    assert.equal(await finalizeEnvelopeStep(env,'a',envelope.id),'finalization_failed');
    await bucket.put(finalOutput!.object_key,original);
    assert.equal(await finalizeEnvelopeStep(env,'a',envelope.id),'finalized');
    assert.equal(await finalizeEnvelopeStep(env,'a',envelope.id),'finalized');
    const certificate=await req(`/api/envelopes/${envelope.id}/certificate`,{headers:management});assert.equal(certificate.status,200);const cert=await certificate.json();assert.equal(cert.mode,'LOCAL TEST ONLY');assert.equal(cert.envelope.id,envelope.id);assert.equal(cert.signatures[0].recipient_name,'Ana');assert.equal(cert.signatures[0].input_sha256,d0.sha256);assert.ok(cert.signatures[0].consented_at);assert.ok(cert.signatures[0].event_hash);assert.equal(cert.finalSha256,cert.signatures[1].sha256);
    assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`)).status,401);
    assert.equal((await PDFDocument.load(original)).getPageCount(),2);
    assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-pdf`)).status,401);
    let failMetadata=true;
    const failingBucket=new Proxy(bucket,{get(target,prop) {if(prop==='put') return async (key:string,...args:any[])=>{if(key.endsWith('/local-delivery-v4.json') && failMetadata) {failMetadata=false;throw new Error('simulated storage failure');}return (target.put as any)(key,...args);};const value=Reflect.get(target,prop,target);return typeof value==='function'?value.bind(target):value;}});
    const failedDelivery=await app.fetch(new Request(`http://localhost/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management}),{...env,ARTIFACTS:failingBucket});assert.equal(failedDelivery.status,503);
    assert.ok(await bucket.get(`envelopes/${envelope.id}/local-delivery-v4.pdf`));
    const delivery=await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management});assert.equal(delivery.status,200);
    const savedAs=(r:Response)=>decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition')??'')?.[1]??'');
    assert.match(savedAs(delivery),new RegExp(`^(.+|Envelope ${envelope.id.slice(0,8)}) - Signed \\d{4}-\\d{2}-\\d{2} \\(local test\\)\\.pdf$`),'named by its document and the day it was completed');
    const deliveryBytes=await delivery.arrayBuffer();assert.ok((await PDFDocument.load(deliveryBytes)).getPageCount()>2);
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loaded=await pdfjs.getDocument({data:new Uint8Array(deliveryBytes.slice(0)),useSystemFonts:true}).promise;
    const text=(await (await loaded.getPage(3)).getTextContent()).items.map((item:any)=>item.str ?? '').join(' ');
    assert.match(text,/LOCAL TEST ONLY/);assert.ok(text.includes(cert.finalSha256));assert.ok(text.includes('Ana'));
    assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-metadata`,{headers:management})).status,404,'no separate metadata endpoint');
    const retry=await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management});assert.deepEqual(await retry.arrayBuffer(),deliveryBytes);
    assert.deepEqual(await (await bucket.get(finalOutput!.object_key))!.arrayBuffer(),original);
    const deliveryKey=`envelopes/${envelope.id}/local-delivery-v4.pdf`;await bucket.put(deliveryKey,'tampered');
    assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management})).status,503);
    await bucket.put(deliveryKey,deliveryBytes);
    // Each signer's notice carries their copy, attached, and links to it: the same delivery PDF, under the same name as
    // the sender's download, which the link downloads once from the app's own page.
    const relay=mailRelay();
    let built=0;
    const buildCopy=async()=>{built++;return signedCopyFile(env,'a',envelope.id);};
    assert.deepEqual(await sendSignedCopies(db,'a',envelope.id,mailerFor(relay.env,'a')!,'http://localhost',Date.now(),buildCopy),{sent:2,skipped:0});
    assert.equal(built,1,'built once for every notice');
    for(const notice of relay.sent){
      assert.match(notice.body.subject,/^Completed: /);
      assert.deepEqual(notice.body.attachments?.map(a=>({filename:a.filename,type:a.type})),[{filename:savedAs(delivery),type:'application/pdf'}]);
      assert.deepEqual(new Uint8Array(Buffer.from(notice.body.attachments![0]!.content,'base64')),new Uint8Array(deliveryBytes));
      assert.match(notice.body.text,/Your copy is attached \(.+\.pdf\): the signed document followed by its certificate of completion\./);
    }
    const copyToken=/\/copy#token=([a-f0-9]{64})/.exec(relay.sent[0]!.body.text)![1]!;
    const openCopy=(origin:string)=>req('/api/public/copies/open',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({token:copyToken})});
    assert.equal((await openCopy('https://elsewhere.example.test')).status,403,'only the app\'s /copy page opens it');
    const brokenOpen=await app.fetch(new Request('http://localhost/api/public/copies/open',{method:'POST',headers:{origin:'http://localhost','content-type':'application/json'},body:JSON.stringify({token:copyToken})}),{...env,ARTIFACTS:Object.assign(Object.create(bucket),{get:async()=>null})});
    assert.equal(brokenOpen.status,503);
    const copy=await openCopy('http://localhost');assert.equal(copy.status,200,'a failed attempt does not spend the link');
    assert.match(copy.headers.get('content-disposition')??'',/^attachment;/);assert.equal(savedAs(copy),savedAs(delivery),'a signer\'s copy is named as the sender\'s download');
    assert.deepEqual(await copy.arrayBuffer(),deliveryBytes);
    assert.equal((await openCopy('http://localhost')).status,410,'once');
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE envelope_id=? AND type='COPY_DOWNLOADED'").bind(envelope.id).first<{n:number}>())!.n,1);

    const otherSecret='other-test-key-0123456789-abcdefghijklmnopqrstuvwxyz';const otherHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(otherSecret))),n=>n.toString(16).padStart(2,'0')).join('');
    await db.prepare("INSERT INTO tenants (id) VALUES ('b')").run();await db.prepare("INSERT INTO api_keys (key_hash,tenant_id) VALUES (?,'b')").bind(otherHash).run();
    assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`,{headers:{authorization:`Bearer ${otherSecret}`}})).status,404);
    assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:{authorization:`Bearer ${otherSecret}`}})).status,404);
    await bucket.put(finalOutput!.object_key,'tampered');assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`,{headers:management})).status,503);assert.equal((await req(`/api/envelopes/${envelope.id}/delivery-pdf`,{headers:management})).status,503);await bucket.put(finalOutput!.object_key,original);
    const done=await (await req(`/api/envelopes/${envelope.id}`,{headers:management})).json();assert.equal(done.status,'COMPLETED');
    const evidence=await db.prepare("SELECT object_key FROM seals WHERE envelope_id=? AND mode='LOCAL_TEST'").bind(envelope.id).first<{object_key:string}>();
    const evidenceBytes=await (await bucket.get(evidence!.object_key))!.arrayBuffer();await bucket.put(evidence!.object_key,'tampered');assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`,{headers:management})).status,503);await bucket.put(evidence!.object_key,evidenceBytes);
    await assert.rejects(()=>db.prepare('UPDATE signatures SET event_hash=? WHERE envelope_id=? AND sequence=1').bind('0'.repeat(64),envelope.id).run(),/immutable/);
    // A privileged edit past the trigger still fails the event hash check.
    await db.prepare('DROP TRIGGER signatures_facts_immutable').run();await db.prepare('UPDATE signatures SET event_hash=? WHERE envelope_id=? AND sequence=1').bind('0'.repeat(64),envelope.id).run();assert.equal((await req(`/api/envelopes/${envelope.id}/certificate`,{headers:management})).status,503);
    const seal=await (await bucket.get(evidence!.object_key))!.json() as import('../src/app/server/esign/seal/local.ts').LocalTestSeal;assert.equal(seal.mode,'LOCAL_TEST_ONLY');assert.equal(typeof seal.syntheticTimestampMs,'number');
    const key=new TextEncoder().encode(env.TEST_SEAL_KEY);
    assert.equal(await verifyLocalTestSeal(seal,key),true);
    assert.equal(await verifyLocalTestSeal({...seal,manifest:seal.manifest+' '},key),false);
    assert.equal(await verifyLocalTestSeal({...seal,testTsaMac:'0'.repeat(64)},key),false);
    assert.equal(await verifyLocalTestSeal({...seal,syntheticTimestampMs:seal.syntheticTimestampMs+1},key),false);
    const sessions=[];
    for (let i=0;i<2;i++) {
      const created=await req('/api/envelopes',json({templateId:template.id,recipients:[{role:'ana',name:'Ana',email:'ana@example.com'},{role:'marcus',name:'Marcus',email:'marcus@example.com'}]},{...management,'idempotency-key':`parallel-${i}`}));
      const envelope2=await created.json();
      assert.equal((await req(`/api/envelopes/${envelope2.id}/prepare`,{method:'POST',headers:management})).status,204);
      const task2=(await (await req(`/api/envelopes/${envelope2.id}`,{headers:management})).json()).tasks[0];
      const view2=await (await req(`/api/envelopes/${envelope2.id}/tasks/${task2.id}/recipient-view`,json({signedInEmail:task2.recipientEmail,origin},management))).json();
      const session2=await (await req('/api/public/page-sessions/exchange',json({code:view2.code},{origin}))).json();
      sessions.push({origin,'x-esign-session':session2.token});
    }
    const sends=await Promise.all(sessions.map(headers=>req('/api/public/signing/otp',json({},headers))));
    assert.deepEqual(sends.map(r=>r.status),[202,202]);
    for (const response of sends) assert.match(response.headers.get('content-type') ?? '', /application\/json/, 'OTP send must return a unique local mailbox message id');
    const ids=await Promise.all(sends.map(async r=>(await r.json()).messageId));
    assert.match(ids[0],/^[0-9a-f-]{36}$/);assert.notEqual(ids[0],ids[1]);
    const objects=await mail.list();assert.equal(objects.objects.length,2);
    for(let i=0;i<2;i++) {
      const message=await (await mail.get(`test-mail/${ids[i]}.json`))!.json() as {to:string;otp:string};
      assert.equal(message.to,'ana@example.com');
      assert.equal((await req('/api/public/signing/otp/verify',json({otp:message.otp},sessions[i]))).status,204);
    }
  } finally {await mf.dispose();}
});
