/**
 * How placed fields are drawn, and the signature page of a document without them: the bitmap
 * renderers that turn a value into a PNG, where each image goes on the page and the checks that
 * it may go there, the receipt that binds a preview to what is signed, and the appended
 * signature page's layout and recipient-name check. Which fields exist is in fields.ts.
 */
import { PageSizes, PDFDocument, StandardFonts, type PDFPage } from 'pdf-lib';
import { FieldPlacementError, signingFieldsOf, type TemplateField } from './fields.ts';
import { SIGNATURE_ATLAS_BASE64 } from './fonts/signature-atlas.ts';
import { TEXT_ATLAS_BASE64 } from './fonts/text-atlas.ts';
import { TEXT_ATLAS_V3_BASE64 } from './fonts/text-atlas-v3.ts';

// --- Bitmap text renderers -------------------------------------------------------------------
// Each renderer's name and atlas hash are recorded with every signed field (render_json), so the
// fixed bitmaps, their dimensions and the PNG encoder below are part of the renderer version.

/**
 * Typed signatures in Caveat. v3 draws one inside its own box (fittedSignatureGeometry), so a field may sit beside it on
 * its line; v2 drew it from its box's left edge as wide as the name, up to the page's edge (signatureGeometry). The two
 * share the atlas: a signature recorded with v2 is still verified and drawn with v2's geometry, and nothing new uses it.
 */
export const TYPED_SIGNATURE_FONT='caveat-bitmap-v3';
export const TYPED_SIGNATURE_FONT_V2='caveat-bitmap-v2';
export const TYPED_SIGNATURE_FONT_HASH='8939915eee4471c416b9d5e718c9e78db58511aa38f67c803bfafeda0d549d61';
/**
 * Title and Date signed text: anti-aliased Liberation Sans, 96 pixels high (renderText), drawn 18
 * points high on the baseline v2 and v3 used (textGeometry).
 */
export const TEXT_RENDERER='liberation-sans-aa-v4';
export const TEXT_ATLAS_HASH='d0d622738ff8355a534c49d0a8bd8d16fcfac46fede2e4786dc5ce63f8f39def';
/** The same atlas drawn 27 points high (v3), as signatures recorded with it are drawn; nothing new uses it. */
export const TEXT_RENDERER_V3='liberation-sans-aa-v3';
/**
 * The renderer Title and Date signed fields were drawn with before v3: 1-bit, 32 pixels high
 * (renderTextV2). Signatures that name it are still verified and drawn with it; nothing new uses it.
 */
export const TEXT_RENDERER_V2='liberation-sans-bitmap-v2';
export const TEXT_ATLAS_V2_HASH='00c8a01aedf3d88c0c64a72eefdc20e7a081907e0232dcfcb5ebebe16d151c49';
const decode=(base64:string)=>Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
const signatureAtlas=decode(SIGNATURE_ATLAS_BASE64),textAtlas=decode(TEXT_ATLAS_BASE64),textAtlasV3=decode(TEXT_ATLAS_V3_BASE64);

function crc32(data:Uint8Array):number {let c=0xffffffff;for(const b of data){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1));}return (c^0xffffffff)>>>0;}
function u32(n:number):Uint8Array{return new Uint8Array([n>>>24,n>>>16,n>>>8,n]);}
function concat(...parts:Uint8Array[]):Uint8Array {const out=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;}
function chunk(type:string,data:Uint8Array):Uint8Array {const tag=new TextEncoder().encode(type),content=concat(tag,data);return concat(u32(data.length),content,u32(crc32(content)));}
/**
 * Local bitmap text artwork; no platform fonts or native canvas at runtime. The atlas holds one
 * `cell` × `height` 1-bit glyph per printable ASCII character; each glyph is cropped to its ink
 * and followed by `gap` pixels, and a glyph without ink advances `blank` pixels. The output is an
 * RGBA PNG with stored (uncompressed) deflate blocks.
 */
function renderBitmapText(atlas:Uint8Array,cell:number,height:number,blank:number,gap:number,text:string):Uint8Array{
 const glyphs=Array.from(text,char=>{
  let left=cell,right=-1;const code=char.charCodeAt(0)-32;
  for(let y=0;y<height;y++)for(let x=0;x<cell;x++){const bit=code*cell*height+y*cell+x;if(atlas[bit>>>3]&(128>>(bit&7))){left=Math.min(left,x);right=Math.max(right,x);}}
  return {code,left,right,advance:right<left?blank:right-left+1+gap};
 }),width=glyphs.reduce((sum,g)=>sum+g.advance,0),stride=width*4+1,pixels=new Uint8Array(stride*height);
 let offset=0;for(const g of glyphs){for(let y=0;y<height;y++)for(let x=g.left;x<=g.right;x++){
  const bit=g.code*cell*height+y*cell+x;
  if(atlas[bit>>>3]&(128>>(bit&7))){const p=y*stride+1+(offset+x-g.left)*4;pixels[p]=20;pixels[p+1]=28;pixels[p+2]=48;pixels[p+3]=255;}
 }offset+=g.advance;}
 const blocks:Uint8Array[]=[new Uint8Array([0x78,0x01])];let a=1,b=0;for(const value of pixels){a=(a+value)%65521;b=(b+a)%65521;}
 for(let i=0;i<pixels.length;i+=65535){const len=Math.min(65535,pixels.length-i),last=i+len===pixels.length;blocks.push(new Uint8Array([last?1:0,len&255,len>>>8,(~len)&255,(~len>>>8)&255]),pixels.subarray(i,i+len));}
 blocks.push(u32(((b<<16)|a)>>>0));const header=concat(u32(width),u32(height),new Uint8Array([8,6,0,0,0]));return concat(new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',concat(...blocks)),chunk('IEND',new Uint8Array()));
}

/** The longest typed signature, in characters. */
const MAX_SIGNATURE_LENGTH=64;
const typedSignatureImage=(text:string)=>renderBitmapText(signatureAtlas,96,128,24,3,text);
/** A typed signature in Caveat: Latin letters and single spaces, 1–64 characters, 128 pixels high. */
export async function renderTypedSignature(text:string):Promise<Uint8Array>{
 if(typeof text!=='string'||text.length<1||text.length>MAX_SIGNATURE_LENGTH||!/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(text))throw new Error('Invalid text');
 return typedSignatureImage(text);
}

/** Text a Title, Text or Date signed field may show: printable ASCII, 1–128 characters, no outer spaces. */
function assertFieldText(text:string):void{
 if(typeof text!=='string'||text.length<1||text.length>128||text.trim()!==text||!/^[\x20-\x7e]+$/.test(text))throw new Error('Invalid text');
}

/** Title and Date signed text as v2 drew it: 1-bit Liberation Sans, 32 pixels high (TEXT_RENDERER_V2). */
export async function renderTextV2(text:string):Promise<Uint8Array>{
 assertFieldText(text);
 return renderBitmapText(textAtlas,24,32,6,1,text);
}

// The v3 atlas (scripts/generate-text-atlas-v3.swift): 95 advance widths, then a 72 × 96 cell of
// 4-bit coverage per printable ASCII character, each glyph's origin at x = 3.
const AA_CELL=72,AA_HEIGHT=96,AA_ORIGIN=3,AA_GLYPHS=95;
const aaCoverage=(code:number,x:number,y:number)=>{const i=y*AA_CELL+x,byte=textAtlasV3[AA_GLYPHS+(code*AA_CELL*AA_HEIGHT+i>>>1)];return i&1?byte&15:byte>>>4;};

/**
 * Title and Date signed text in anti-aliased Liberation Sans, 96 pixels high: each glyph at the
 * font's own advance, overlapping cells taking the larger coverage, cropped to the ink across.
 * The PNG is indexed: 16 shades of the ink colour, from transparent to opaque, in stored
 * (uncompressed) deflate blocks, so the same text always gives the same bytes.
 */
export async function renderText(text:string):Promise<Uint8Array>{
 assertFieldText(text);
 const placed:{code:number;at:number;left:number;right:number}[]=[];let pen=0,first=Infinity,last=-Infinity;
 for(const char of text){
  const code=char.charCodeAt(0)-32;let left=AA_CELL,right=-1;
  for(let y=0;y<AA_HEIGHT;y++)for(let x=0;x<AA_CELL;x++)if(aaCoverage(code,x,y)){left=Math.min(left,x);right=Math.max(right,x);}
  const at=pen-AA_ORIGIN;if(right>=left){placed.push({code,at,left,right});first=Math.min(first,at+left);last=Math.max(last,at+right);}
  pen+=textAtlasV3[code];
 }
 const width=last-first+1,stride=width+1,pixels=new Uint8Array(stride*AA_HEIGHT);
 for(const g of placed)for(let y=0;y<AA_HEIGHT;y++)for(let x=g.left;x<=g.right;x++){
  const value=aaCoverage(g.code,x,y);if(!value)continue;const p=y*stride+1+g.at+x-first;if(value>pixels[p])pixels[p]=value;
 }
 const palette=new Uint8Array(16*3),alpha=new Uint8Array(16);
 for(let i=0;i<16;i++){palette.set([20,28,48],i*3);alpha[i]=i*17;}
 return pngFile(width,AA_HEIGHT,new Uint8Array([8,3,0,0,0]),pixels,[chunk('PLTE',palette),chunk('tRNS',alpha)]);
}

/** A PNG of filtered rows (`pixels`), in stored deflate blocks, with any chunks before the image data. */
function pngFile(width:number,height:number,format:Uint8Array,pixels:Uint8Array,extra:Uint8Array[]):Uint8Array{
 const blocks:Uint8Array[]=[new Uint8Array([0x78,0x01])];let a=1,b=0;for(const value of pixels){a=(a+value)%65521;b=(b+a)%65521;}
 for(let i=0;i<pixels.length;i+=65535){const len=Math.min(65535,pixels.length-i),last=i+len===pixels.length;blocks.push(new Uint8Array([last?1:0,len&255,len>>>8,(~len)&255,(~len>>>8)&255]),pixels.subarray(i,i+len));}
 blocks.push(u32(((b<<16)|a)>>>0));
 return concat(new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',concat(u32(width),u32(height),format)),...extra,chunk('IDAT',concat(...blocks)),chunk('IEND',new Uint8Array()));
}

// --- Geometry ----------------------------------------------------------------------------------

/** A box in PDF points with a top-left origin. */
export type Box = { x: number; y: number; width: number; height: number };

export class SignatureGeometryConflict extends Error {}
export type SignatureGeometry=Box;
export const SIGNATURE_HEIGHT=30;
type PageSize=Pick<PDFPage,'getWidth'|'getHeight'>;
/** A placed field's box on its page, in PDF points. */
const fieldBox=(page:PageSize,field:Pick<TemplateField,'rect'>):Box=>({x:field.rect.x*page.getWidth(),y:field.rect.y*page.getHeight(),width:field.rect.width*page.getWidth(),height:field.rect.height*page.getHeight()});
/** Whether two boxes share some area: touching edges don't. */
const overlap=(a:Box,b:Box)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
/** Where v2 drew a signature (TYPED_SIGNATURE_FONT_V2), in PDF points with a top-left origin: SIGNATURE_HEIGHT high from
 * its box's top-left corner, as wide as the name, whatever the box's width. */
export function signatureGeometry(page:PageSize,field:Pick<TemplateField,'rect'>,image:Uint8Array):SignatureGeometry {
 const view=new DataView(image.buffer,image.byteOffset,image.byteLength),width=view.getUint32(16),height=view.getUint32(20);
 if(!width||height!==128)throw new Error('Invalid signature image');
 return {x:field.rect.x*page.getWidth(),y:field.rect.y*page.getHeight(),width:width*SIGNATURE_HEIGHT/height,height:SIGNATURE_HEIGHT};
}
/**
 * Where a signature is drawn (v3, TYPED_SIGNATURE_FONT), in PDF points with a top-left origin: inside its own box, on the
 * box's bottom edge, where the document's signature line goes. It is SIGNATURE_HEIGHT high (or the box's height, when
 * that is less); a name wider than the box is made smaller, keeping its proportions, to the box's width. So nothing a
 * signer types can reach another field: two Signature fields, or any others, may sit side by side on one line.
 */
export function fittedSignatureGeometry(page:PageSize,field:Pick<TemplateField,'rect'>,image:Uint8Array):SignatureGeometry {
 const view=new DataView(image.buffer,image.byteOffset,image.byteLength),width=view.getUint32(16),height=view.getUint32(20);
 if(!width||height!==128)throw new Error('Invalid signature image');
 const box=fieldBox(page,field),full=Math.min(SIGNATURE_HEIGHT,box.height),natural=width*full/height,scale=natural>box.width?box.width/natural:1;
 const drawn={width:natural*scale,height:full*scale};
 return {x:box.x,y:box.y+box.height-drawn.height,...drawn};
}
/** A v3 signature stays inside its box, and so on its page and over no other field (no two boxes overlap: fields.ts
 * assertNoOverlappingFields). Normalized coordinates can lose fractions of a point to rounding, hence the epsilon. */
export function assertSignatureInBox(page:PageSize,field:Pick<TemplateField,'rect'>,geometry:SignatureGeometry):void {
 const box=fieldBox(page,field),epsilon=1e-9,{x,y,width,height}=geometry;
 if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0||x<box.x-epsilon||y<box.y-epsilon||x+width>box.x+box.width+epsilon||y+height>box.y+box.height+epsilon||x+width>page.getWidth()+epsilon||y+height>page.getHeight()+epsilon)throw new SignatureGeometryConflict('Signature does not fit its box');
}
/** Whether a v2 signature drawn at `geometry` may be: within its box's height, on the page, and over no other field. */
export function assertSignatureGeometrySafe(page:PDFPage,field:TemplateField,geometry:SignatureGeometry,fields:TemplateField[]):void {
 const {x,y,width,height}=geometry;
 if(height>field.rect.height*page.getHeight() || x+width>page.getWidth() || y+height>page.getHeight())throw new SignatureGeometryConflict('Signature does not fit safely on the page');
 for(const other of fields){if(other.id===field.id||other.page!==field.page)continue;if(overlap(geometry,fieldBox(page,other)))throw new SignatureGeometryConflict('Signature overlaps another field');}
}
/** The narrowest a Signature box can be saved, in points, as in the field editor: a signature is made smaller to its
 * box's width (fittedSignatureGeometry), so a name in a narrower box would be drawn too small to read. */
export const SIGNATURE_MIN_WIDTH=72;
/**
 * Saving a template (editor-routes.ts): every Signature box at least as high as a signature (`signature_too_short`), so
 * a name that fits the box's width is drawn full size, and at least SIGNATURE_MIN_WIDTH wide (`field_too_small`). A
 * signature is drawn inside its own box (fittedSignatureGeometry), so fields beside it on its line are allowed.
 * Pre-filled fields are drawn when the envelope is sent. Never applied to templates already saved.
 */
export function assertSignatureRoom(pages:PageSize[],fields:TemplateField[]):void {
 for(const field of signingFieldsOf(fields)){
  if(field.type!=='Signature')continue;
  const page=pages[field.page-1];if(!page)throw new Error('Invalid page');
  // A box resized to exactly 30 points can lose a fraction of a point to rounding.
  if(SIGNATURE_HEIGHT>field.rect.height*page.getHeight()+1e-9)throw new FieldPlacementError('Signature field too short','signature_too_short',[field.id]);
  if(SIGNATURE_MIN_WIDTH>field.rect.width*page.getWidth()+1e-9)throw new FieldPlacementError('Signature field too narrow','field_too_small',[field.id]);
 }
}

export class TextDoesNotFitError extends Error {
 constructor(){super('Text field too small');}
}

// The reference H in the 128px Caveat atlas has 72 ink rows at 30pt (16.9pt of ink);
// H in the 32px Liberation atlas has 16 ink rows, 48 in the 96px one. v2 and v3 drew
// text 27pt high (13.5pt of ink, 80% of the signature's); v4 draws it 18pt high (9pt
// of ink, about half the signature's: text of a document, beside a signature).
export const TEXT_HEIGHT=18;
/** v2 and v3's height. */
const TEXT_HEIGHT_V3=27;
/**
 * v4 keeps v3's baseline, so a box placed for v2 or v3 text shows v4 text on the same line: the
 * baseline is 18 of the 96 rows above the image's bottom (generate-text-atlas-v3.swift).
 */
const TEXT_BASELINE_DROP=(TEXT_HEIGHT_V3-TEXT_HEIGHT)*(AA_HEIGHT-18)/AA_HEIGHT;

/**
 * Fixed PDF-point placement, top-left origin, independent of field size: an image `rows` high
 * drawn `points` high, `drop` points below the box's top.
 */
function textBox(rows:number,points:number,drop=0){
 return (page:PDFPage,field:Pick<TemplateField,'rect'>,image:Uint8Array):Box=>{
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength),width=view.getUint32(16),height=view.getUint32(20);
  if(!width||height!==rows)throw new Error('Invalid text image');
  return {x:field.rect.x*page.getWidth(),y:field.rect.y*page.getHeight()+drop,width:width*points/height,height:points};
 };
}
/** Where renderText's image goes. */
export const textGeometry=textBox(AA_HEIGHT,TEXT_HEIGHT,TEXT_BASELINE_DROP);
const textGeometryV3=textBox(AA_HEIGHT,TEXT_HEIGHT_V3);
const textGeometryV2=textBox(32,TEXT_HEIGHT_V3);

/** Unlike signatures, text must fit inside its static field. */
export function assertTextFits(page:PDFPage,field:Pick<TemplateField,'rect'>,image:Uint8Array):void {
 const g=textGeometry(page,field,image);
 const epsilon=1e-9; // Normalized coordinates can lose fractions of a PDF point to floating-point rounding.
 if(g.width>field.rect.width*page.getWidth()+epsilon||g.y+g.height>(field.rect.y+field.rect.height)*page.getHeight()+epsilon||g.x+g.width>page.getWidth()+epsilon||g.y+g.height>page.getHeight()+epsilon)throw new TextDoesNotFitError();
}
/** The widest date a Date signed field shows: the atlas's digits share one advance, and 4's ink is the widest. */
const WIDEST_DATE='4444-44-44';
/**
 * Every Date signed box holds any date, and every Title or Text box one letter, as assertTextFits draws them: else
 * nobody could ever sign it, since every Date signed field is drawn, optional ones too. Checked on every save: a host's
 * fields (POST /api/templates with `fields`) and the field editor's, whose boxes can be resized.
 */
export async function assertTextRoom(pages:PDFPage[],fields:TemplateField[]):Promise<void>{
 const images=new Map<string,Promise<Uint8Array>>(),image=(text:string)=>{let drawn=images.get(text);if(!drawn)images.set(text,drawn=renderText(text));return drawn;};
 for(const field of fields){
  if(field.type!=='Date signed'&&field.type!=='Title'&&field.type!=='Text')continue;
  const page=pages[field.page-1];if(!page)throw new Error('Invalid page');
  try{assertTextFits(page,field,await image(field.type==='Date signed'?WIDEST_DATE:'W'));}
  catch(error){if(error instanceof TextDoesNotFitError)throw new FieldPlacementError('Text field too small','field_too_small',[field.id]);throw error;}
 }
}

// --- Preview receipts --------------------------------------------------------------------------

/** Bind the displayed artwork and placement to the exact input and template checked at commit. */
export async function signaturePreviewHash(artifactHash:string,rolesJson:string,fieldsJson:string,fieldId:string,text:string,imageHash:string,geometry:SignatureGeometry):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify([artifactHash,rolesJson,fieldsJson,fieldId,text,imageHash,geometry.x,geometry.y,geometry.width,geometry.height]));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
}

// --- Renderer registry -------------------------------------------------------------------------

/**
 * How each signable field type is drawn: the renderer that turns the value into a PNG, where the
 * image goes on the page, and the check that it may go there. Adding a field type adds an entry
 * here; the stored signature (render_json) names the type and renderer, so the table stays as is.
 */
export type FieldRenderer = {
  /** Renderer identity, recorded with each field and checked again when the PDF is rendered. */
  name: string;
  sha256: string;
  render(value: string): Promise<Uint8Array>;
  geometry(page: PDFPage, field: Pick<TemplateField, 'rect'>, image: Uint8Array): Box;
  /** Throws when the image does not fit safely; template is every placed field of the document. */
  check(page: PDFPage, field: TemplateField, image: Uint8Array, geometry: Box, template: TemplateField[]): void;
};

const text: Omit<FieldRenderer, 'check'> = {
  name: TEXT_RENDERER, sha256: TEXT_ATLAS_HASH,
  render: renderText, geometry: textGeometry,
};
const textV3: Omit<FieldRenderer, 'check'> = {
  name: TEXT_RENDERER_V3, sha256: TEXT_ATLAS_HASH,
  render: renderText, geometry: textGeometryV3,
};
const textV2: Omit<FieldRenderer, 'check'> = {
  name: TEXT_RENDERER_V2, sha256: TEXT_ATLAS_V2_HASH,
  render: renderTextV2, geometry: textGeometryV2,
};

export const FIELD_RENDERERS: Readonly<Record<string, FieldRenderer>> = {
  'Signature': {
    name: TYPED_SIGNATURE_FONT, sha256: TYPED_SIGNATURE_FONT_HASH,
    render: renderTypedSignature, geometry: fittedSignatureGeometry,
    // Drawn inside its own box, made smaller to fit when the name is wider than the box.
    check: (page, field, _image, geometry) => assertSignatureInBox(page, field, geometry),
  },
  // Text must fit inside its box.
  'Title': { ...text, check: (page, field, image) => assertTextFits(page, field, image) },
  'Date signed': { ...text, check: (page, field, image) => assertTextFits(page, field, image) },
  'Text': { ...text, check: (page, field, image) => assertTextFits(page, field, image) },
};

/** v2's typed signature: drawn from its box's left edge as wide as the name; only verifies and draws what it recorded. */
const signatureV2: Omit<FieldRenderer, 'check'> = {
  name: TYPED_SIGNATURE_FONT_V2, sha256: TYPED_SIGNATURE_FONT_HASH,
  render: renderTypedSignature, geometry: signatureGeometry,
};

export function fieldRenderer(type: string): FieldRenderer {
  const renderer = Object.hasOwn(FIELD_RENDERERS, type) ? FIELD_RENDERERS[type] : undefined;
  if (!renderer) throw new Error(`No renderer for ${type} fields`);
  return renderer;
}

/** Never used to sign: an earlier renderer only verifies and draws the fields recorded with it. */
const earlier = (renderer: Omit<FieldRenderer, 'check'>): FieldRenderer => ({ ...renderer, check: () => { throw new Error('Earlier renderer'); } });

/** Renderers a field type was drawn with before its current one, so signatures recorded with them stay valid. */
const EARLIER_RENDERERS: Readonly<Record<string, readonly FieldRenderer[]>> = {
  'Signature': [earlier(signatureV2)],
  'Title': [earlier(textV3), earlier(textV2)],
  'Date signed': [earlier(textV3), earlier(textV2)],
};

/**
 * The renderer a stored field names (render_json `renderer`): the type's current one or an earlier
 * one, matched by name and atlas hash. Throws for any other.
 */
export function storedFieldRenderer(type: string, named: unknown): FieldRenderer {
  const current = fieldRenderer(type);
  const { name, sha256 } = (named ?? {}) as { name?: unknown; sha256?: unknown };
  const found = [current, ...(Object.hasOwn(EARLIER_RENDERERS, type) ? EARLIER_RENDERERS[type] : [])].find(r => r.name === name && r.sha256 === sha256);
  if (!found) throw new Error('Renderer changed');
  return found;
}

/** The R2 key of a field's rendered image, written before the signature is saved. */
export const fieldImageKey = (envelopeId: string, signatureId: string, fieldId: string) => `envelopes/${envelopeId}/signature-images/${signatureId}/${fieldId}.png`;

// --- Appended signature page (documents without placed fields) --------------------------------

// Keep validation and the renderer on the same page, font size and margins.
export const SIGNATURE_PAGE_SIZE: [number, number] = [...PageSizes.A4];
export const SIGNATURE_PAGE_MARGIN = 50;
export const SIGNATURE_NAME_FONT_SIZE = 12;
export const signatureNameLine = (name: string): string => `Name: ${name}`;

/** The signing renderer uses this font; validate every recipient before creating an envelope. */
export async function assertRenderableRecipientNames(names: string[]): Promise<void> {
  try {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const availableWidth = SIGNATURE_PAGE_SIZE[0] - 2 * SIGNATURE_PAGE_MARGIN;
    for (const name of names) {
      const line = signatureNameLine(name);
      font.encodeText(line);
      // drawText emits one Tj without kerning adjustments, unlike widthOfTextAtSize(line).
      const width = Array.from(line, char => font.widthOfTextAtSize(char, SIGNATURE_NAME_FONT_SIZE)).reduce((total, advance) => total + advance, 0);
      if (width + 1e-7 > availableWidth) throw new Error('Recipient name does not fit');
    }
  } catch {
    throw new Error('Unsupported recipient name for local PDF renderer');
  }
}
