import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateReports} from '../dist/evaluation-core.js';
import {FEATURE_VERSION,RANKING_VERSION} from '../dist/recognition-core.js';
const H=c=>c.repeat(64),R={x:0,y:0,w:32,h:32};
const ranking=(mode,ids=['101','102'])=>({mode,candidates:ids.map((id,i)=>({id,score:i*.2})),gap:ids.length>1?.2:null});
const report=(source=H('a'),review='selected',selectedId='101')=>({schemaVersion:2,featureVersion:FEATURE_VERSION,rankingVersion:RANKING_VERSION,sourceSha256:source,imageWidth:64,imageHeight:64,referenceFingerprint:H('c'),referenceManifest:[{id:'101',variant:'base',sourceSha256:H('d')},{id:'102',variant:'base',sourceSha256:H('e')}],rows:[{rect:R,review,selectedId,match:{phash:ranking('phash',['102','101']),combined:ranking('combined')}}]});
const truth=(source=H('a'),expectedId='101',split='holdout',rect=R)=>({schemaVersion:1,samples:[{sourceSha256:source,rect,split,expectedId}]});
test('separate top-1 and top-3 statistics and manual accuracy from independent truth',()=>{
  const r=evaluateReports([report()],[truth()]);
  assert.equal(r.rates.holdout.phashTop1Pct,0);assert.equal(r.rates.holdout.phashTop3Pct,100);assert.equal(r.rates.holdout.combinedTop1Pct,100);assert.equal(r.rates.holdout.reviewAccuracyPct,100);assert.equal(r.rates.tuning.phashTop1Pct,null);assert.equal(r.counts.holdout.known,1);
});
test('missing references and unmatched rows are explicit, not silently removed',()=>{
  const r=evaluateReports([report(),report(H('b'))],[truth(H('a'),'900'),truth(H('f'),'101')]);
  assert.equal(r.rates.holdout.referenceCoveragePct,0);assert.equal(r.rates.holdout.truthCoveragePct,50);assert.equal(r.unlabeledResults,1);assert.equal(r.unmatchedTruth.length,1);assert.equal(r.errors.length,1);
});
test('known negative and unreviewed are distinct from incorrect selected candidate',()=>{
  const r=evaluateReports([report(H('a'),'unknown',null),report(H('b'),'unreviewed',null),report(H('f'))],[truth(H('a'),null),truth(H('b'),'101','tuning'),truth(H('f'),null)]);
  assert.equal(r.counts.holdout.negative,2);assert.equal(r.counts.holdout.negativeSelected,1);assert.equal(r.rates.holdout.reviewAccuracyPct,50);assert.equal(r.counts.tuning.unreviewed,1);assert.equal(r.rates.tuning.reviewAccuracyPct,null);
});
test('rejects duplicate rows, invalid labels, version mismatch, mixed reference sets, and exact-file leakage',()=>{
  const mixed={...report(H('b')),referenceFingerprint:H('f')};
  for(const [reports,truths] of [[[report(),report()],[truth()]],[[report()],[truth(),truth()]],[[report()],[truth(H('a'),'')]],[[{...report(),schemaVersion:1}],[truth()]],[[report(),mixed],[truth()]],[[report(H('d'))],[truth()]],[[report()],[truth(H('d'))]],[[report()],[truth(),truth(H('a'),'101','tuning',{x:1,y:1,w:32,h:32})]]])assert.throws(()=>evaluateReports(reports,truths));
});
test('rejects candidate duplication and malformed review states',()=>{
  const a=report();a.rows[0].match.combined=ranking('combined',['101','101']);assert.throws(()=>evaluateReports([a],[truth()]));
  assert.throws(()=>evaluateReports([report(H('a'),'selected','999')],[truth()]));
});
