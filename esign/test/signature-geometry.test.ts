import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {renderTypedSignature} from '../src/app/server/esign/field-render.ts';
import {signatureGeometry,assertSignatureGeometrySafe,assertSignatureRoom,SignatureGeometryConflict} from '../src/app/server/esign/field-render.ts';
import {FieldPlacementError,type TemplateField} from '../src/app/server/esign/fields.ts';

const field=(id:string,x:number,role='A'):TemplateField=>({id,type:'Signature',role,page:1,required:true,rect:{x,y:0.1,width:0.05,height:0.1}});
test('fixed-size signatures extend right, avoiding page edges and every role field',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]),a=field('a',0.1),b=field('b',0.5,'B');
 const short=signatureGeometry(page,a,await renderTypedSignature('Al'));
 const long=signatureGeometry(page,a,await renderTypedSignature('Alexander'));
 assert.equal(short.height,long.height);assert.ok(long.width>short.width);assert.ok(long.width>a.rect.width*600);
 assert.doesNotThrow(()=>assertSignatureGeometrySafe(page,a,long,[a,b]));
 assert.throws(()=>assertSignatureGeometrySafe(page,a,long,[a,field('b',0.17,'B')]));
 const edge=field('a',0.95),edgeGeometry=signatureGeometry(page,edge,await renderTypedSignature('Alexander'));assert.throws(()=>assertSignatureGeometrySafe(page,edge,edgeGeometry,[edge]));
});
test('signature bitmap spacing is tighter than fixed 96-pixel cells',async()=>{
 const image=await renderTypedSignature('Alexander');assert.ok(new DataView(image.buffer,image.byteOffset).getUint32(16)<9*70);
});

// Saving a template (editor-routes.ts) refuses exactly what signing could: a field where some signature would be drawn
// (to the right of a Signature box, up to the page's edge, as high as a signature), and a box shorter than a signature.
test('a save refuses a field where a signature can run, and a box too short for one, as signing would refuse them',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]),pages=[page,pdf.addPage([600,800])];
 const box=(id:string,type:string,x:number,y:number,width=.25):TemplateField=>({id,type,role:'A',page:1,required:true,rect:{x,y,width,height:34/800}});
 const refused=(fields:TemplateField[],reason:string,ids:string[])=>assert.throws(()=>assertSignatureRoom(pages,fields),(e:unknown)=>e instanceof FieldPlacementError&&e.reason===reason&&e.fields.join()===ids.join());
 const sig=box('sig','Signature',.1,.1),date=box('date','Date signed',.6,.1);
 // A Date signed field on the signature's line, to its right: refused, naming both, because a long enough name runs into it.
 refused([sig,date],'signature_runs_into_field',['sig','date']);
 let name='M';while(signatureGeometry(page,sig,await renderTypedSignature(name)).width<=(.6-.1)*600)name+='M';
 const long=signatureGeometry(page,sig,await renderTypedSignature(name));
 assert.throws(()=>assertSignatureGeometrySafe(page,sig,long,[sig,date]),SignatureGeometryConflict);
 // Below the signature's height (30 points from the box's top), it saves, and the same name signs; a point higher, it doesn't.
 const below={...date,rect:{...date.rect,y:.1+30/800}};
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[sig,below]));
 assert.doesNotThrow(()=>assertSignatureGeometrySafe(page,sig,long,[sig,below]));
 refused([sig,{...date,rect:{...date.rect,y:.1+29/800}}],'signature_runs_into_field',['sig','date']);
 // Another signature to its right is refused too; one to its left, one on another page and a pre-filled field (drawn when
 // the envelope is sent, never checked at signing) are not.
 refused([sig,{...date,type:'Signature'}],'signature_runs_into_field',['sig','date']);
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[box('right','Signature',.6,.1),box('left','Date signed',.1,.1)]));
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[sig,{...date,page:2}]));
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[sig,{...date,type:'Prefill',role:'',name:'partner.name',label:'Partner name'}]));
 // A Signature box shorter than a signature can never be signed.
 const short={...sig,rect:{...sig.rect,height:29/800}};
 const al=signatureGeometry(page,short,await renderTypedSignature('Al'));assert.throws(()=>assertSignatureGeometrySafe(page,short,al,[short]),SignatureGeometryConflict);
 refused([short],'signature_too_short',['sig']);
 // On a page wider than the longest signature (64 letters), a field past its reach saves; one within it doesn't.
 const wide=[pdf.addPage([2000,800])],at=(x:number)=>({...date,rect:{...date.rect,x,width:.05}});
 const longest=signatureGeometry(wide[0]!,sig,await renderTypedSignature('M'.repeat(64)));
 assert.doesNotThrow(()=>assertSignatureRoom(wide,[sig,at((longest.x+longest.width)/2000+.001)]));
 assert.throws(()=>assertSignatureRoom(wide,[sig,at((longest.x+longest.width)/2000-.001)]),FieldPlacementError);
});
