import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAtlasCatalog,normalizeAtlasServant,validateCatalog,validatePlan,calculate,emptyPlan} from '../dist/material-core.js';
import {AtlasData,applySkillReadings,highestSkillLevels,servantDirectoryLabels,servantLabel,workflowPlan} from '../dist/workflow-data.js';
const mat={id:90001,name:'Synthetic A',type:'skillLvUp',itemSelects:[]},lore={id:90003,name:'Synthetic lore',type:'skillLvUp'},coin={id:90002,name:'Synthetic coin',type:'svtCoin'};
const step=(qp,items)=>({qp,items});
const cost=(item,amount)=>({item,amount});
const make=()=>({id:900001,collectionNo:90001,name:'Synthetic',skillMaterials:Object.fromEntries(Array.from({length:9},(_,i)=>[String(i+1),step((i+1)*1000,[cost(i===8?lore:mat,i===8?1:i+1)])])),appendSkillMaterials:Object.fromEntries(Array.from({length:9},(_,i)=>[String(i+1),step((i+1)*2000,[cost(i===8?lore:mat,i===8?1:i+2)])])),coin:{item:coin},appendPassive:Array.from({length:5},(_,i)=>({num:100+i,unlockMaterials:[cost(coin,120)]})).reverse()});
const catalog=(x=make(),allowed=[90001])=>normalizeAtlasCatalog(x,allowed,'synthetic','a'.repeat(64));
const person=(overrides={})=>({individualId:'one',collectionNo:'90001',normal:[1,9,10],append:[0,1,9,10,0],normalTargets:[3,10,10],appendTargets:[2,null,10,null,null],...overrides});
const plan=(people=[person()],stock={90001:5,90002:100,90003:0},qp=5000)=>({schemaVersion:1,individuals:people,stock,qp});
const resource=(r,i)=>r.resources.find(x=>x.id===String(i));
test('servant labels distinguish same-class names and keep the original collection numbers', () => {
  const entries = [
    {id:'166', name:'ＢＢ', classLabel:'月'}, {id:'220', name:'BB', classLabel:'月'},
    {id:'424', name:'岸波白野', classLabel:'月'}, {id:'425', name:'岸波白野', classLabel:'月'},
    {id:'18', name:'エリザベート・バートリー', classLabel:'槍'},
    {id:'457', name:'エリザベート・バートリー', classLabel:'槍'},
    {id:'90001', name:'同名', classLabel:'剣'}, {id:'90002', name:'同名', classLabel:'剣'},
  ];
  const labels = servantDirectoryLabels(entries);
  assert.equal(labels.get('166'), '月 BB');
  assert.equal(labels.get('220'), '月 水着BB');
  assert.equal(labels.get('424'), '月 岸波白野（男性）');
  assert.equal(labels.get('425'), '月 岸波白野（女性）');
  assert.equal(labels.get('457'), '槍 エリザベート・バートリー（★5）');
  assert.equal(labels.get('90001'), '剣 同名（No.90001）');
  assert.equal(new Set(labels.values()).size, entries.length);
});
test('workflow keeps an observed locked append slot distinct from level one through backup',()=>{
  const input=emptyPlan();
  applySkillReadings(input,[{code:'90001',mode:'append',values:[0,1,9,10,0]}]);
  assert.deepEqual(input.individuals[0].append,[0,1,9,10,0]);
  assert.deepEqual(workflowPlan(JSON.parse(JSON.stringify(input))).individuals[0].append,[0,1,9,10,0]);
});
test('multiple copies use the highest observed level in each slot', () => {
  const normal = values => ({code:'357', mode:'normal', values});
  const lower = {...normal([10,10,1]), corrected:[false,false,true]};
  const higher = normal([10,10,10]);
  for (const rows of [[lower, higher], [higher, lower]]) {
    const input = emptyPlan();
    applySkillReadings(input, rows);
    assert.deepEqual(highestSkillLevels(rows, 'normal'), [10,10,10]);
    assert.equal(input.individuals.length, 1);
    assert.deepEqual(input.individuals[0].normal, [10,10,10]);
    applySkillReadings(input, [normal([10,10,1])]);
    assert.deepEqual(input.individuals[0].normal, [10,10,10]);
    applySkillReadings(input, [lower]);
    assert.deepEqual(input.individuals[0].normal, [10,10,1]);
  }
  assert.deepEqual(highestSkillLevels([{values:[0,1,null,9,1]},{values:[1,0,null,8,10]}], 'append'), [1,1,null,9,10]);
});
test('Atlas adapter maps from level 1..9 and append slot numbers, not array order',()=>{
  const s=normalizeAtlasServant(make());assert.equal(s.collectionNo,'90001');assert.equal(s.normal['9'].items[0].id,'90003');assert.equal(s.appendUnlock['5'][0].amount,120);assert.equal(s.coinId,'90002');
});
test('normal 1->3 and 9->10, append 0->2 and 9->10, QP and stock differences',()=>{
  const r=calculate(catalog(),plan());
  assert.equal(r.qp.required,32000); // 1k+2k+9k +2k+18k
  assert.equal(r.qp.shortage,27000);assert.equal(r.qp.normalRequired,12000);assert.equal(r.qp.appendRequired,20000);
  assert.equal(resource(r,90001).required,5);assert.equal(resource(r,90001).shortage,0);
  assert.equal(resource(r,90002).required,120);assert.equal(resource(r,90002).shortage,20);
  assert.equal(resource(r,90003).required,2);assert.equal(resource(r,90003).shortage,2);
  assert.equal(r.requestedSlots,5);assert.equal(r.computedSlots,5);assert.equal(r.completeForRequestedSlots,true);
});
test('separate owned individuals, shared coin balance and material totals',()=>{
  const a=person({normalTargets:[null,null,null],appendTargets:[1,null,null,null,1]}),b=person({individualId:'two',normalTargets:[null,null,null],appendTargets:[1,null,null,null,null]});
  const r=calculate(catalog(),plan([a,b],{90002:200},null));
  assert.equal(resource(r,90002).required,360);assert.equal(resource(r,90002).owned,200);assert.equal(resource(r,90002).shortage,160);
  assert.equal(r.qp.required,0);assert.equal(r.breakdown.length,2);
});
test('locked and unknown normal/append levels are unresolved, not inferred',()=>{
  const r=calculate(catalog(),plan([person({normal:[0,null,10],append:[null,1,9,10,0],normalTargets:[9,9,9],appendTargets:[10,null,null,null,0]})],{},null));
  assert.equal(r.completeForRequestedSlots,false);assert.equal(r.requestedSlots,4);assert.equal(r.computedSlots,1);
  assert.deepEqual(r.issues.map(x=>x.reason),['normal-skill-locked','unknown-current-level','unknown-current-level']);assert.equal(r.qp.required,0);
});
test('unknown inventory distinct from zero; current above goal never refunds',()=>{
  const r=calculate(catalog(),plan([person()],{90002:0},null));
  assert.equal(resource(r,90001).owned,null);assert.equal(resource(r,90001).shortage,null);
  assert.equal(resource(r,90002).shortage,120);assert.equal(r.qp.shortage,null);assert.equal(r.allRequiredStockKnown,false);
  const n=calculate(catalog(),plan([person({normal:[10,10,10],append:[10,10,10,10,10],normalTargets:[9,9,9],appendTargets:[9,9,9,9,9]})]));
  assert.equal(n.qp.required,0);assert.equal(n.resources.length,0);assert.equal(n.completeForRequestedSlots,true);
});
test('missing step blocks whole slot, not just the missing transition',()=>{
  const s=make();delete s.skillMaterials['2'];
  const p=person({normalTargets:[3,null,null],appendTargets:[null,null,null,null,null]});
  const r=calculate(catalog(s),plan([p]));assert.equal(r.qp.required,0);assert.deepEqual(r.resources,[]);assert.equal(r.issues[0].reason,'missing-step-2');
});
test('missing append slot, missing servant, and duplicate catalog IDs are not silently filled',()=>{
  const s=make();s.appendPassive=s.appendPassive.filter(x=>x.num!==104);
  const p=person({normalTargets:[null,null,null],appendTargets:[null,null,null,null,1]});
  assert.equal(calculate(catalog(s),plan([p])).issues[0].reason,'missing-append-slot');
  const c=catalog(s,[90001,90010]);assert.equal(c.unavailable[0].collectionNo,'90010');
  assert.ok(calculate(c,plan([person({collectionNo:'90010'})])).issues.every(x=>x.reason==='missing-catalog'));
  assert.equal(catalog([s,s]).servants.length,0);assert.throws(()=>validateCatalog({...c,servants:[c.servants[0],c.servants[0]]}));
});
test('only confirmed release whitelist retained; source metadata, unknown keys discarded',()=>{
  const s=make(),other={...make(),collectionNo:90010,id:900010,name:'Other',extraAssets:{secret:'not retained'}};
  const c=catalog([s,other]);assert.equal(c.servants.length,1);assert.equal(c.servants[0].collectionNo,'90001');assert.ok(!JSON.stringify(c).includes('extraAssets'));
  assert.equal(c.sourceSha256,'a'.repeat(64));assert.throws(()=>catalog([s,other],[]));
});
test('malformed Atlas rows, duplicate unlock slots, wrong coin, alternatives fail closed',()=>{
  const candidates=[()=>{const s=make();s.skillMaterials['1'].qp=-1;return s;},()=>{const s=make();s.appendPassive.push(s.appendPassive[0]);return s;},()=>{const s=make();s.coin.item={...coin,id:9};return s;},()=>{const s=make();s.skillMaterials['1'].items=[cost({...mat,itemSelects:[{}]},1)];return s;}];
  for(const f of candidates){const c=catalog(f());assert.equal(c.servants.length,0);assert.equal(c.unavailable.length,1);}
});
test('invalid plan values, duplicate individuals, negative stock and unsafe IDs rejected',()=>{
  for(const p of [plan([person(),person()]),plan([person({normal:[1,2]})]),plan([person({normal:[1,2,11]})]),plan([person({normalTargets:[0,1,1]})]),plan([person()],{90001:-1}),plan([person()],JSON.parse('{"__proto__":1}')),plan([person()],{},1.5)])assert.throws(()=>validatePlan(p));
  assert.deepEqual(validatePlan(emptyPlan()),emptyPlan());
});
test('calculation and normalization do not mutate inputs',()=>{
  const x=catalog(),p=plan(),before=structuredClone({x,p});calculate(x,p);assert.deepEqual({x,p},before);
});
test('317 distinct owned individuals are aggregated without merging IDs',()=>{
  const people=Array.from({length:317},(_,i)=>person({individualId:'synthetic-'+i,normal:[9,10,10],normalTargets:[10,10,10],appendTargets:[null,null,null,null,null]}));
  const r=calculate(catalog(),plan(people,{90003:100},0));
  assert.equal(r.individualCount,317);assert.equal(r.requestedSlots,951);assert.equal(resource(r,90003).required,317);assert.equal(resource(r,90003).shortage,217);assert.equal(r.qp.required,317*9000);
});

test('calculation reuses queued prefetches, loads details in parallel, and retries a failed servant', async t=>{
  const ids=Array.from({length:10},(_,i)=>String(90001+i));
  const failed=ids.at(-1), requests=new Map();
  let active=0, peak=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/basic_servant.json')) return Response.json(ids.map(id=>({
      id:Number(id)+100000,collectionNo:Number(id),name:'Synthetic',type:'normal',className:'saber',
    })));
    const id=url.split('/').at(-1), attempts=(requests.get(id)??0)+1;
    requests.set(id,attempts);
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    if(id===failed&&attempts===1) return new Response(null,{status:503});
    return Response.json({...make(),id:Number(id)+100000,collectionNo:Number(id)});
  });
  const atlas=new AtlasData();
  const preparing=atlas.prefetch(ids.slice(0,3));
  const input=plan(ids.map(id=>person({individualId:`p-${id}`,collectionNo:id})));
  const partial=await atlas.calculate(input);
  await preparing;
  assert.ok(peak>1&&peak<=8);
  assert.deepEqual([...requests.values()],Array(ids.length).fill(1));
  assert.deepEqual([...new Set(partial.issues.map(issue=>issue.collectionNo))],[failed]);
  assert.ok((await atlas.calculate(input)).completeForRequestedSlots);
  assert.equal(requests.get(failed),2);
  assert.equal(servantLabel((await atlas.servantList())[0]),'剣 Synthetic');
});
