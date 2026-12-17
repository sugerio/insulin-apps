import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {renderTypedSignature} from '../src/app/server/esign/field-render.ts';
import {signatureGeometry,assertSignatureGeometrySafe,assertSignatureRoom,SignatureGeometryConflict,fittedSignatureGeometry,assertSignatureInBox,fieldRenderer,storedFieldRenderer,TYPED_SIGNATURE_FONT,TYPED_SIGNATURE_FONT_V2,TYPED_SIGNATURE_FONT_HASH,SIGNATURE_HEIGHT} from '../src/app/server/esign/field-render.ts';
import {FieldPlacementError,type TemplateField} from '../src/app/server/esign/fields.ts';

const field=(id:string,x:number,role='A'):TemplateField=>({id,type:'Signature',role,page:1,required:true,rect:{x,y:0.1,width:0.05,height:0.1}});
// v2 (TYPED_SIGNATURE_FONT_V2): still how a signature recorded with it is checked and drawn.
test('v2 signatures extend right, avoiding page edges and every role field',async()=>{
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

// v3 (TYPED_SIGNATURE_FONT): a signature is drawn inside its own box, on its bottom edge, and made smaller to the box's width
// when the name is wider. So a save no longer refuses a field beside a Signature on its line (two signatures side
// by side, as contracts put them), and only a box shorter than a signature is refused.
test('a signature is drawn inside its box, smaller when the name is wider, so fields may sit beside it on its line',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]),pages=[page,pdf.addPage([600,800])];
 const box=(id:string,type:string,x:number,y:number,width=.25):TemplateField=>({id,type,role:'A',page:1,required:true,rect:{x,y,width,height:34/800}});
 const sig=box('sig','Signature',.1,.1),beside=box('beside','Signature',.36,.1),date=box('date','Date signed',.62,.1);
 // Two signatures and a date on one line save: nothing a signer types can reach the next box.
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[sig,{...beside,role:'B'},date]));
 // A short name: full height, its natural width, on the box's bottom edge.
 const short=fittedSignatureGeometry(page,sig,await renderTypedSignature('Al'));
 assert.equal(short.height,SIGNATURE_HEIGHT);assert.ok(short.width<sig.rect.width*600);
 assert.equal(short.x,.1*600);assert.ok(Math.abs(short.y+short.height-(.1+34/800)*800)<1e-9,'on the box\'s bottom edge');
 // A name wider than the box: exactly the box's width, smaller in proportion, still on its bottom edge, inside the box.
 let name='M';while(signatureGeometry(page,sig,await renderTypedSignature(name)).width<=sig.rect.width*600*2)name+='M';
 const image=await renderTypedSignature(name),natural=signatureGeometry(page,sig,image),fitted=fittedSignatureGeometry(page,sig,image);
 assert.ok(Math.abs(fitted.width-sig.rect.width*600)<1e-9);assert.ok(fitted.height<SIGNATURE_HEIGHT);
 assert.ok(Math.abs(fitted.width/fitted.height-natural.width/natural.height)<1e-9,'keeps its proportions');
 assert.ok(Math.abs(fitted.y+fitted.height-(.1+34/800)*800)<1e-9);
 assert.doesNotThrow(()=>assertSignatureInBox(page,sig,fitted));
 // v2 would have run into the signature beside it; v3 never leaves its box.
 assert.throws(()=>assertSignatureGeometrySafe(page,sig,natural,[sig,beside]),SignatureGeometryConflict);
 assert.throws(()=>assertSignatureInBox(page,sig,{...fitted,width:fitted.width+1}),SignatureGeometryConflict);
 assert.throws(()=>assertSignatureInBox(page,sig,{...fitted,y:fitted.y+1}),SignatureGeometryConflict);
 // A box at the page's right edge: inside it, whatever rounding does to x + width.
 const edge=box('edge','Signature',.75,.1),edgeImage=await renderTypedSignature('Alexandra Montgomery');
 assert.doesNotThrow(()=>assertSignatureInBox(page,edge,fittedSignatureGeometry(page,edge,edgeImage)));
 // The registry signs with v3 and still verifies and draws what v2 recorded, each with its own geometry.
 assert.equal(fieldRenderer('Signature').name,TYPED_SIGNATURE_FONT);
 const v2=storedFieldRenderer('Signature',{name:TYPED_SIGNATURE_FONT_V2,sha256:TYPED_SIGNATURE_FONT_HASH});
 assert.deepEqual(v2.geometry(page,sig,image),natural);assert.throws(()=>v2.check(page,sig,image,natural,[sig]),/Earlier renderer/);
 assert.deepEqual(storedFieldRenderer('Signature',{name:TYPED_SIGNATURE_FONT,sha256:TYPED_SIGNATURE_FONT_HASH}).geometry(page,sig,image),fitted);
 assert.throws(()=>storedFieldRenderer('Signature',{name:'caveat-bitmap-v9',sha256:TYPED_SIGNATURE_FONT_HASH}),/Renderer changed/);
});

test('a save refuses a Signature box shorter or narrower than the editor allows, and takes one exactly at the minimum',async()=>{
 const pdf=await PDFDocument.create(),page=pdf.addPage([600,800]),pages=[page];
 const sig:TemplateField={id:'sig',type:'Signature',role:'A',page:1,required:true,rect:{x:.1,y:.1,width:.25,height:34/800}};
 const short={...sig,rect:{...sig.rect,height:29/800}};
 assert.throws(()=>assertSignatureRoom(pages,[short]),(e:unknown)=>e instanceof FieldPlacementError&&e.reason==='signature_too_short'&&e.fields.join()==='sig');
 // Resized in the editor to exactly 30 points: normalized, it can come back a fraction of a point under, and still saves.
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[{...sig,rect:{...sig.rect,height:30/800}}]));
 // A pre-filled field is never a signature, whatever its height.
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[{...short,type:'Prefill',role:'',name:'partner.name',label:'Partner name'}]));
 // A signature is made smaller to its box's width, so a box narrower than the editor's 72 points is refused too: in a
 // 20-point box, a name would be drawn a few points high.
 const narrow={...sig,rect:{...sig.rect,width:71/600}};
 assert.throws(()=>assertSignatureRoom(pages,[narrow]),(e:unknown)=>e instanceof FieldPlacementError&&e.reason==='field_too_small'&&e.fields.join()==='sig');
 assert.doesNotThrow(()=>assertSignatureRoom(pages,[{...sig,rect:{...sig.rect,width:72/600}}]));
});
