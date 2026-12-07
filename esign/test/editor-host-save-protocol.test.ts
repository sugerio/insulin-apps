import {test} from 'node:test';
import assert from 'node:assert/strict';
const protocol=await import('../src/app/ui/editor-save-protocol.ts').catch(()=>({readSaveRequest:undefined,readSaveResult:undefined}));

test('save messages require exact parent/source origin, request ID and matching response',()=>{
 assert.equal(typeof protocol.readSaveRequest,'function','host-initiated save protocol is not implemented');
 assert.equal(typeof protocol.readSaveResult,'function','host-initiated save results are not implemented');
 const parent={}, iframe={}; const request={type:'esign.editor.save',requestId:'req-123'};
 assert.equal(protocol.readSaveRequest!({origin:'https://host.example.com',source:parent,data:request},'https://host.example.com',parent),'req-123');
 assert.equal(protocol.readSaveRequest!({origin:'https://evil.example.com',source:parent,data:request},'https://host.example.com',parent),null);
 assert.equal(protocol.readSaveRequest!({origin:'https://host.example.com',source:{},data:request},'https://host.example.com',parent),null);
 assert.equal(protocol.readSaveRequest!({origin:'https://host.example.com',source:parent,data:{...request,requestId:'bad id'}},'https://host.example.com',parent),null);
 const reply={type:'esign.editor.saved',requestId:'req-123',templateId:'a0b1c2d3-1111-4444-8888-123456789abc'};
 assert.equal(protocol.readSaveResult!({origin:'https://editor.example.com',source:iframe,data:reply},'https://editor.example.com',iframe,'req-123')?.templateId,reply.templateId);
 assert.equal(protocol.readSaveResult!({origin:'https://editor.example.com',source:iframe,data:reply},'https://editor.example.com',iframe,'other'),null);
 assert.equal(protocol.readSaveResult!({origin:'https://editor.example.com',source:{},data:reply},'https://editor.example.com',iframe,'req-123'),null);
 const invalidReply={...reply,requestId:'bad id'};
 assert.equal(protocol.readSaveResult!({origin:'https://editor.example.com',source:iframe,data:invalidReply},'https://editor.example.com',iframe,'bad id'),null);
 assert.equal(protocol.readSaveRequest!({origin:'https://host.example.com',source:parent,data:{...request,extra:true}},'https://host.example.com',parent),null);
 assert.equal(protocol.readSaveResult!({origin:'https://editor.example.com',source:iframe,data:{...reply,extra:true}},'https://editor.example.com',iframe,'req-123'),null);
});

test('a save-error may say the editor showed it (shown: true); only true, and nothing else extra', async () => {
 const {readSaveResult}=await import('../src/app/ui/editor-save-protocol.ts');
 const iframe={},at=(data:unknown)=>readSaveResult({origin:'https://editor.example.com',source:iframe,data},'https://editor.example.com',iframe,'req-1');
 const error={type:'esign.editor.save-error',requestId:'req-1',message:'Fields overlap.'};
 assert.deepEqual(at(error),{type:'esign.editor.save-error',message:'Fields overlap.',shown:false,refused:false});
 assert.deepEqual(at({...error,shown:true}),{type:'esign.editor.save-error',message:'Fields overlap.',shown:true,refused:false});
 for(const shown of [false,'true',1])assert.equal(at({...error,shown}),null,String(shown));
 assert.equal(at({...error,shown:true,extra:1}),null);
});

test('a save request may ask for a draft; without it, it is the save hosts have always sent', async () => {
 const {readSaveCall}=await import('../src/app/ui/editor-save-protocol.ts');
 const parent={},at=(data:unknown)=>readSaveCall({origin:'https://host.example.com',source:parent,data},'https://host.example.com',parent);
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1'}),{requestId:'req-1',draft:false,flags:false});
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1',draft:true}),{requestId:'req-1',draft:true,flags:false});
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1',draft:false}),{requestId:'req-1',draft:false,flags:false});
 for(const draft of ['true',1,null])assert.equal(at({type:'esign.editor.save',requestId:'req-1',draft}),null,String(draft));
 assert.equal(at({type:'esign.editor.save',requestId:'req-1',draft:true,extra:1}),null);
});

test('a host may ask for the newer answers (flags: true), with or without a draft; only true', async () => {
 const {readSaveCall}=await import('../src/app/ui/editor-save-protocol.ts');
 const parent={},at=(data:unknown)=>readSaveCall({origin:'https://host.example.com',source:parent,data},'https://host.example.com',parent);
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1'}),{requestId:'req-1',draft:false,flags:false});
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1',flags:true}),{requestId:'req-1',draft:false,flags:true});
 assert.deepEqual(at({type:'esign.editor.save',requestId:'req-1',draft:true,flags:true}),{requestId:'req-1',draft:true,flags:true});
 for(const flags of [false,'true',1,null])assert.equal(at({type:'esign.editor.save',requestId:'req-1',flags}),null,String(flags));
 assert.equal(at({type:'esign.editor.save',requestId:'req-1',draft:true,flags:true,extra:1}),null);
});

test('a save-error may say nothing was saved (refused: true), for a host to let its user fix the fields; only true', async () => {
 const {readSaveResult}=await import('../src/app/ui/editor-save-protocol.ts');
 const iframe={},at=(data:unknown)=>readSaveResult({origin:'https://editor.example.com',source:iframe,data},'https://editor.example.com',iframe,'req-1');
 const error={type:'esign.editor.save-error',requestId:'req-1',message:'Partner — Signature and Seller — Title overlap on page 1: move them apart and save again.'};
 assert.deepEqual(at({...error,shown:true,refused:true}),{type:'esign.editor.save-error',message:error.message,shown:true,refused:true});
 assert.deepEqual(at({...error,refused:true}),{type:'esign.editor.save-error',message:error.message,shown:false,refused:true});
 assert.deepEqual(at(error),{type:'esign.editor.save-error',message:error.message,shown:false,refused:false});
 for(const refused of [false,'true',1])assert.equal(at({...error,shown:true,refused}),null,String(refused));
 assert.equal(at({...error,shown:true,refused:true,extra:1}),null);
});

test('the editor answers a host that did not ask with the three keys every host reads, and one that asked with shown and refused', async () => {
 const {saveErrorAnswer}=await import('../src/app/ui/editor-save-protocol.ts');
 const refusedSave={message:'Role Partner: add a Signature field.',shown:true as const,refused:true as const};
 // An Esign page loaded before this answer had its keys, or a host that never asks: exactly the keys it accepts.
 assert.deepEqual(saveErrorAnswer('req-1',refusedSave,false),{type:'esign.editor.save-error',requestId:'req-1',message:refusedSave.message});
 assert.deepEqual(saveErrorAnswer('req-1',refusedSave,true),{type:'esign.editor.save-error',requestId:'req-1',message:refusedSave.message,shown:true,refused:true});
 // A save whose result is unknown may have been saved: never refused.
 assert.deepEqual(saveErrorAnswer('req-1',{message:'Save result is unknown.',shown:true},true),{type:'esign.editor.save-error',requestId:'req-1',message:'Save result is unknown.',shown:true});
});

test('an editor that answers flags says so, once ready, in a message of its own; only from it, and exactly that', async () => {
 const {readEditorFeatures}=await import('../src/app/ui/editor-save-protocol.ts');
 const iframe={},at=(data:unknown,source:unknown=iframe,origin='https://editor.example.com')=>readEditorFeatures({origin,source,data},'https://editor.example.com',iframe);
 assert.deepEqual(at({type:'esign.editor.features',flags:true}),{flags:true});
 assert.equal(at({type:'esign.editor.features',flags:true},{}),null);
 assert.equal(at({type:'esign.editor.features',flags:true},iframe,'https://evil.example.com'),null);
 for(const flags of [false,'true',1])assert.equal(at({type:'esign.editor.features',flags}),null,String(flags));
 assert.equal(at({type:'esign.editor.features',flags:true,extra:1}),null);
 assert.equal(at({type:'esign.editor.ready'}),null);
});
