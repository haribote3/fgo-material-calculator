import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestOverlap,reconcileSequence} from '../dist/overlap.js';
const row=(id,key,levels=[1,2,3],complete=true)=>({kindId:id===null?null:String(id),rowKey:key,levels,complete});
const cap=(letter,rows,mode='normal')=>({sourceSha256:letter.repeat(64),mode,rows});
test('ordered overlap uses both ID and complete levels and merges only with explicit decision',()=>{
  const a=cap('a',[row(1,'1'),row(2,'2'),row(3,'3')]),b=cap('b',[row(2,'1'),row(3,'2'),row(4,'3')]);
  assert.deepEqual(suggestOverlap(a,b),[{length:2,distinctKinds:2,repeatedSignature:false}]);
  assert.equal(reconcileSequence([a,b],[0]).groups.length,6);
  const r=reconcileSequence([a,b],[2]);assert.deepEqual(r.groups.map(g=>g.kindId),['1','2','3','4']);assert.equal(r.groups[1].observations.length,2);assert.throws(()=>reconcileSequence([a,b],[]));
});
test('repeated identical rows stay separate and multiple overlaps remain candidates',()=>{
  const a=cap('a',[row(1,'1'),row(1,'2')]),b=cap('b',[row(1,'1'),row(1,'2'),row(2,'3')]);
  assert.deepEqual(suggestOverlap(a,b).map(x=>x.length),[1,2]);assert.equal(suggestOverlap(a,b)[1].repeatedSignature,true);
  assert.equal(reconcileSequence([a,b],[0]).groups.length,5);const r=reconcileSequence([a,b],[2]);assert.equal(r.groups.length,3);assert.equal(r.groups.filter(g=>g.kindId==='1').length,2);
});
test('different skill levels and unknown values never permit overlap',()=>{
  for(const r of [row(1,'1',[1,2,4]),row(1,'1',[1,null,3]),row(null,'1')]){
    const a=cap('a',[row(1,'1')]),b=cap('b',[r]);assert.deepEqual(suggestOverlap(a,b),[]);assert.throws(()=>reconcileSequence([a,b],[1]));
  }
});
test('partial edge rows are preserved; internal gaps are rejected',()=>{
  const a=cap('a',[row(1,'1'),row(2,'2'),row(3,'3',[null,null,null],false)]),b=cap('b',[row(null,'1',[null,null,null],false),row(2,'2'),row(3,'3')]);
  const r=reconcileSequence([a,b],[1]);assert.equal(r.partialObservations.length,2);assert.equal(r.groups.length,3);
  assert.throws(()=>suggestOverlap(cap('c',[row(1,'1'),row(null,'2',[null,null,null],false),row(2,'3')]),b));
});
test('multi-capture chain preserves each source observation and repeated types',()=>{
  const a=cap('a',[row(1,'1'),row(2,'2')]),b=cap('b',[row(2,'1'),row(3,'2')]),c=cap('c',[row(2,'1'),row(3,'2'),row(2,'3')]);
  const r=reconcileSequence([a,b,c],[1,2]);assert.deepEqual(r.groups.map(g=>g.kindId),['1','2','3','2']);assert.equal(r.groups[1].observations.length,3);assert.equal(r.groups[3].observations.length,1);
});
test('mixed modes, same file, invalid level values and unsupported merges are refused',()=>{
  const a=cap('a',[row(1,'1')]),append=cap('b',[row(1,'1',[0,1,2,3,10])],'append');
  assert.throws(()=>suggestOverlap(a,append));assert.throws(()=>reconcileSequence([a,a],[0]));assert.throws(()=>suggestOverlap(a,cap('b',[row(1,'1',[-1,1,2])])));assert.throws(()=>reconcileSequence([a,cap('b',[row(2,'1')])],[1]));
});
