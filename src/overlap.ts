import {isId} from './recognition-core.js';
export type Mode='normal'|'append';
export type Observation={rowKey:string;kindId:string|null;levels:(number|null)[];complete:boolean};
export type Capture={sourceSha256:string;mode:Mode;rows:Observation[]};
export type OverlapCandidate={length:number;distinctKinds:number;repeatedSignature:boolean};
type Evidence={sourceSha256:string;rowKey:string};
export type Group={kindId:string|null;levels:(number|null)[];observations:Evidence[]};
const signature=(r:Observation)=>r.kindId!==null&&r.levels.every(v=>v!==null)?JSON.stringify([r.kindId,r.levels]):null;
function validate(c:Capture, requireContiguous = true){
  if(!c||!/^[0-9a-f]{64}$/.test(c.sourceSha256)||!['normal','append'].includes(c.mode)||!Array.isArray(c.rows)||c.rows.length>100)throw new Error('Invalid capture');
  const seen=new Set<string>(),len=c.mode==='normal'?3:5;
  for(const r of c.rows){
    if(!r||typeof r.rowKey!=='string'||!r.rowKey||seen.has(r.rowKey)||typeof r.complete!=='boolean'||(r.kindId!==null&&!isId(r.kindId))||!Array.isArray(r.levels)||r.levels.length!==len||r.levels.some(x=>x!==null&&(!Number.isInteger(x)||x<0||x>10)))throw new Error('Invalid row observation');
    seen.add(r.rowKey);
  }
  const full=c.rows.map((r,i)=>r.complete?i:-1).filter(i=>i!==-1);
  // Internal incomplete row is a gap; never treat nonadjacent observations as consecutive.
  if(requireContiguous&&full.some((v,i)=>i>0&&v!==full[i-1]+1))throw new Error('Incomplete row inside capture; resolve the gap first');
}
const full=(c:Capture)=>c.rows.filter(r=>r.complete);
export function suggestOverlap(left:Capture,right:Capture):OverlapCandidate[]{
  validate(left);validate(right);
  if(left.mode!==right.mode)throw new Error('Cannot align different screen types');
  if(left.sourceSha256===right.sourceSha256)throw new Error('Exact duplicate screenshot; remove explicitly');
  const a=full(left),b=full(right),out:OverlapCandidate[]=[];
  for(let k=1;k<=Math.min(a.length,b.length);k++){
    const suffix=a.slice(-k),prefix=b.slice(0,k),signatures=suffix.map(signature);
    if(signatures.some((v,i)=>v===null||v!==signature(prefix[i])))continue;
    out.push({length:k,distinctKinds:new Set(suffix.map(x=>x.kindId)).size,repeatedSignature:new Set(signatures).size<k});
  }
  return out;
}
export function reconcileSequence(captures:Capture[],explicitOverlaps:number[]){
  if(!Array.isArray(captures)||!captures.length||!Array.isArray(explicitOverlaps)||explicitOverlaps.length!==captures.length-1)throw new Error('Explicit decision required for each adjacent capture pair');
  const seen=new Set<string>(),groups:Group[]=[],partials:{sourceSha256:string;row:Observation}[]=[];
  let previousIndices:number[]=[];
  for(const [i,c] of captures.entries()){
    validate(c,false);if(seen.has(c.sourceSha256))throw new Error('Exact duplicate screenshot; remove explicitly');seen.add(c.sourceSha256);
    if(c.mode!==captures[0].mode)throw new Error('Mixed screen modes');
    for(const r of c.rows)if(!r.complete)partials.push({sourceSha256:c.sourceSha256,row:structuredClone(r)});
    const rows=full(c),k=i===0?0:explicitOverlaps[i-1];
    if(!Number.isInteger(k)||k<0)throw new Error('Invalid overlap decision');
    if(i>0&&k!==0&&!suggestOverlap(captures[i-1],c).some(v=>v.length===k))throw new Error('Cannot merge incomplete, unknown, or conflicting overlap');
    const mapping:number[]=[];
    for(const [j,r] of rows.entries()){
      const provenance={sourceSha256:c.sourceSha256,rowKey:r.rowKey};
      if(j<k){const idx=previousIndices[previousIndices.length-k+j];groups[idx].observations.push(provenance);mapping.push(idx);}
      else{mapping.push(groups.length);groups.push({kindId:r.kindId,levels:[...r.levels],observations:[provenance]});}
    }
    previousIndices=mapping;
  }
  return {mode:captures[0].mode,groups,partialObservations:partials,explicitOverlaps:[...explicitOverlaps]};
}
