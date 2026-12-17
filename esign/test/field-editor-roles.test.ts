import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';
const editor = await import('../src/app/ui/FieldEditor.ts').catch(() => ({}));

test('host roles are a labeled selectable list without role creation controls', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  let renderer:any;
  try {
    await act(async()=>{renderer=Renderer.create(React.createElement(editor.FieldEditor,{initialRoles:['Partner','Seller']}));});
    const group=renderer.root.findByType('fieldset');
    assert.equal(group.findByType('legend').children.join(''),'Placing fields for');
    const radios=()=>group.findAllByProps({type:'radio'});
    assert.deepEqual(radios().map((r:any)=>r.props.value),['Partner','Seller']);
    assert.deepEqual(radios().map((r:any)=>r.props.checked),[true,false]);
    assert.deepEqual(group.findAllByType('label').map((label:any)=>label.children.filter((c:any)=>typeof c==='string').join('')),['Partner','Seller']);
    await act(async()=>{radios()[1].props.onChange({target:{value:'Seller'}});});
    assert.deepEqual(radios().map((r:any)=>r.props.checked),[false,true]);
    assert.equal(renderer.root.findAllByProps({'aria-label':'New role'}).length,0);
    assert.equal(renderer.root.findAllByProps({'aria-label':'Add role'}).length,0);
  } finally {if(renderer) await act(async()=>renderer.unmount());delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;}
});

test('existing case-distinct roles are displayed without changing their spelling or count',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  let renderer:any;
  try {
    await act(async()=>{renderer=Renderer.create(React.createElement(editor.FieldEditor,{initialRoles:['Signer','signer'],editingSource:true}));});
    assert.deepEqual(renderer.root.findAllByProps({type:'radio'}).map((r:any)=>r.props.value),['Signer','signer']);
  } finally {if(renderer)await act(async()=>renderer.unmount());delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;}
});

test('editor offers only signature, date and title fields',async()=>{
 const {renderToStaticMarkup}=await import('react-dom/server');
 const html=renderToStaticMarkup(React.createElement(editor.FieldEditor,{initialRoles:['Partner']}));
 for(const label of ['Add Signature field','Add Date signed field','Add Title field']) assert.ok(html.includes(label), label);
 assert.match(html,/A Title field shows the title the signer confirms before signing/);
 assert.doesNotMatch(html,/not for production|synthetic/i);
 assert.ok(!html.includes('Add Initials field'));
 assert.ok(!html.includes('Horizontal position (%)'));
});

test('role names are rendered as text, not HTML',async()=>{
 const {renderToStaticMarkup}=await import('react-dom/server');
 const React=(await import('react')).default;
 const {FieldEditor}=await import('../src/app/ui/FieldEditor.ts');
 const html=renderToStaticMarkup(React.createElement(FieldEditor,{initialRoles:['<img src=x onerror=alert(1)>']}));
 assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
 assert.ok(!html.includes('<img src=x'));
});

test('pre-filled fields: offered for a template, listed once per name with its name, and named from a label', async()=>{
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {FieldEditor,prefillNameOf}=await import('../src/app/ui/FieldEditor.ts');
 assert.equal(prefillNameOf('Partner legal name'),'partnerLegalName');
 assert.equal(prefillNameOf('  Effective date! '),'effectiveDate');
 assert.equal(prefillNameOf('1st party'),'f1stParty');
 assert.equal(prefillNameOf('***'),'');
 const placed=(id:string,y:number)=>({id,type:'Prefill',role:'',name:'partner.legalName',label:'Partner legal name',required:true,page:1,rect:{x:.1,y,width:.3,height:.05}});
 const initialFields=[placed('p1',.1),placed('p2',.3),{id:'s',type:'Signature',role:'Partner',page:1,required:true,rect:{x:.1,y:.5,width:.3,height:.05}}];
 const html=renderToStaticMarkup(React.createElement(FieldEditor,{initialRoles:['Partner'],initialFields,allowPrefill:true}));
 assert.match(html,/aria-label="Pre-filled fields"/);
 assert.equal(html.split('aria-label="Place Partner legal name"').length-1,1,'one entry for the name placed twice');
 assert.match(html,/title="partner\.legalName"[^>]*aria-label="Place Partner legal name"/,'its name on hover');
 assert.match(html,/id="prefill-label"/);
 assert.match(html,/Add pre-filled field/);
 const without=renderToStaticMarkup(React.createElement(FieldEditor,{initialRoles:['Partner']}));
 assert.doesNotMatch(without,/Pre-filled fields/,'an uploaded envelope\'s editor offers none');
});

test('pre-filled fields a host fills in: only those are offered, to place, with no adding one\'s own', async()=>{
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {FieldEditor}=await import('../src/app/ui/FieldEditor.ts');
 const prefillCatalog=[{name:'partner.name',label:'Partner name'},{name:'agreement.sentDate',label:'Sent date'}];
 const placed={id:'p1',type:'Prefill',role:'',name:'legacy.field',label:'Legacy field',required:false,page:1,rect:{x:.1,y:.1,width:.3,height:.05}};
 const html=renderToStaticMarkup(React.createElement(FieldEditor,{initialRoles:['Partner'],initialFields:[placed],allowPrefill:true,prefillCatalog}));
 assert.ok(html.indexOf('aria-label="Place Partner name"')<html.indexOf('aria-label="Place Sent date"'),'the host\'s, in its order');
 assert.match(html,/aria-label="Place Legacy field"/,'one the template has already stays placeable');
 assert.match(html,/title="agreement\.sentDate"/);
 assert.doesNotMatch(html,/id="prefill-label"/);
 assert.doesNotMatch(html,/Add pre-filled field/);
 assert.match(html,/Choose one, then click where it goes on the page \(or drag it there\)/);
});

test('a selected pre-filled field says what its section changes: its label, value, name for the API and Required, wherever it is placed', async()=>{
 const {selectedPrefillHint}=await import('../src/app/ui/FieldEditor.ts');
 const own=selectedPrefillHint({page:1,name:'partner.legalName'},false);
 assert.equal(own,'Edits this pre-filled field (page 1) wherever partner.legalName is placed: its label, which says what it is; its value, shown on the document unless whoever sends gives another; its name for the API; and whether it is required.');
 const host=selectedPrefillHint({page:3,name:'partner.name'},true);
 assert.match(host,/^Edits this pre-filled field \(page 3\) wherever partner\.name is placed: its value, shown when the host gives none, and whether it is required\./);
 assert.match(host,/Its label and name come from the host\./,'the two it can\'t change say why');
});
