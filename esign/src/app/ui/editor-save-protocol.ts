type Message = {origin:string;source:unknown;data:unknown};
const requestIdValid=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
/**
 * A save the parent asks for: `{type: 'esign.editor.save', requestId}`, and `draft: true` to save the template as a
 * draft (the editor stays open, and it is saved again in place). `flags: true` asks for a save-error's `shown` and
 * `refused` (saveErrorAnswer): a host that doesn't ask, as every host before them, gets the three keys it reads.
 */
export function readSaveCall(event:Message,origin:string,parent:unknown):{requestId:string;draft:boolean;flags:boolean}|null {
 if(!parent||event.source!==parent||event.origin!==origin||!record(event.data)||event.data.type!=='esign.editor.save'||!requestIdValid(event.data.requestId))return null;
 const {type,requestId,draft,flags,...extra}=event.data;
 if(Object.keys(extra).length||(draft!==undefined&&typeof draft!=='boolean')||(flags!==undefined&&flags!==true))return null;
 return {requestId:event.data.requestId,draft:draft===true,flags:flags===true};
}
export function readSaveRequest(event:Message,origin:string,parent:unknown):string|null {
 return readSaveCall(event,origin,parent)?.requestId??null;
}
/**
 * A save's answer. A save-error with `shown: true` was shown in the editor too, so a host may leave it out; with
 * `refused: true`, nothing was saved and the editor is open again, so a host may let its user fix the fields and save
 * again instead of checking what was saved. Either comes only when the host asked (readSaveCall `flags`).
 */
export function readSaveResult(event:Message,origin:string,source:unknown,requestId:string):{type:'esign.editor.saved';templateId:string}|{type:'esign.editor.save-error';message:string;shown:boolean;refused:boolean}|null {
 if(!source||!requestIdValid(requestId)||event.source!==source||event.origin!==origin||!record(event.data)||event.data.requestId!==requestId)return null;
 if(event.data.type==='esign.editor.saved'&&typeof event.data.templateId==='string'&&/^[a-f0-9-]{36}$/.test(event.data.templateId)&&Object.keys(event.data).length===3)return {type:'esign.editor.saved',templateId:event.data.templateId};
 if(event.data.type==='esign.editor.save-error'){
  const {type,requestId:id,message,shown,refused,...extra}=event.data;
  if(typeof message!=='string'||message.length>300||Object.keys(extra).length||(shown!==undefined&&shown!==true)||(refused!==undefined&&refused!==true))return null;
  return {type:'esign.editor.save-error',message,shown:shown===true,refused:refused===true};
 }
 return null;
}
/**
 * What the editor can do, posted once after `esign.editor.ready`: `{type: 'esign.editor.features', flags: true}`. A host
 * adds `flags` to its save requests only after it, since an editor from before ignores a request with a key it doesn't
 * know (and a page left open across a rollback may meet one).
 */
export function readEditorFeatures(event:Message,origin:string,source:unknown):{flags:true}|null {
 if(!source||event.source!==source||event.origin!==origin||!record(event.data)||event.data.type!=='esign.editor.features'||event.data.flags!==true||Object.keys(event.data).length!==2)return null;
 return {flags:true};
}
/** The save-error the editor posts: `shown` and `refused` only to a host that asked for them (readSaveCall `flags`). */
export function saveErrorAnswer(requestId:string,result:{message:string;shown?:true;refused?:true},flags:boolean){
 return {type:'esign.editor.save-error' as const,requestId,message:result.message,...(flags&&result.shown?{shown:true as const}:{}),...(flags&&result.refused?{refused:true as const}:{})};
}
