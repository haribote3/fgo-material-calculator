import test from 'node:test';
import assert from 'node:assert/strict';
import {feature32,featureDistances,validateLibrary,parseCrops,rankFeatures,rankBatch,MAX_CROPS} from '../dist/recognition-core.js';
const image=(variant=0)=>Uint8ClampedArray.from({length:4096},(_,i)=>{
  if(i%4===3)return 255;
  const p=Math.floor(i/4),x=p%32,y=Math.floor(p/32);
  return variant===0?(x*7+y*3)%256:variant===1?(x*3+y*7)%256:variant===2?(i%4===0?200:0):0;
});
const ref=(id,variant,f,label=id)=>({id,variant,label,sourceSha256:'a'.repeat(64),feature:f});
test('manual crop parser uses integer coordinates and refuses clipped or empty regions',()=>{
  assert.deepEqual(parseCrops('',32,32),[{x:0,y:0,w:32,h:32}]);
  assert.deepEqual(parseCrops('0,0,32,32\n16,16,16,16',32,32),[{x:0,y:0,w:32,h:32},{x:16,y:16,w:16,h:16}]);
  for(const v of ['-1,0,10,10','0,0,0,10','20,20,20,20','0.5,0,2,2','0,,1,1','0,0,1,1,2',Array(MAX_CROPS+1).fill('0,0,1,1').join('\n')])assert.throws(()=>parseCrops(v,32,32));
});
test('feature extraction is deterministic and measures identical and dissimilar images',()=>{
  const a=feature32(image()),b=feature32(image(1));
  assert.equal(a.rgb.length,192);assert.equal(a.hash.length,64);
  assert.deepEqual(feature32(image()),a);
  assert.deepEqual(featureDistances(a,a),{hashDistance:0,colorDistance:0});
  assert.ok(featureDistances(a,b).hashDistance>10);assert.ok(featureDistances(a,b).colorDistance>0);
  assert.throws(()=>feature32(new Uint8ClampedArray(4)));
});
test('transparent pixel colors are ignored on a white background',()=>{
  const a=new Uint8ClampedArray(4096),b=new Uint8ClampedArray(4096);
  for(let i=0;i<4096;i+=4){a[i]=230;b[i+1]=100;}
  assert.deepEqual(feature32(a),feature32(b));
});
test('multiple variants are ranked as one kind, best variant preserved',()=>{
  const a=feature32(image()),b=feature32(image(1));
  const r=rankFeatures(a,validateLibrary([ref('1','bad',b),ref('2','base',b),ref('1','good',a)]));
  for(const rank of [r.phash,r.combined]){
    assert.equal(rank.candidates.length,2);assert.equal(rank.candidates[0].id,'1');assert.equal(rank.candidates[0].variant,'good');assert.equal(rank.candidates[0].score,0);assert.ok(rank.gap>0);
  }
});
test('equal candidates and single candidates expose ambiguity; no acceptance field',()=>{
  const a=feature32(image()),r=rankFeatures(a,[ref('1','base',a),ref('2','base',a)]);
  assert.equal(r.phash.gap,0);assert.equal(r.combined.gap,0);assert.equal(rankFeatures(a,[ref('1','base',a)]).combined.gap,null);
  assert.equal(Object.hasOwn(r,'accepted'),false);
});
test('combined method distinguishes equal hash but different spatial colors',()=>{
  const a=feature32(image()),different={hash:a.hash,rgb:a.rgb.map(x=>255-x)};
  const r=rankFeatures(a,[ref('1','base',different),ref('2','base',a)]);
  assert.equal(r.phash.gap,0);assert.equal(r.combined.candidates[0].id,'2');assert.ok(r.combined.gap>0);
});
test('library validation refuses malformed data, invalid IDs and duplicate variants',()=>{
  const a=feature32(image());
  for(const invalid of [[ref('0','base',a)],[ref('1','',a)],[ref('1','base',a),ref('1','base',a)],[ref('1','base',{hash:'x',rgb:[]})],[{...ref('1','base',a),sourceSha256:'x'}]])assert.throws(()=>validateLibrary(invalid));
  const v=validateLibrary([{...ref('1','base',a),private:'discard'}]);assert.equal(v[0].private,undefined);
});
test('batch returns a candidate list per crop without merging repeated kinds',()=>{
  const a=feature32(image()),b=feature32(image(1)),refs=[ref('1','a',a),ref('2','b',b)];
  const r=rankBatch([image(),image(1),image()],refs);
  assert.deepEqual(r.map(x=>x.combined.candidates[0].id),['1','2','1']);
  assert.throws(()=>rankBatch([image()],[]));assert.throws(()=>rankBatch([],refs));
});
