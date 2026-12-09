// Independent calculator. Only confirmed owned, released JP servants are selected.
// No network, image data, Chaldea data, or default stock assumptions.
export const MATERIAL_SCHEMA=1;
type Obj=Record<string,unknown>;
const materialTiers = ['bronze', 'silver', 'gold'] as const;
export type MaterialTier = typeof materialTiers[number];
export function materialTier(value: unknown): MaterialTier | undefined {
  return materialTiers.find(tier => tier === value);
}
export function materialOrder(value?: MaterialTier) {
  return value === undefined ? materialTiers.length : materialTiers.indexOf(value);
}
export function materialUses(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((use): use is string => typeof use === 'string') : undefined;
}
export function isSkillMaterial(entry: {name: string; type?: string; uses?: string[]}) {
  if (entry.type === 'svtCoin' || entry.type === 'qp') return false;
  if (entry.type === 'tdLvUp' && /(?:ピース|モニュメント)$/.test(entry.name.trim())) return true;
  return entry.uses ? entry.uses.includes('skill') || entry.uses.includes('appendSkill') : entry.type === 'skillLvUp';
}
export function isInventoryReviewItem(entry: {name: string; type?: string; uses?: string[]}) {
  return isSkillMaterial(entry) || (entry.type === 'skillLvUp' && /コード・オープナー$/.test(entry.name.trim()));
}
export type Resource={id:string;name:string;type:string;amount:number;background?:MaterialTier;uses?:string[]};
export type Step={qp:number;items:Resource[]};
export type Servant={collectionNo:string;atlasId:string;name:string;normal:Record<string,Step>;append:Record<string,Step>;appendUnlock:Record<string,Resource[]>;coinId:string|null};
export type Catalog={schemaVersion:1;region:'JP';source:'Atlas Academy';dataVersion:string;sourceSha256:string;servants:Servant[];unavailable:{collectionNo:string;reason:string}[]};
export type Level=number|null;
export type Individual={individualId:string;collectionNo:string;normal:Level[];append:Level[];normalTargets:Level[];appendTargets:Level[]};
export type Plan={schemaVersion:1;individuals:Individual[];stock:Record<string,number|null>;qp:number|null};
const object=(v:unknown,where:string):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error(where+': object required');return v as Obj;};
const id=(v:unknown,where:string):string=>{const s=typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;if(typeof s!=='string'||!/^[1-9]\d*$/.test(s)||!Number.isSafeInteger(Number(s)))throw new Error(where+': invalid positive ID');return s;};
const text=(v:unknown,where:string,max=200):string=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw new Error(where+': invalid text');return v;};
const integer=(v:unknown,where:string,min=0,max=Number.MAX_SAFE_INTEGER):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new Error(where+': invalid integer');return v;};
const array=(v:unknown,where:string,max=10000):unknown[]=>{if(!Array.isArray(v)||v.length>max)throw new Error(where+': invalid array');return v;};
const nullable=(v:unknown,where:string)=>v===null?null:integer(v,where);
const plus=(a:number,b:number)=>integer(a+b,'total');
function rawResources(v:unknown,where:string):Resource[]{
  return array(v,where,100).map((x,i)=>{
    const row=object(x,where),item=object(row.item,where+'.item');
    if(item.itemSelects!==undefined&&(!Array.isArray(item.itemSelects)||item.itemSelects.length!==0))throw new Error(where+': alternative item selection unsupported');
    const type=text(item.type,where+'.type',80);
    if(type==='qp')throw new Error(where+': QP inside item list unsupported');
    const background=materialTier(item.background),uses=materialUses(item.uses);
    return {id:id(item.id,where+'.item.id'),name:text(item.name,where+'.item.name'),type,amount:integer(row.amount,where+'.amount',1),...(background?{background}:{}),...(uses?{uses}:{})};
  });
}
function rawSteps(v:unknown,where:string):Record<string,Step>{
  const src=object(v,where),out:Record<string,Step>={};
  for(const [k,x] of Object.entries(src)){
    if(!/^[1-9]$/.test(k))throw new Error(where+': unsupported level transition '+k);
    const row=object(x,where+'.'+k);
    out[k]={qp:integer(row.qp,where+'.qp'),items:rawResources(row.items,where+'.items')};
  }
  return out;
}
export function normalizeAtlasServant(input:unknown):Servant {
  const s=object(input,'servant'),collectionNo=id(s.collectionNo,'collectionNo'),atlasId=id(s.id,'atlasId'),name=text(s.name,'name');
  const normal=rawSteps(s.skillMaterials,'skillMaterials'),append=rawSteps(s.appendSkillMaterials,'appendSkillMaterials');
  const appendUnlock:Record<string,Resource[]>={};
  for(const a0 of array(s.appendPassive,'appendPassive',30)){
    const a=object(a0,'appendPassive row'),num=integer(a.num,'appendPassive.num',100,104),k=String(num-99);
    if(Object.hasOwn(appendUnlock,k))throw new Error('Duplicate append slot');
    const unlock=rawResources(a.unlockMaterials,'appendPassive.unlockMaterials');
    if(!unlock.length)throw new Error('Empty append unlock materials; explicit review required');
    appendUnlock[k]=unlock;
  }
  let coinId:string|null=null;
  if(s.coin!==null&&s.coin!==undefined){coinId=id(object(object(s.coin,'coin').item,'coin.item').id,'coinId');}
  // Reject mismatched coin metadata rather than aggregating a wrong kind of coin.
  for(const unlock of Object.values(appendUnlock))for(const item of unlock)if(item.type==='svtCoin'&&item.id!==coinId)throw new Error('Coin metadata mismatch');
  return {collectionNo,atlasId,name,normal,append,appendUnlock,coinId};
}
export function normalizeAtlasCatalog(input:unknown,allowed:unknown[],version:string,sha:string):Catalog{
  const source=Array.isArray(input)?array(input,'Atlas export',30000):[object(input,'Atlas servant')];
  const whitelist=new Set(allowed.map(x=>id(x,'confirmed released collectionNo')));
  if(!whitelist.size||whitelist.size>2000)throw new Error('Select 1–2000 confirmed released servant numbers');
  if(!/^[0-9a-f]{64}$/.test(sha))throw new Error('Invalid source SHA-256');
  const dataVersion=text(version,'dataVersion');
  const rows=new Map<string,unknown[]>();
  for(const x of source){
    if(!x||typeof x!=='object'||Array.isArray(x))continue;
    const k=String((x as Obj).collectionNo);
    if(!whitelist.has(k))continue;
    const list=rows.get(k)??[];list.push(x);rows.set(k,list);
  }
  const servants:Servant[]=[],unavailable:Catalog['unavailable']=[];
  for(const collectionNo of whitelist){
    const list=rows.get(collectionNo)??[];
    if(list.length!==1){unavailable.push({collectionNo,reason:list.length?'Ambiguous collectionNo':'Missing servant'});continue;}
    try{servants.push(normalizeAtlasServant(list[0]));}catch(e){unavailable.push({collectionNo,reason:String(e)});}
  }
  servants.sort((a,b)=>Number(a.collectionNo)-Number(b.collectionNo));
  return {schemaVersion:1,region:'JP',source:'Atlas Academy',dataVersion,sourceSha256:sha,servants,unavailable};
}
function readResources(v:unknown):Resource[]{
  return array(v,'resources',100).map(x=>{const r=object(x,'resource'),type=text(r.type,'type',80),background=materialTier(r.background),uses=materialUses(r.uses);if(type==='qp')throw new Error('QP in resource');return {id:id(r.id,'item ID'),name:text(r.name,'item name'),type,amount:integer(r.amount,'amount',1),...(background?{background}:{}),...(uses?{uses}:{})};});
}
function readSteps(v:unknown):Record<string,Step>{
  const out:Record<string,Step>={};
  for(const [k,v0] of Object.entries(object(v,'steps'))){if(!/^[1-9]$/.test(k))throw new Error('Invalid step');const s=object(v0,'step');out[k]={qp:integer(s.qp,'qp'),items:readResources(s.items)};}
  return out;
}
export function validateCatalog(input:unknown):Catalog{
  const c=object(input,'catalog');
  if(c.schemaVersion!==1||c.region!=='JP'||c.source!=='Atlas Academy'||typeof c.sourceSha256!=='string'||!/^[0-9a-f]{64}$/.test(c.sourceSha256))throw new Error('Unsupported catalog provenance');
  const seen=new Set<string>(),atlasSeen=new Set<string>();
  const servants=array(c.servants,'servants',2000).map(x=>{
    const s=object(x,'servant'),collectionNo=id(s.collectionNo,'collectionNo'),atlasId=id(s.atlasId,'atlasId'),name=text(s.name,'name');
    if(seen.has(collectionNo)||atlasSeen.has(atlasId))throw new Error('Duplicate catalog ID');
    seen.add(collectionNo);atlasSeen.add(atlasId);
    const appendUnlock:Record<string,Resource[]>={},coinId=s.coinId===null?null:id(s.coinId,'coin ID');
    for(const [k,v] of Object.entries(object(s.appendUnlock,'appendUnlock'))){
      if(!/^[1-5]$/.test(k))throw new Error('Invalid unlock slot');
      const r=readResources(v);if(!r.length||r.some(i=>i.type==='svtCoin'&&i.id!==coinId))throw new Error('Invalid unlock materials');
      appendUnlock[k]=r;
    }
    return {collectionNo,atlasId,name,normal:readSteps(s.normal),append:readSteps(s.append),appendUnlock,coinId};
  });
  const unavailable=array(c.unavailable,'unavailable',2000).map(x=>{const r=object(x,'unavailable');const collectionNo=id(r.collectionNo,'collectionNo');if(seen.has(collectionNo))throw new Error('Duplicate unavailable ID');seen.add(collectionNo);return {collectionNo,reason:text(r.reason,'reason',500)};});
  return {schemaVersion:1,region:'JP',source:'Atlas Academy',sourceSha256:c.sourceSha256,dataVersion:text(c.dataVersion,'dataVersion'),servants,unavailable};
}
export const emptyPlan=():Plan=>({schemaVersion:1,individuals:[],stock:{},qp:null});
function levels(v:unknown,where:string,len:number,min:number):Level[]{
  const a=array(v,where,len);if(a.length!==len)throw new Error(where+': invalid slot count');
  return a.map(x=>x===null?null:integer(x,where,min,10));
}
export function validatePlan(input:unknown):Plan{
  const p=object(input,'plan');if(p.schemaVersion!==1)throw new Error('Unsupported plan version');
  const seen=new Set<string>();
  const individuals=array(p.individuals,'individuals',3000).map(x=>{
    const s=object(x,'individual'),individualId=text(s.individualId,'individualId',80);
    if(!/^[A-Za-z0-9_-]+$/.test(individualId)||seen.has(individualId))throw new Error('Invalid or duplicate individual ID');
    seen.add(individualId);
    return {individualId,collectionNo:id(s.collectionNo,'collectionNo'),normal:levels(s.normal,'normal',3,0),append:levels(s.append,'append',5,0),normalTargets:levels(s.normalTargets,'normalTargets',3,1),appendTargets:levels(s.appendTargets,'appendTargets',5,0)};
  });
  const stock:Plan['stock']={};for(const [k,v] of Object.entries(object(p.stock,'stock'))){stock[id(k,'stock ID')]=nullable(v,'stock count');}
  return {schemaVersion:1,individuals,stock,qp:nullable(p.qp,'owned QP')};
}
type Cost={qp:number;items:Map<string,Resource>};
const zero=():Cost=>({qp:0,items:new Map()});
function addItem(cost:Cost,item:Resource){
  const prev=cost.items.get(item.id);
  if(prev&&prev.type!==item.type)throw new Error('Resource type mismatch for '+item.id);
  cost.items.set(item.id,{...item,amount:plus(prev?.amount??0,item.amount)});
}
function addCost(total:Cost,c:Cost){total.qp=plus(total.qp,c.qp);for(const item of c.items.values())addItem(total,item);}
type Issue={individualId:string;collectionNo:string;mode:'normal'|'append';slot:number;reason:string};
export function calculate(inputCatalog:unknown,inputPlan:unknown){
  const catalog=validateCatalog(inputCatalog),plan=validatePlan(inputPlan),lookup=new Map(catalog.servants.map(x=>[x.collectionNo,x]));
  const total=zero(),normalTotal=zero(),appendTotal=zero(),issues:Issue[]=[],breakdown=[];
  let requestedSlots=0,computedSlots=0;
  for(const individual of plan.individuals){
    const servant=lookup.get(individual.collectionNo),cost=zero();
    for(const mode of ['normal','append'] as const){
      const current=individual[mode],targets=mode==='normal'?individual.normalTargets:individual.appendTargets;
      for(let i=0;i<targets.length;i++){
        const goal=targets[i],from=current[i];if(goal===null||goal===0)continue;
        requestedSlots++;
        const issue=(reason:string)=>issues.push({individualId:individual.individualId,collectionNo:individual.collectionNo,mode,slot:i+1,reason});
        if(!servant){issue('missing-catalog');continue;}
        if(from===null){issue('unknown-current-level');continue;}
        // Normal locked slots may require story/ascension. No invented unlock cost.
        if(mode==='normal'&&from===0){issue('normal-skill-locked');continue;}
        if(mode==='append'&&!Object.hasOwn(servant.appendUnlock,String(i+1))){issue('missing-append-slot');continue;}
        if(goal<=from){computedSlots++;continue;}
        const slotCost=zero();let valid=true;
        if(mode==='append'&&from===0)for(const item of servant.appendUnlock[String(i+1)])addItem(slotCost,item);
        for(let level=Math.max(1,from);level<goal;level++){
          const step=servant[mode][String(level)];
          if(!step){issue('missing-step-'+level);valid=false;break;}
          slotCost.qp=plus(slotCost.qp,step.qp);for(const item of step.items)addItem(slotCost,item);
        }
        // Atomic per slot: do not include a partly known path.
        if(valid){addCost(cost,slotCost);addCost(mode==='normal'?normalTotal:appendTotal,slotCost);computedSlots++;}
      }
    }
    addCost(total,cost);
    breakdown.push({individualId:individual.individualId,collectionNo:individual.collectionNo,name:servant?.name??null,qp:cost.qp,items:[...cost.items.values()]});
  }
  const coinNames=new Map(catalog.servants.filter(s=>s.coinId!==null).map(s=>[s.coinId as string,s.name]));
  const resources=[...total.items.values()].map(item=>{
    const owned=Object.hasOwn(plan.stock,item.id)?plan.stock[item.id]:null;
    return {id:item.id,name:item.name,type:item.type,background:item.background,uses:item.uses,servantName:coinNames.get(item.id)??null,required:item.amount,normalRequired:normalTotal.items.get(item.id)?.amount??0,appendRequired:appendTotal.items.get(item.id)?.amount??0,owned,shortage:owned===null?null:Math.max(0,item.amount-owned)};
  }).sort((a,b)=>Number(a.id)-Number(b.id));
  return {schemaVersion:1,source:'Atlas Academy',dataVersion:catalog.dataVersion,sourceSha256:catalog.sourceSha256,individualCount:plan.individuals.length,requestedSlots,computedSlots,completeForRequestedSlots:issues.length===0,issues,resources,qp:{required:total.qp,normalRequired:normalTotal.qp,appendRequired:appendTotal.qp,owned:plan.qp,shortage:plan.qp===null?null:Math.max(0,total.qp-plan.qp)},allRequiredStockKnown:resources.every(r=>r.owned!==null)&&(total.qp===0||plan.qp!==null),breakdown};
}
