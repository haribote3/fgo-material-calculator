// Local item-count glyph lab. No game glyphs, fonts, screenshots or user data are bundled.
export const COUNT_VERSION='item-white-mask-nearest-v1';
export const DIGIT_W=229,DIGIT_H=30;
export type Glyph={width:number;height:number;pixels:number[];x:number;y:number};
export type Template={char:string;width:number;height:number;pixels:number[];sourceSha256:string};
export type TemplatePack={schemaVersion:1;algorithm:typeof COUNT_VERSION;templates:Template[]};
const validHash=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const validChar=(s:unknown):s is string=>typeof s==='string'&&/^[0-9,]$/.test(s);
export function parseCount(s:string):number{
  if(!/^(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(s))throw new Error('Enter the displayed count with comma separators');
  const n=Number(s.replaceAll(',',''));if(!Number.isSafeInteger(n)||n<0)throw new Error('Unsafe count');return n;
}
function shape(w:number,h:number){return w>=5&&w<=22&&h>=14&&h<=26?'digit':w>=2&&w<=8&&h>=4&&h<=11?'comma':null;}
export function extractCountGlyphs(rgba:Uint8ClampedArray):Glyph[]{
  const w=DIGIT_W,h=DIGIT_H;if(rgba.length!==w*h*4)throw new Error('Unexpected item count ROI');
  const mask=new Uint8Array(w*h);
  for(let i=0;i<mask.length;i++){const r=rgba[i*4],g=rgba[i*4+1],b=rgba[i*4+2],lo=Math.min(r,g,b),hi=Math.max(r,g,b);mask[i]=lo>=150&&hi-lo<=70?1:0;}
  // Remove only isolated bright pixels (one-pixel 8-connected components).
  const m=mask.slice();for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;if(!mask[i])continue;let neighbor=false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if((dx||dy)&&x+dx>=0&&x+dx<w&&y+dy>=0&&y+dy<h&&mask[(y+dy)*w+x+dx])neighbor=true;if(!neighbor)m[i]=0;}
  const active=Array.from({length:w},(_,x)=>{for(let y=0;y<h;y++)if(m[y*w+x])return true;return false;});
  const out:Glyph[]=[];
  for(let x=0;x<w;){if(!active[x]){x++;continue;}const left=x;while(x<w&&active[x])x++;const right=x;let top=h,bottom=0;
    for(let y=0;y<h;y++)for(let xx=left;xx<right;xx++)if(m[y*w+xx]){top=Math.min(top,y);bottom=Math.max(bottom,y+1);}
    const width=right-left,height=bottom-top;if(left===0||right===w||top===0||bottom===h||!shape(width,height))throw new Error('Clipped or unexpected glyph');
    const pixels=Array.from({length:240},(_,i)=>{const sx=left+Math.floor((i%12+.5)*width/12),sy=top+Math.floor((Math.floor(i/12)+.5)*height/20);return m[sy*w+sx];});
    out.push({x:left,y:top,width,height,pixels});
  }
  if(!out.length||out.length>21)throw new Error('No valid count or too many glyphs');
  const digits=out.filter(g=>shape(g.width,g.height)==='digit');if(!digits.length)throw new Error('No digit glyphs');
  const baseline=digits[0].y+digits[0].height;
  if(digits.some(g=>Math.abs(g.y+g.height-baseline)>4))throw new Error('Inconsistent digit baseline');
  for(let i=1;i<out.length;i++)if(out[i].x-(out[i-1].x+out[i-1].width)>12)throw new Error('Unexpected inter-glyph gap');
  return out;
}
export const MAX_COUNT_TEMPLATES = 2048;
export function validateTemplates(input:unknown):TemplatePack{
  const p=input as TemplatePack;
  if(!p||p.schemaVersion!==1||p.algorithm!==COUNT_VERSION||!Array.isArray(p.templates)||p.templates.length>MAX_COUNT_TEMPLATES)throw new Error('Unsupported template pack');
  const templates=p.templates.map(t=>{
    if(!t||!validChar(t.char)||!validHash(t.sourceSha256)||!Number.isInteger(t.width)||!Number.isInteger(t.height)||shape(t.width,t.height)!==(t.char===','?'comma':'digit')||!Array.isArray(t.pixels)||t.pixels.length!==240||t.pixels.some(x=>x!==0&&x!==1))throw new Error('Invalid template glyph');
    return {char:t.char,width:t.width,height:t.height,pixels:[...t.pixels],sourceSha256:t.sourceSha256};
  });return {schemaVersion:1,algorithm:COUNT_VERSION,templates};
}
export const emptyTemplates=():TemplatePack=>({schemaVersion:1,algorithm:COUNT_VERSION,templates:[]});
export function trainCount(glyphs:Glyph[],label:string,sourceSha256:string):Template[]{
  parseCount(label);if(!validHash(sourceSha256)||glyphs.length!==label.length)throw new Error('Label does not match the segmented glyph count');
  const templates=glyphs.map((g,i)=>({char:label[i],width:g.width,height:g.height,pixels:[...g.pixels],sourceSha256}));
  return validateTemplates({schemaVersion:1,algorithm:COUNT_VERSION,templates}).templates;
}
export function mergeTemplates(pack:unknown,templates:Template[],keepMostRecent=false):TemplatePack{
  const p=validateTemplates(pack),seen=new Set<string>(),out:Template[]=[];
  for(const t of [...p.templates,...templates]){
    const key=JSON.stringify([t.char,t.width,t.height,t.pixels,t.sourceSha256]);if(seen.has(key))continue;seen.add(key);out.push(t);
  }
  return validateTemplates({schemaVersion:1,algorithm:COUNT_VERSION,templates:keepMostRecent?out.slice(-MAX_COUNT_TEMPLATES):out});
}
export const templateCoverage=(p:TemplatePack)=>[...'0123456789,'].filter(c=>!p.templates.some(t=>t.char===c));
function distance(a:Glyph,b:Template){let sum=0;for(let i=0;i<240;i++)sum+=(a.pixels[i]-b.pixels[i])**2;return sum/240+.06*Math.abs(a.width/a.height-b.width/b.height)+.05*Math.abs(a.height-b.height)/Math.max(a.height,b.height);}
export function recognizeCount(glyphs:Glyph[],input:unknown){
  const p=validateTemplates(input),missing=templateCoverage(p);if(missing.length)throw new Error('Missing templates: '+missing.join(' '));
  const matches=glyphs.map(g=>{
    const by=new Map<string,number>();for(const t of p.templates){const s=distance(g,t);by.set(t.char,Math.min(by.get(t.char)??Infinity,s));}
    const ranked=[...by].sort((a,b)=>a[1]-b[1]||(a[0]<b[0]?-1:1));
    const [char,score]=ranked[0],gap=ranked[1][1]-score;
    return {char,score,gap,alternatives:ranked.slice(0,3).map(([char,score])=>({char,score})),shapeMismatch:shape(g.width,g.height)!==(char===','?'comma':'digit')};
  });
  const display=matches.map(x=>x.char).join('');let candidate:number|null=null;try{candidate=parseCount(display);}catch{/* invalid grouping is not converted */}
  const warnings:string[]=[];
  if(candidate===null)warnings.push('Invalid number formatting');
  if(matches.some(x=>x.shapeMismatch))warnings.push('Digit/comma shape mismatch');
  if(matches.some(x=>x.score>.24||x.gap<.035))warnings.push('Weak glyph match (provisional thresholds)');
  return {display,candidate,matches,warnings,confirmed:false as const};
}
export type StockPatch={schemaVersion:1;kind:'verified-item-stock';sourceSha256:string;entries:{id:string;count:number;row:number;column:number}[]};
export function validateStockPatch(input:unknown):StockPatch{
  const p=input as StockPatch;if(!p||p.schemaVersion!==1||p.kind!=='verified-item-stock'||!validHash(p.sourceSha256)||!Array.isArray(p.entries)||p.entries.length>200||!p.entries.length)throw new Error('Invalid verified stock patch');
  const ids=new Set<string>(),positions=new Set<string>();
  const entries=p.entries.map(r=>{
    if(!r||typeof r.id!=='string'||!/^[1-9]\d*$/.test(r.id)||!Number.isSafeInteger(Number(r.id))||!Number.isSafeInteger(r.count)||r.count<0||!Number.isSafeInteger(r.row)||r.row<0||!Number.isSafeInteger(r.column)||r.column<0||ids.has(r.id)||positions.has(r.row+':'+r.column))throw new Error('Invalid/duplicate verified item ID or position');
    ids.add(r.id);positions.add(r.row+':'+r.column);return {id:r.id,count:r.count,row:r.row,column:r.column};
  });return {schemaVersion:1,kind:'verified-item-stock',sourceSha256:p.sourceSha256,entries};
}
