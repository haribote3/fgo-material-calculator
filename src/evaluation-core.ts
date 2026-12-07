import {FEATURE_VERSION,RANKING_VERSION,isId,validateRect,type Rect} from './recognition-core.js';
type Obj=Record<string,unknown>;
type Split='tuning'|'holdout';
const record=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Expected object');return v as Obj;};
const hash=(v:unknown):string=>{if(typeof v!=='string'||!/^[0-9a-f]{64}$/.test(v))throw new Error('Invalid SHA-256');return v;};
const rect=(v:unknown):Rect=>{
  const r=record(v),{x,y,w,h}=r;if(typeof x!=='number'||typeof y!=='number'||typeof w!=='number'||typeof h!=='number')throw new Error('Invalid rectangle');
  return validateRect({x,y,w,h},Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER);
};
const key=(h:string,r:Rect)=>JSON.stringify([h,r.x,r.y,r.w,r.h]);
type Rank={ids:string[];gap:number|null};
type Observation={sourceSha256:string;rect:Rect;phash:Rank;combined:Rank;selectedId:string|null;review:string};
type Truth={sourceSha256:string;rect:Rect;split:Split;expectedId:string|null};
function rank(input:unknown,mode:string,refIds:Set<string>):Rank {
  const r=record(input);
  if(r.mode!==mode||!Array.isArray(r.candidates)||r.candidates.length!==Math.min(5,refIds.size))throw new Error('Invalid ranking');
  const ids:string[]=[],scores:number[]=[];
  for(const c0 of r.candidates){
    const c=record(c0);if(!isId(c.id)||!refIds.has(c.id)||ids.includes(c.id)||typeof c.score!=='number'||!Number.isFinite(c.score)||c.score<0||c.score>1||(scores.length>0&&scores[scores.length-1]>c.score))throw new Error('Invalid candidate');
    ids.push(c.id);scores.push(c.score);
  }
  const gap=r.gap;
  if(gap!==null&&(typeof gap!=='number'||!Number.isFinite(gap)||gap<0||gap>1))throw new Error('Invalid rank gap');
  if(ids.length>1?(gap===null||Math.abs((gap as number)-(scores[1]-scores[0]))>1e-9):gap!==null)throw new Error('Rank gap does not match scores');
  return {ids,gap:gap as number|null};
}
type Stats={known:number;negative:number;referenceCovered:number;phash:{top1:number;top3:number;ties:number};combined:{top1:number;top3:number;ties:number};reviewed:number;reviewCorrect:number;negativeSelected:number;unreviewed:number;unmatchedTruth:number};
const empty=():Stats=>({known:0,negative:0,referenceCovered:0,phash:{top1:0,top3:0,ties:0},combined:{top1:0,top3:0,ties:0},reviewed:0,reviewCorrect:0,negativeSelected:0,unreviewed:0,unmatchedTruth:0});
export function evaluateReports(reportInputs:unknown[],truthInputs:unknown[]){
  if(!reportInputs.length||!truthInputs.length)throw new Error('Select both recognition reports and independent truth files');
  const obs=new Map<string,Observation>(),truth=new Map<string,Truth>(),imageSplits=new Map<string,Split>();
  let fingerprint:string|null=null,refIds=new Set<string>(),refHashes=new Set<string>(),manifestText:string|null=null;
  for(const input of reportInputs){
    const r=record(input);if(r.schemaVersion!==2||r.featureVersion!==FEATURE_VERSION||r.rankingVersion!==RANKING_VERSION)throw new Error('Unsupported recognition report version');
    const fp=hash(r.referenceFingerprint),source=hash(r.sourceSha256);
    if(!Array.isArray(r.referenceManifest)||!r.referenceManifest.length||r.referenceManifest.length>4096)throw new Error('Invalid reference manifest');
    const manifest=r.referenceManifest.map(x=>{const v=record(x);if(!isId(v.id)||typeof v.variant!=='string'||!v.variant.trim())throw new Error('Invalid reference manifest row');return {id:v.id,variant:v.variant,sourceSha256:hash(v.sourceSha256)};});
    const m=JSON.stringify(manifest);
    if(fingerprint!==null&&(fp!==fingerprint||m!==manifestText))throw new Error('Do not mix different reference libraries');
    if(fingerprint===null){fingerprint=fp;manifestText=m;refIds=new Set(manifest.map(x=>x.id));refHashes=new Set(manifest.map(x=>x.sourceSha256));}
    if(refHashes.has(source))throw new Error('Exact input file also used as reference; use independent evaluation images');
    if(typeof r.imageWidth!=='number'||typeof r.imageHeight!=='number'||!Number.isSafeInteger(r.imageWidth)||!Number.isSafeInteger(r.imageHeight)||r.imageWidth<1||r.imageHeight<1||!Array.isArray(r.rows)||!r.rows.length||r.rows.length>100)throw new Error('Invalid report dimensions or row count');
    for(const row0 of r.rows){
      const row=record(row0),region=validateRect(rect(row.rect),r.imageWidth,r.imageHeight),k=key(source,region),match=record(row.match);
      if(obs.has(k))throw new Error('Duplicate recognition sample');
      const review=row.review,selected=row.selectedId;
      if(typeof review!=='string'||!['selected','manual','unknown','unreviewed'].includes(review)||((review==='selected'||review==='manual')?!isId(selected):selected!==null))throw new Error('Invalid review state');
      const phash=rank(match.phash,'phash',refIds),combined=rank(match.combined,'combined',refIds);
      if(review==='selected'&&!phash.ids.includes(selected as string)&&!combined.ids.includes(selected as string))throw new Error('Selected candidate not present');
      obs.set(k,{sourceSha256:source,rect:region,phash,combined,selectedId:selected as string|null,review});
    }
  }
  for(const input of truthInputs){
    const t=record(input);if(t.schemaVersion!==1||!Array.isArray(t.samples)||!t.samples.length)throw new Error('Invalid ground truth file');
    for(const v0 of t.samples){
      const v=record(v0),source=hash(v.sourceSha256),region=rect(v.rect),k=key(source,region),split=v.split,expectedId=v.expectedId;
      if(split!=='tuning'&&split!=='holdout')throw new Error('Invalid evaluation split');
      if(expectedId!==null&&!isId(expectedId))throw new Error('Fill all independent truth IDs; null means known non-target, not unknown');
      if(truth.has(k))throw new Error('Duplicate ground truth sample');
      if(refHashes.has(source))throw new Error('Exact truth image also used as reference');
      if(imageSplits.has(source)&&imageSplits.get(source)!==split)throw new Error('The same screenshot cannot belong to tuning and holdout');
      imageSplits.set(source,split);truth.set(k,{sourceSha256:source,rect:region,split,expectedId});
    }
  }
  const stats={tuning:empty(),holdout:empty()},errors:unknown[]=[],unmatchedTruth:Truth[]=[];
  for(const [k,t] of truth){
    const s=stats[t.split],o=obs.get(k);
    if(!o){s.unmatchedTruth++;unmatchedTruth.push(t);continue;}
    if(t.expectedId===null){s.negative++;if(o.selectedId!==null)s.negativeSelected++;}
    else{
      s.known++;if(refIds.has(t.expectedId))s.referenceCovered++;
      for(const m of ['phash','combined'] as const){
        if(o[m].ids[0]===t.expectedId)s[m].top1++;
        if(o[m].ids.slice(0,3).includes(t.expectedId))s[m].top3++;
        if(o[m].gap===0)s[m].ties++;
      }
      if(o.phash.ids[0]!==t.expectedId||o.combined.ids[0]!==t.expectedId)errors.push({...t,phashTop1:o.phash.ids[0]??null,combinedTop1:o.combined.ids[0]??null});
    }
    if(o.review==='unreviewed')s.unreviewed++;
    else{s.reviewed++;if(o.selectedId===t.expectedId)s.reviewCorrect++;}
  }
  const pct=(n:number,d:number)=>d?100*n/d:null;
  const rates=(s:Stats)=>({matchedKnown:s.known,matchedNegative:s.negative,referenceCoveragePct:pct(s.referenceCovered,s.known),phashTop1Pct:pct(s.phash.top1,s.known),phashTop3Pct:pct(s.phash.top3,s.known),combinedTop1Pct:pct(s.combined.top1,s.known),combinedTop3Pct:pct(s.combined.top3,s.known),reviewAccuracyPct:pct(s.reviewCorrect,s.reviewed),truthCoveragePct:pct(s.known+s.negative,s.known+s.negative+s.unmatchedTruth)});
  return {schemaVersion:1,featureVersion:FEATURE_VERSION,rankingVersion:RANKING_VERSION,referenceFingerprint:fingerprint,referenceKinds:refIds.size,
    counts:stats,rates:{tuning:rates(stats.tuning),holdout:rates(stats.holdout)},unlabeledResults:[...obs.keys()].filter(k=>!truth.has(k)).length,unmatchedTruth,errors,
    note:'Rates use matched truth rows only; inspect truthCoveragePct and unlabeledResults. Exact-file leakage checks cannot detect cropped or near-duplicate images. No automatic acceptance rate is measured.'};
}
