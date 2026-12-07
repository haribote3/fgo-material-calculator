import {hash32,distance} from './core.js';

export const FEATURE_VERSION = 'phash-spatial-rgb-v1';
export const RANKING_VERSION = 'rank-v2-phash65-rgb35';
export const MAX_REFS = 4096;
export const MAX_CROPS = 100;
export type Rect = {x:number;y:number;w:number;h:number};
export type Feature = {hash:string;rgb:number[]};
export type Reference = {id:string;variant:string;label:string;sourceSha256:string;feature:Feature};
export type Candidate = {id:string;variant:string;label:string;sourceSha256:string;hashDistance:number;colorDistance:number;score:number};
export type Ranking = {mode:'phash'|'combined';candidates:Candidate[];gap:number|null};
export type Match = {phash:Ranking;combined:Ranking};
export const isId=(id:unknown):id is string=>typeof id==='string'&&/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id));
export function validateRect(r:Rect,width:number,height:number):Rect {
  if(![width,height,r.x,r.y,r.w,r.h].every(Number.isSafeInteger)||width<1||height<1||r.x<0||r.y<0||r.w<1||r.h<1||r.x+r.w>width||r.y+r.h>height)throw new Error('Crop must be fully inside the image');
  return {...r};
}
export function parseCrops(input:string,width:number,height:number):Rect[]{
  if(!input.trim())return [validateRect({x:0,y:0,w:width,h:height},width,height)];
  const rows=input.trim().split(/\r?\n/).filter(x=>x.trim());
  if(rows.length>MAX_CROPS)throw new Error(`Maximum ${MAX_CROPS} crops per image`);
  return rows.map((row,i)=>{
    const cols=row.trim().split(',').map(x=>x.trim());
    if(cols.length!==4||cols.some(x=>!/^\d+$/.test(x)))throw new Error(`Crop ${i+1}: expected x,y,width,height`);
    const [x,y,w,h]=cols.map(Number);return validateRect({x,y,w,h},width,height);
  });
}
export function feature32(rgba:Uint8ClampedArray):Feature {
  if(rgba.length!==32*32*4)throw new Error('Expected 32x32 RGBA');
  const gray=new Float64Array(1024),rgb=new Array<number>(8*8*3).fill(0);
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=y*32+x,o=i*4,block=(Math.floor(y/4)*8+Math.floor(x/4))*3;
    const alpha=rgba[o+3]/255;
    const r=rgba[o]*alpha+255*(1-alpha),g=rgba[o+1]*alpha+255*(1-alpha),b=rgba[o+2]*alpha+255*(1-alpha);
    gray[i]=.299*r+.587*g+.114*b;rgb[block]+=r;rgb[block+1]+=g;rgb[block+2]+=b;
  }
  return {hash:hash32(gray),rgb:rgb.map(v=>Math.round(v/16))};
}
function validateFeature(f:unknown):asserts f is Feature {
  const v=f as Feature;
  if(!v||typeof v.hash!=='string'||!/^0[01]{63}$/.test(v.hash)||!Array.isArray(v.rgb)||v.rgb.length!==192||v.rgb.some(n=>!Number.isInteger(n)||n<0||n>255))throw new Error('Invalid feature data');
}
export function validateLibrary(input:unknown):Reference[]{
  if(!Array.isArray(input)||input.length>MAX_REFS)throw new Error('Invalid reference library size');
  const keys=new Set<string>();
  for(const x of input){
    if(!x||!isId(x.id)||typeof x.variant!=='string'||!x.variant.trim()||x.variant.length>80||typeof x.label!=='string'||x.label.length>120||typeof x.sourceSha256!=='string'||!/^[0-9a-f]{64}$/.test(x.sourceSha256))throw new Error('Invalid reference metadata');
    validateFeature(x.feature);const key=JSON.stringify([x.id,x.variant]);
    if(keys.has(key))throw new Error('Duplicate reference ID and variant');keys.add(key);
  }
  // Copy only supported fields, not arbitrary metadata.
  return input.map(x=>({id:x.id,variant:x.variant,label:x.label,sourceSha256:x.sourceSha256,feature:{hash:x.feature.hash,rgb:[...x.feature.rgb]}}));
}
export function featureDistances(a:Feature,b:Feature){
  const hashDistance=distance(a.hash,b.hash);
  let total=0;for(let i=0;i<192;i++)total+=Math.abs(a.rgb[i]-b.rgb[i]);
  return {hashDistance,colorDistance:total/(192*255)};
}
const stable=(a:Candidate,b:Candidate)=>(a.id<b.id?-1:a.id>b.id?1:0)||(a.variant<b.variant?-1:a.variant>b.variant?1:0);
function select(scored:Candidate[],mode:Ranking['mode'],limit:number):Ranking{
  const sorted=scored.sort((a,b)=>a.score-b.score||(mode==='combined'?(a.hashDistance-b.hashDistance||a.colorDistance-b.colorDistance):0)||stable(a,b)),best=new Map<string,Candidate>();
  for(const row of sorted)if(!best.has(row.id))best.set(row.id,row);
  const distinct=[...best.values()];
  return {mode,candidates:distinct.slice(0,limit),gap:distinct.length>1?distinct[1].score-distinct[0].score:null};
}
export function rankFeatures(query:Feature,references:Reference[],limit=5):Match{
  validateFeature(query);
  if(!Number.isInteger(limit)||limit<1||limit>20)throw new Error('Invalid candidate limit');
  const phash:Candidate[]=[],combined:Candidate[]=[];
  for(const ref of references){
    const d=featureDistances(query,ref.feature), base={id:ref.id,variant:ref.variant,label:ref.label,sourceSha256:ref.sourceSha256,...d};
    phash.push({...base,score:d.hashDistance/63});
    combined.push({...base,score:.65*(d.hashDistance/63)+.35*d.colorDistance});
  }
  return {phash:select(phash,'phash',limit),combined:select(combined,'combined',limit)};
}
export function rankBatch(queries:Uint8ClampedArray[],input:unknown):Match[]{
  const refs=validateLibrary(input);
  if(!refs.length)throw new Error('Reference library is empty');
  if(!Array.isArray(queries)||queries.length<1||queries.length>MAX_CROPS)throw new Error('Invalid query batch');
  return queries.map(q=>rankFeatures(feature32(q),refs));
}
