import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeAtlasCatalog,calculate} from '../dist/material-core.js';
const url='https://api.atlasacademy.io/nice/JP/servant/268';
async function get(url){
  const res=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(45000)});
  assert.equal(res.status,200);
  const raw=await res.text();return {data:JSON.parse(raw),sha:createHash('sha256').update(raw).digest('hex')};
}
const info1=await get('https://api.atlasacademy.io/info');
const payload=await get(url);
const info2=await get('https://api.atlasacademy.io/info');
const version=info1.data.JP.hash;assert.equal(typeof version,'string');assert.equal(version,info2.data.JP.hash);
assert.equal(payload.data.collectionNo,268);
const c=normalizeAtlasCatalog(payload.data,[268],version,payload.sha);
assert.equal(c.unavailable.length,0,JSON.stringify(c.unavailable));
const s=c.servants[0];assert.equal(Object.keys(s.normal).length,9);assert.equal(Object.keys(s.append).length,9);assert.equal(Object.keys(s.appendUnlock).length,5);
assert.ok(s.coinId);
const p={schemaVersion:1,individuals:[{individualId:'test-a',collectionNo:'268',normal:[9,10,10],append:[0,0,0,0,0],normalTargets:[10,null,null],appendTargets:[1,null,null,null,null]},{individualId:'test-b',collectionNo:'268',normal:[10,10,10],append:[0,0,0,0,0],normalTargets:[null,null,null],appendTargets:[null,null,null,null,10]}],stock:{[s.coinId]:100,'6999':0},qp:10000000};
const r=calculate(c,p);assert.equal(r.completeForRequestedSlots,true,JSON.stringify(r.issues));
assert.equal(r.qp.required,74400000);assert.equal(r.qp.shortage,64400000);
assert.equal(r.resources.find(x=>x.id==='6999').required,2);
assert.equal(r.resources.find(x=>x.id===s.coinId).required,240);
assert.equal(r.resources.find(x=>x.id===s.coinId).shortage,140);
console.log(JSON.stringify({source:'Atlas Academy',region:'JP',publicCollectionNo:268,version,sourceSha256:payload.sha,normalTransitions:Object.keys(s.normal),appendTransitions:Object.keys(s.append),appendSlots:Object.keys(s.appendUnlock),qp:r.qp.required,requiredLore:r.resources.find(x=>x.id==='6999').required,requiredCoins:r.resources.find(x=>x.id===s.coinId).required,complete:r.completeForRequestedSlots},null,2));
console.log('PASS live released servant material data; no image requests or user data');
