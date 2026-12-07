import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {editorFieldSize,mostVisiblePage,moveField,newFieldPlacement,sizeOnPage,type Rect,type Size} from './field-placement.ts';
import {Button} from '../components/ui/button.ts';
import {Input,checkClass} from '../components/ui/input.ts';

const h=React.createElement;
/** A placed field; a Pre-filled one (type `Prefill`, role '') has a name, a label and maybe a default (server fields.ts). */
export type Field={id:string;type:string;role:string;page:number;required:boolean;rect:Rect;name?:string;label?:string;default?:string};
const PREFILL='Prefill';
/** A pre-filled field's name: letters, digits and `_`, in parts joined by `.` (`partner.legalName`). */
const PREFILL_NAME=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;
/** What a default may hold, as the server draws it: printable ASCII, trimmed, at most 128 characters. */
const drawable=(value:string)=>value.length<=128&&value.trim()===value&&/^[\x20-\x7e]*$/.test(value);
/** A name made of a label: "Partner legal name" is partnerLegalName. */
export const prefillNameOf=(label:string)=>{const words=label.normalize('NFKD').replace(/[^A-Za-z0-9 ]+/g,' ').trim().split(/\s+/).filter(Boolean);const name=words.map((w,i)=>i?w[0]!.toUpperCase()+w.slice(1):w.toLowerCase()).join('').slice(0,64);return /^[A-Za-z]/.test(name)?name:name?`f${name}`.slice(0,64):'';};
type Definition={name:string;label:string;required:boolean;default?:string};
/** A field the toolbar places: a type, or a pre-filled field by its definition (`fresh`: one being added, not yet placed). */
type Tool={type:string;definition?:Definition;fresh?:boolean};
const sameTool=(a:Tool|null,b:Tool)=>!!a&&a.type===b.type&&a.definition?.name===b.definition?.name&&!!a.fresh===!!b.fresh;
const types=['Signature','Date signed','Title'];
/** The most placed fields a template can be signed with (the server's MAX_SIGNED_FIELDS). */
const MAX_FIELDS=20;
const defaultRoles=['First signer','Second signer'];
/** What a Signature field's arrow says: the space a signature can take, which a save refuses another field in
 * (server/esign/field-render.ts assertSignatureRoom). */
/** What a selected pre-filled field's section changes, wherever the field is placed. `fromHost`: the host's catalog names
 * it, so its label and name are the host's and can't be changed here. */
export function selectedPrefillHint(field:{page:number;name?:string},fromHost:boolean):string{
  const where=`Edits this pre-filled field (page ${field.page}) wherever ${field.name} is placed:`;
  return fromHost?`${where} its default, used when no value is given, and whether it is required. Its label and name come from the host.`
    :`${where} its label, shown to the sender; its name, by which the sender or the API gives its value; its default, used when no value is given; and whether it is required.`;
}
export const SIGNATURE_REACH='A signature can extend to the right of its box, up to the page\'s edge: keep other fields off this line.';

/** `shown`: the editor shows the message itself, so a host may leave it out. `refused`: nothing was saved and the fields
 * can be changed and saved again (EditorPage.ts posts both to a host that asks). */
export type EditorSaveResult = {ok:true;templateId:string}|{ok:false;message:string;shown?:true;refused?:true};
/** `save(true)`: as a draft, which needn't be ready yet and leaves the editor open to save again. */
export type EditorHandle = { save:(draft?:boolean)=>Promise<EditorSaveResult> };
/** `roleLabels`: who signs as each role (an uploaded envelope's signers), shown beside it. */
/** `allowPrefill`: whether Pre-filled fields may be placed (a template's, not an uploaded envelope's). */
/** `prefillCatalog`: the pre-filled fields the host fills in, the only ones offered (no adding one's own). */
export type PrefillCatalogEntry={name:string;label:string};
type EditorProps = {embedded?:boolean;allowPrefill?:boolean;prefillCatalog?:PrefillCatalogEntry[]|null;roleLabels?:Record<string,string>;initialRoles?:string[];initialFile?:File|null;initialFields?:Field[];editingSource?:boolean;onSave?:(file:File|null,roles:string[],fields:Field[],draft?:boolean)=>Promise<string|void>};
export const FieldEditor=React.forwardRef<EditorHandle,EditorProps>(function FieldEditor({allowPrefill=false,prefillCatalog=null,roleLabels={},initialRoles=defaultRoles,initialFile=null,initialFields=[],editingSource=false,embedded=false,onSave},ref) {
  const container=useRef<HTMLDivElement>(null),lockedRef=useRef(false),inFlightRef=useRef(false),savedRef=useRef(false),readyRef=useRef(false),previewVersion=useRef(0),dragOffset=useRef<{id:string;x:number;y:number}|null>(null);
  const toolDrag=useRef<{type:string;preview:HTMLElement;image:HTMLElement}|null>(null);
  useEffect(()=>()=>clearToolDrag(),[]);
  function clearToolDrag(){toolDrag.current?.preview.remove();toolDrag.current?.image.remove();toolDrag.current=null;}
  function showToolDrag(e:React.DragEvent<HTMLElement>,page:number){
    e.preventDefault();const drag=toolDrag.current;if(!drag||lockedRef.current)return;
    try{const b=e.currentTarget.getBoundingClientRect(),box={x:b.left,y:b.top,width:b.width,height:b.height},rect=newFieldPlacement(box,{x:e.clientX,y:e.clientY},pageSize(page-1));Object.assign(drag.preview.style,{display:'block',left:`${b.left+rect.x*b.width}px`,top:`${b.top+rect.y*b.height}px`,width:`${rect.width*b.width}px`,height:`${rect.height*b.height}px`});}catch{drag.preview.style.display='none';}
  }
  const [roles]=useState(()=>initialRoles.length?[...initialRoles]:[...defaultRoles]);
  const [file,setFile]=useState<File|null>(initialFile),[pages,setPages]=useState<HTMLElement[]>([]),[fields,setFields]=useState<Field[]>(initialFields),[role,setRole]=useState(()=>initialRoles[0]??defaultRoles[0]),[selected,setSelected]=useState(''),[error,setError]=useState('');
  const [ready,setReady]=useState(false),[saving,setSaving]=useState(false),[saved,setSaved]=useState(false),[uncertain,setUncertain]=useState(false);
  const snapshot=useRef<{file:File|null;roles:string[];fields:Field[]}|null>(null);
  /** Click to place: a tool chosen with the pointer is held (`armed`) until a click on a page places it there, once.
   * `ghost` is where it would go, under the pointer. Esc, choosing the tool again, or a click outside the PDF lets go. */
  const [armed,setArmed]=useState<Tool|null>(null),[ghost,setGhost]=useState<{page:number;rect:Rect}|null>(null);
  function disarm(){setArmed(null);setGhost(null);}
  useEffect(()=>{const host=container.current;if(!host || !file)return;const abort=new AbortController(),version=previewVersion.current;const preview=host.ownerDocument.createElement('div');host.replaceChildren();setPages([]);readyRef.current=false;setReady(false);setSelected('');setError('');
    void import('./pdf').then(({renderPdf})=>renderPdf(file,preview,abort.signal,host)).then(()=>{if(abort.signal.aborted||previewVersion.current!==version)return;const wrappers=Array.from(preview.querySelectorAll('canvas')).map((canvas,index)=>{const wrapper=host.ownerDocument.createElement('div');wrapper.style.cssText='position:relative;display:table;margin:0 auto 24px;max-width:100%;line-height:0';wrapper.dataset.page=String(index+1);canvas.replaceWith(wrapper);wrapper.appendChild(canvas);return wrapper;});host.replaceChildren(preview);setPages(wrappers);readyRef.current=true;setReady(true);}).catch(()=>{if(!abort.signal.aborted&&previewVersion.current===version)setError('Could not render this PDF. Use a valid PDF.');});
    return ()=>{abort.abort();preview.remove();for(const canvas of preview.querySelectorAll('canvas')){canvas.width=0;canvas.height=0;}};
  },[file]);
  function pageSize(index:number):Size {const canvas=pages[index]?.querySelector('canvas');return {width:Number(canvas?.dataset.pdfWidth),height:Number(canvas?.dataset.pdfHeight)};}
  function drop(e:React.DragEvent<HTMLElement>,page:number) {e.preventDefault();if(lockedRef.current)return;try{const data=e.dataTransfer.getData('text/plain');const box=e.currentTarget.getBoundingClientRect(),target=pageSize(page-1);const existing=data.startsWith('field:')?fields.find(f=>f.id===data.slice(6)):undefined;if(existing){const source=pageSize(existing.page-1),size=sizeOnPage(existing.rect,source,target),oldOffset=dragOffset.current?.id===existing.id?dragOffset.current:{x:0,y:0},offset={x:oldOffset.x*source.width/target.width,y:oldOffset.y*source.height/target.height};dragOffset.current=null;const rect=moveField({x:box.left,y:box.top,width:box.width,height:box.height},{x:e.clientX,y:e.clientY},size,offset);setFields(old=>old.map(f=>f.id===existing.id?{...f,page,rect}:f));setSelected(existing.id);return;}const definition=data.startsWith('prefill:')?offered.find(d=>d.name===data.slice(8)):undefined;if(!types.includes(data)&&!definition)return;const rect=newFieldPlacement({x:box.left,y:box.top,width:box.width,height:box.height},{x:e.clientX,y:e.clientY},target);clearToolDrag();placeNew(definition?{type:PREFILL,definition}:{type:data},page,rect);}catch{setError('This page is too small for the field.');}}
  /** Adds a new field for the role being placed for (a pre-filled one for nobody's), selected. */
  function placeNew(tool:Tool,page:number,rect:Rect):string{const id=crypto.randomUUID();setFields(old=>[...old,tool.definition?{id,...placementOf(tool.definition),page,rect}:{id,type:tool.type,role,page,required:true,rect}]);setSelected(id);return id;}
  /** Where the held tool would go on a page, centred on the pointer as a toolbar drag is; null where it can't. */
  function ghostAt(e:React.PointerEvent<HTMLElement>|React.MouseEvent<HTMLElement>,page:number):Rect|null{const b=e.currentTarget.getBoundingClientRect();try{return newFieldPlacement({x:b.left,y:b.top,width:b.width,height:b.height},{x:e.clientX,y:e.clientY},pageSize(page-1));}catch{return null;}}
  /** A click on a page while a tool is held places it there, and lets the tool go: one click, one field. The click
   * places a field over another too (a save refuses fields that overlap, naming them), rather than selecting it. */
  function placeHeld(e:React.MouseEvent<HTMLElement>,page:number){
    if(!armed)return;e.preventDefault();e.stopPropagation();if(lockedRef.current){disarm();return;}
    const rect=ghostAt(e,page);if(!rect){setError('This page is too small for the field.');return;}
    // A pre-filled field placed again takes its definition as it is now, wherever it is placed.
    const tool=armed.definition&&!armed.fresh?{...armed,definition:offered.find(d=>d.name===armed.definition!.name)??armed.definition}:armed;
    const id=placeNew(tool,page,rect);if(armed.fresh)clearNewPrefill();setError('');disarm();setReveal(id);
  }
  /** A tool's button: with the pointer it holds the tool, to place with a click on a page (again: lets it go); from the
   * keyboard (a click with no pointer, `detail` 0) it adds the field on the page in view at once, to move with the keys. */
  function chooseTool(e:React.MouseEvent,tool:Tool){if(lockedRef.current||!readyRef.current)return;if(e.detail===0){disarm();if(tool.definition)placePrefill(tool.definition);else addField(tool.type);if(tool.fresh)clearNewPrefill();return;}setGhost(null);setArmed(old=>sameTool(old,tool)?null:tool);}
  /** What a held tool places, as its field will be labelled. */
  const toolLabel=(tool:Tool)=>tool.definition?`${tool.definition.label} (pre-filled)`:`${role} — ${tool.type}`;
  /** A tool button's pressed state, for the tools that can be held. */
  const toolState=(tool:Tool)=>({'aria-pressed':sameTool(armed,tool)});
  /** The line that says a tool is held and how to place or let it go. */
  const placingHint=(prefill:boolean)=>armed&&!!armed.definition===prefill?h('p',{role:'status',className:'esign-placing-hint'},`Placing ${toolLabel(armed)}: click where it goes on a page. Press Esc to cancel.`):null;
  /** Starts dragging a placed field, from its box or its arrow: where in its box it was taken, kept as it moves. */
  function startFieldDrag(e:React.DragEvent<HTMLElement>,f:Field){e.stopPropagation();if(lockedRef.current){e.preventDefault();return;}disarm();const box=(e.currentTarget.closest('[data-editor-field]')??e.currentTarget).getBoundingClientRect();dragOffset.current={id:f.id,x:Math.max(0,Math.min(f.rect.width,(e.clientX-box.left)/box.width*f.rect.width)),y:Math.max(0,Math.min(f.rect.height,(e.clientY-box.top)/box.height*f.rect.height))};e.dataTransfer.setData('text/plain',`field:${f.id}`);}
  /** The page most in view in the PDF panel (and the window), from 1; page 1 when none is. */
  function pageInView():number {const host=container.current,view=host?.getBoundingClientRect();if(!host||!view)return 1;const height=host.ownerDocument.defaultView?.innerHeight??view.bottom;return mostVisiblePage({top:Math.max(view.top,0),bottom:Math.min(view.bottom,height)},pages.map(p=>p.getBoundingClientRect()))+1;}
  /** Adds a field on the page most in view: at the top left, or below the fields already there, so that it overlaps
   * none; then brings it into view and focuses it, for the arrow keys. */
  function addField(type:string,extra:Partial<Field>={}){if(lockedRef.current||!readyRef.current||!pages.length)return;try{const page=pageInView(),size=editorFieldSize(pageSize(page-1)),id=crypto.randomUUID();setFields(old=>{const x=Math.min(.05,1-size.width),step=size.height+.02,free=(y:number)=>!old.some(f=>f.page===page&&x<f.rect.x+f.rect.width+.3&&f.rect.x<x+size.width+.3&&y<f.rect.y+f.rect.height+.01&&f.rect.y<y+size.height+.01);let y=Math.min(.05,1-size.height);while(!free(y)&&y+step<=1-size.height)y=Number((y+step).toFixed(4));return [...old,{id,type,role,page,required:true,rect:{x,y,...size},...extra}];});setSelected(id);setReveal(id);}catch{setError('This page is too small for the field.');}}
  /** Selects a field and brings it into view, focused: one just added, or one a refused save names. */
  const [reveal,setReveal]=useState('');
  useEffect(()=>{if(!reveal)return;setReveal('');const button=Array.from(container.current?.querySelectorAll<HTMLElement>('[data-editor-field]')??[]).find(e=>e.dataset.editorField===reveal)?.querySelector('button');button?.scrollIntoView?.({block:'nearest',inline:'nearest'});button?.focus({preventScroll:true});},[reveal]);
  /** A pre-filled field's own properties, as every placement of its name has them. */
  const placementOf=(d:Definition):Omit<Field,'id'|'page'|'rect'>=>({type:PREFILL,role:'',required:d.required,name:d.name,label:d.label,...(d.default?{default:d.default}:{})});
  /** Adds a new pre-filled field, or places one again, by its definition. */
  function placePrefill(d:Definition){addField(PREFILL,placementOf(d));}
  /** Changes a pre-filled field everywhere it is placed: its label, name, whether required, its default. */
  function changePrefill(name:string,change:Partial<Definition>){if(lockedRef.current)return;setFields(old=>old.map(f=>f.type===PREFILL&&f.name===name?{...f,...change,...(change.default===''?{default:undefined}:{})}:f));}
  function moveWithKeyboard(e:React.KeyboardEvent<HTMLButtonElement>,field:Field){
    if(lockedRef.current)return;
    const delta:Record<string,[number,number]>={ArrowLeft:[-.01,0],ArrowRight:[.01,0],ArrowUp:[0,-.01],ArrowDown:[0,.01]};
    if(delta[e.key]){e.preventDefault();const [dx,dy]=delta[e.key];setFields(old=>old.map(f=>f.id!==field.id?f:{...f,rect:{...f.rect,x:Math.max(0,Math.min(1-f.rect.width,Number((f.rect.x+dx).toFixed(4)))),y:Math.max(0,Math.min(1-f.rect.height,Number((f.rect.y+dy).toFixed(4))))}}));}
    else if(e.key==='PageDown'||e.key==='PageUp'){e.preventDefault();const page=Math.max(1,Math.min(pages.length,field.page+(e.key==='PageDown'?1:-1)));try{const size=sizeOnPage(field.rect,pageSize(field.page-1),pageSize(page-1));setFields(old=>old.map(f=>f.id===field.id?{...f,page,rect:{...f.rect,...size,x:Math.min(f.rect.x,1-size.width),y:Math.min(f.rect.y,1-size.height)}}:f));}catch{setError('This page is too small for the field.');}}
  }
  async function save(draft=false):Promise<EditorSaveResult>{
    // Shown here, embedded too, and the answer says so: a host may then leave it out (esign.editor.save-error `shown`).
    const fail=(message:string)=>{setError(message);return {ok:false as const,message,shown:true as const};};
    // Nothing was saved: the editor's own checks before saving, or the server refused the fields. Never a save whose
    // result is unknown, which may have been saved.
    const refuse=(message:string):EditorSaveResult=>({...fail(message),refused:true});
    /** A refused save that names fields (EditorPage.ts refusal): the first is selected and shown. */
    const showRefused=(error:Error)=>{const id=(error as Error&{fields?:string[]}).fields?.[0];if(id&&fields.some(f=>f.id===id)){setSelected(id);setReveal(id);}};
    if(!onSave||inFlightRef.current||savedRef.current)return fail('Saving is unavailable or already in progress. Check the host for the saved result.');
    if(!readyRef.current)return refuse('Upload a PDF and wait for the preview before saving.');
    if(fields.filter(f=>f.type!==PREFILL).length>MAX_FIELDS)return refuse(`Place at most ${MAX_FIELDS} fields in all.`);
    for(const d of definitions){if(!d.label.trim())return refuse(`Pre-filled field ${d.name}: give it a label.`);if(!PREFILL_NAME.test(d.name)||d.name.length>64)return refuse(`Pre-filled field ${d.label}: give it a name of letters and digits, in parts joined by dots.`);if(d.default!==undefined&&!drawable(d.default))return refuse(`Pre-filled field ${d.label}: its default can hold plain English letters, digits and punctuation, at most 128 characters.`);}
    if(definitions.length>30||fields.filter(f=>f.type===PREFILL).length>60)return refuse('Use at most 30 pre-filled fields, placed at most 60 times.');
    for(const r of roles){const owned=fields.filter(f=>f.role===r);if(owned.some(f=>!types.includes(f.type)))return refuse(`Role ${r}: remove unsupported fields.`);if(draft)continue;if(!owned.some(f=>f.type==='Signature'))return refuse(`Role ${r}: add a Signature field.`);if(!owned.some(f=>f.type==='Signature'&&f.required))return refuse(`Role ${r}: make at least one Signature field required.`);}
    // A draft is saved as it is now, and again later in place: retrying it is safe, and the editor stays open.
    if(draft){
      inFlightRef.current=true;setSaving(true);setError('');
      try{const templateId=await onSave(editingSource?null:file,[...roles],cleaned(),true);return typeof templateId==='string'?{ok:true,templateId}:fail('Draft saved. Check the host for the confirmed result.');}
      catch(error){if(error instanceof Error&&(error as Error&{refused?:boolean}).refused){showRefused(error);return refuse(error.message);}return error instanceof Error&&error.message==='draft_not_allowed'?refuse('A template in use is saved as a new version, not as a draft.'):fail('The draft could not be saved. Try again.');}
      finally{inFlightRef.current=false;setSaving(false);}
    }
    snapshot.current ??= {file:editingSource?null:file,roles:[...roles],fields:cleaned()};
    lockedRef.current=true;inFlightRef.current=true;setSaving(true);setError('');try{const templateId=await onSave(snapshot.current.file,snapshot.current.roles,snapshot.current.fields);savedRef.current=true;setSaved(true);return typeof templateId==='string'?{ok:true,templateId}:{ok:false,message:'Saved. Check the host for the confirmed result.'};}catch(error){if(error instanceof Error&&(error as Error&{refused?:boolean}).refused){snapshot.current=null;lockedRef.current=false;showRefused(error);return refuse(error.message);}setUncertain(true);return fail('Save result is unknown. Retry the same snapshot or ask the host to check the session. Editing remains locked.');}finally{inFlightRef.current=false;setSaving(false);}
  }
  React.useImperativeHandle(ref,()=>({save}));
  const selectedField=fields.find(f=>f.id===selected);
  /** The fields to save: copies, a pre-filled field's label and default trimmed (an empty default is none). */
  const cleaned=()=>fields.map(f=>({...f,rect:{...f.rect},...(f.type===PREFILL?{label:f.label?.trim(),default:f.default?.trim()||undefined}:{})}));
  // The template's pre-filled fields, once per name, as first placed.
  const definitions:Definition[]=[];for(const f of fields)if(f.type===PREFILL&&f.name&&!definitions.some(d=>d.name===f.name))definitions.push({name:f.name,label:f.label??f.name,required:f.required,...(f.default?{default:f.default}:{})});
  // What can be placed: the host's (each as placed already, else its label, optional), then any other the template has;
  // without a host's list, the template's own.
  const offered:Definition[]=prefillCatalog?[...prefillCatalog.map(e=>definitions.find(d=>d.name===e.name)??{name:e.name,label:e.label,required:false}),...definitions.filter(d=>!prefillCatalog.some(e=>e.name===d.name))]:definitions;
  const [newLabel,setNewLabel]=useState(''),[newName,setNewName]=useState(''),[nameTyped,setNameTyped]=useState(false);
  function addPrefill(e:React.MouseEvent){const label=newLabel.trim(),name=(nameTyped?newName:prefillNameOf(label)).trim();if(!label){setError('Give the pre-filled field a label.');return;}if(!PREFILL_NAME.test(name)||name.length>64){setError('Give the pre-filled field a name of letters and digits, in parts joined by dots, such as partner.legalName.');return;}if(definitions.some(d=>d.name===name)){setError(`There is a pre-filled field named ${name} already: place it again from the list.`);return;}setError('');chooseTool(e,{type:PREFILL,definition:{name,label:label.slice(0,80),required:false},fresh:true});}
  function clearNewPrefill(){setNewLabel('');setNewName('');setNameTyped(false);}
  const locked=saving||saved||uncertain;
  // A held tool is let go while saving and when the PDF changes.
  useEffect(()=>{if(locked||!ready)disarm();},[locked,ready]);
  // Esc lets a held tool go, and so does a press anywhere but the PDF, the tools and the roles (which it is placed for).
  useEffect(()=>{if(!armed)return;const doc=container.current?.ownerDocument;if(!doc)return;
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();disarm();}};
    const down=(e:PointerEvent)=>{if(!(e.target as Element|null)?.closest?.('.esign-document-surface,[aria-pressed],.esign-role-list'))disarm();};
    // Esc is taken first, and marked used, so a dialog around the editor stays open.
    doc.addEventListener('keydown',key,true);doc.addEventListener('pointerdown',down,true);
    return ()=>{doc.removeEventListener('keydown',key,true);doc.removeEventListener('pointerdown',down,true);};
  },[armed]);
  return h('main',{className:embedded?'esign-editor esign-embedded':'esign-editor'},h('h1',null,'Template editor — place fields'),h('p',{role:'note'},'Each role needs at least one required Signature; place more where they sign again. Select a field to make it optional: the signer may leave it empty. A Title field shows the title the signer confirms before signing; a Date signed field shows the date they sign (UTC).'),
    !embedded&&!editingSource&&h('label',{className:'mt-4 flex max-w-md flex-col gap-2 text-sm font-medium'},'Choose PDF ',h(Input,{type:'file',accept:'application/pdf',disabled:locked,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{if(lockedRef.current)return;previewVersion.current++;readyRef.current=false;setReady(false);setFields([]);setFile(e.target.files?.[0]??null);}})),!embedded&&onSave&&h(Button,{className:'mt-4',disabled:!ready||saving||saved,onClick:()=>void save()},saved?'Saved':uncertain?'Retry save':'Save template'),h('p',{role:'alert'},error),locked&&h('p',{role:'status'},saved?'Saved. Open a new session to continue editing.':uncertain&&!saving?'Editing is locked until the save is resolved.':'Saving. Editing is locked; open a new session after saving to continue editing.'),
    h('div',{className:'esign-editor-workspace'},h('section',{'aria-label':'PDF pages',ref:container,className:'esign-document-surface'}),h('aside',{className:'esign-editor-sidebar'},
      h('fieldset',{disabled:locked,className:'esign-role-list'},h('legend',null,'Placing fields for'),...roles.map(r=>h('label',{key:r,className:'esign-role-option'},h('input',{type:'radio',className:checkClass,name:'placing-role',value:r,checked:role===r,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{if(!lockedRef.current)setRole(e.target.value);}}),roleLabels[r]?`${r} — ${roleLabels[r]}`:r))),
      h('h2',null,'Fields'),h('p',{className:'mb-3 text-sm text-muted-foreground'},'Choose a field, then click where it goes on a page, or drag it there. From the keyboard, its button adds it on the page in view. Use arrow keys to move, Page Up/Down to change page, and use the × in a field to remove it. Boxes mark a 150 × 34 point starting area. A signature can extend to the right of its box (→), up to the page\'s edge: keep other fields off that line, or the save is refused. Date and title must fit inside their boxes.'),...types.map(type=>h(Button,{key:type,variant:sameTool(armed,{type})?'default':'outline','aria-label':`Add ${type} field`,...toolState({type}),disabled:locked||!ready,draggable:!locked,onClick:(e:React.MouseEvent)=>chooseTool(e,{type}),onDragStart:(e:React.DragEvent)=>{if(lockedRef.current){e.preventDefault();return;}disarm();clearToolDrag();const doc=e.currentTarget.ownerDocument,preview=doc.createElement('div'),image=doc.createElement('div');preview.dataset.toolDragPreview='';preview.setAttribute('aria-hidden','true');preview.textContent=`${role} — ${type}`;preview.style.cssText=`display:none;position:fixed;z-index:9999;pointer-events:none;box-sizing:border-box;overflow:hidden;padding:0 24px 0 2px;background:${role===roles[0]?'#dcfce7':'#dbeafe'};border:2px solid #111;`;image.style.cssText='position:fixed;left:-10000px;top:0;width:1px;height:1px;';doc.body.appendChild(preview);doc.body.appendChild(image);toolDrag.current={type,preview,image};e.dataTransfer.setData('text/plain',type);e.dataTransfer.setDragImage(image,0,0);},onDragEnd:clearToolDrag,className:'esign-field-tool'},type)),placingHint(false),
      allowPrefill&&h('section',{'aria-label':'Pre-filled fields',className:'esign-prefill-fields'},h('h2',null,'Pre-filled fields'),
        h('p',{className:'mb-3 text-sm text-muted-foreground'},prefillCatalog?'Filled in when the envelope is sent. Choose one, then click where it goes on the page (or drag it there), as often as needed.':'Filled in when the envelope is sent: the sender gives each value by its name (shown on hover), or its default is used.'),
        h('div',{className:'esign-prefill-list'},...offered.map(d=>
          h(Button,{key:d.name,variant:sameTool(armed,{type:PREFILL,definition:d})?'default':'outline',size:'sm',title:d.name,'aria-label':`Place ${d.label}`,...toolState({type:PREFILL,definition:d}),disabled:locked||!ready,draggable:!locked,onClick:(e:React.MouseEvent)=>chooseTool(e,{type:PREFILL,definition:d}),onDragStart:(e:React.DragEvent)=>{if(lockedRef.current){e.preventDefault();return;}disarm();clearToolDrag();const doc=e.currentTarget.ownerDocument,preview=doc.createElement('div'),image=doc.createElement('div');preview.dataset.toolDragPreview='';preview.setAttribute('aria-hidden','true');preview.textContent=d.label;preview.style.cssText='display:none;position:fixed;z-index:9999;pointer-events:none;box-sizing:border-box;overflow:hidden;padding:0 24px 0 2px;background:#fef9c3;border:2px dashed #111;';image.style.cssText='position:fixed;left:-10000px;top:0;width:1px;height:1px;';doc.body.appendChild(preview);doc.body.appendChild(image);toolDrag.current={type:PREFILL,preview,image};e.dataTransfer.setData('text/plain',`prefill:${d.name}`);e.dataTransfer.setDragImage(image,0,0);},onDragEnd:clearToolDrag,className:'esign-field-tool esign-prefill-chip'},d.label))),
        !prefillCatalog&&h('div',{className:'esign-prefill-new'},
          h('label',{className:'flex flex-col gap-1 text-sm font-medium'},'Label',h(Input,{id:'prefill-label',value:newLabel,maxLength:80,disabled:locked,placeholder:'Partner legal name',onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{setNewLabel(e.target.value);if(!nameTyped)setNewName(prefillNameOf(e.target.value));}})),
          h('label',{className:'flex flex-col gap-1 text-sm font-medium'},'Name',h(Input,{id:'prefill-name',value:newName,maxLength:64,disabled:locked,placeholder:'partner.legalName',onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{setNewName(e.target.value);setNameTyped(true);}})),
          h(Button,{variant:armed?.fresh?'default':'outline','aria-pressed':!!armed?.fresh,disabled:locked||!ready,onClick:addPrefill},'Add pre-filled field')),placingHint(true)),
      selectedField&&h('section',{'aria-label':'Selected field','aria-describedby':selectedField.type===PREFILL?'selected-prefill-hint':undefined,className:'esign-selected-field'},h('h2',null,'Selected field'),
        selectedField.type===PREFILL?h('div',{className:'flex flex-col gap-3'},
          h('p',{id:'selected-prefill-hint',className:'text-sm text-muted-foreground'},selectedPrefillHint(selectedField,!!prefillCatalog)),
          h('label',{className:'flex flex-col gap-1 text-sm font-medium'},'Label',h(Input,{id:'selected-prefill-label',value:selectedField.label??'',maxLength:80,disabled:locked||!!prefillCatalog,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>changePrefill(selectedField.name!,{label:e.target.value})})),
          h('label',{className:'flex flex-col gap-1 text-sm font-medium'},'Name',h(Input,{id:'selected-prefill-name',value:selectedField.name??'',maxLength:64,disabled:locked||!!prefillCatalog,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{const name=e.target.value;if(definitions.some(d=>d.name===name&&name!==selectedField.name)){setError(`There is a pre-filled field named ${name} already.`);return;}changePrefill(selectedField.name!,{name});}})),
          h('label',{className:'flex flex-col gap-1 text-sm font-medium'},'Default value (optional)',h(Input,{id:'selected-prefill-default',value:selectedField.default??'',maxLength:128,disabled:locked,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>changePrefill(selectedField.name!,{default:e.target.value})})),
          h('label',{className:'esign-role-option'},h('input',{type:'checkbox',className:checkClass,'aria-label':'Required',checked:selectedField.required,disabled:locked,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>changePrefill(selectedField.name!,{required:e.target.checked})}),'Required: it can\'t be sent without a value'))
        :h('p',{className:'text-sm text-muted-foreground'},`${selectedField.role} — ${selectedField.type}, page ${selectedField.page}`),
        selectedField.type===PREFILL?null:selectedField.type==='Date signed'
          ?h('p',{className:'text-sm text-muted-foreground'},'Filled in when they sign.')
          :h('label',{className:'esign-role-option'},h('input',{type:'checkbox',className:checkClass,'aria-label':'Required',checked:selectedField.required,disabled:locked,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{if(lockedRef.current)return;const required=e.target.checked;setFields(old=>old.map(f=>f.id===selectedField.id?{...f,required}:f));}}),'Required: they must sign or fill it in')))),
    ...pages.map((page,i)=>createPortal(h('div',{onDragOver:(e:React.DragEvent<HTMLElement>)=>showToolDrag(e,i+1),onDragLeave:(e:React.DragEvent<HTMLElement>)=>{if(toolDrag.current && !e.currentTarget.contains(e.relatedTarget as Node|null))toolDrag.current.preview.style.display='none';},onDrop:(e:React.DragEvent<HTMLElement>)=>drop(e,i+1),onPointerMove:(e:React.PointerEvent<HTMLElement>)=>{if(!armed)return;const rect=ghostAt(e,i+1);setGhost(rect?{page:i+1,rect}:null);},onPointerLeave:()=>{if(ghost?.page===i+1)setGhost(null);},onClickCapture:(e:React.MouseEvent<HTMLElement>)=>placeHeld(e,i+1),'data-placing':armed?'':undefined,style:{position:'absolute',inset:0,lineHeight:'normal'}},...fields.filter(f=>f.page===i+1).map(f=>h('div',{key:f.id,'data-editor-field':f.id,style:{position:'absolute',left:`${f.rect.x*100}%`,top:`${f.rect.y*100}%`,width:`${f.rect.width*100}%`,height:`${f.rect.height*100}%`}},h('button',{type:'button',disabled:locked,draggable:!locked,onDragStart:(e:React.DragEvent<HTMLElement>)=>startFieldDrag(e,f),onClick:()=>{if(!lockedRef.current)setSelected(f.id);},'aria-describedby':f.type==='Signature'?`${f.id}-reach`:undefined,onKeyDown:(e:React.KeyboardEvent<HTMLButtonElement>)=>moveWithKeyboard(e,f),className:'esign-placed-field','data-selected':selected===f.id?'':undefined,'data-first-role':f.role===roles[0]?'':undefined,'data-prefill':f.type===PREFILL?'':undefined},f.type===PREFILL?`${f.label} (pre-filled)`:`${f.role} — ${f.type}${f.required?'':' (optional)'}`),h('button',{type:'button','aria-label':`Delete ${f.type===PREFILL?f.label:f.type} field`,disabled:locked,onClick:()=>{if(lockedRef.current)return;setFields(old=>old.filter(field=>field.id!==f.id));setSelected('');},className:'esign-placed-field-delete'},'×'),...(f.type==='Signature'?[
        // The arrow says why on hover, and is the field's own handle: selecting or dragging it selects or drags the
        // field. Screen readers hear it as the field's description.
        h('span',{key:'arrow','aria-hidden':true,'data-signature-reach':'',title:SIGNATURE_REACH,draggable:!locked,onDragStart:(e:React.DragEvent<HTMLElement>)=>startFieldDrag(e,f),onClick:()=>{if(!lockedRef.current){setSelected(f.id);setReveal(f.id);}},style:{position:'absolute',left:'100%',top:0,padding:'0 2px',color:'oklch(0.45 0.12 250)',fontSize:'14px',lineHeight:1,cursor:locked?'default':'help'}},'→'),
        h('span',{key:'reach',id:`${f.id}-reach`,className:'sr-only'},SIGNATURE_REACH)]:[]))),
      // Where the held tool would go: under the pointer, as its field will look.
      armed&&ghost?.page===i+1&&h('div',{key:'ghost','aria-hidden':true,'data-place-preview':'','data-first-role':!armed.definition&&role===roles[0]?'':undefined,'data-prefill':armed.definition?'':undefined,className:'esign-place-preview',style:{left:`${ghost.rect.x*100}%`,top:`${ghost.rect.y*100}%`,width:`${ghost.rect.width*100}%`,height:`${ghost.rect.height*100}%`}},toolLabel(armed))),page)));
});
