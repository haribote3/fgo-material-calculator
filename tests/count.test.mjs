import test from 'node:test';
import assert from 'node:assert/strict';
import {DIGIT_W,DIGIT_H,parseCount,extractCountGlyphs,trainCount,mergeTemplates,emptyTemplates,validateTemplates,templateCoverage,recognizeCount,validateStockPatch} from '../dist/count-core.js';
import {emptyLearning,learnRow,suggestReading} from '../dist/workflow-images.js';
const patterns={
  0:['01110','11011','10001','10001','10001','11011','01110'],
  1:['010','110','010','010','010','010','111'],
  2:['01110','10001','00001','00010','00100','01000','11111'],
  3:['11110','00001','00001','01110','00001','00001','11110'],
  4:['00010','00110','01010','10010','11111','00010','00010'],
  5:['11111','10000','10000','11110','00001','10001','01110'],
  6:['01110','10000','10000','11110','10001','10001','01110'],
  7:['11111','00001','00010','00100','01000','01000','01000'],
  8:['01110','10001','10001','01110','10001','10001','01110'],
  9:['01110','10001','10001','01111','00001','00001','01110'],
  ',':['11','11','01','10']
};
function synthetic(s,offset=0){
  const a=new Uint8ClampedArray(DIGIT_W*DIGIT_H*4);
  for(let i=0;i<a.length;i+=4){a[i]=40;a[i+1]=75;a[i+2]=145;a[i+3]=255;}
  let x=15+offset;
  for(const ch of s){const p=patterns[ch],sx=2,sy=ch===','?2:3,y=ch===','?20:3;
    for(let j=0;j<p.length;j++)for(let k=0;k<p[j].length;k++)if(p[j][k]==='1')for(let dy=0;dy<sy;dy++)for(let dx=0;dx<sx;dx++){
      const i=((y+j*sy+dy)*DIGIT_W+x+k*sx+dx)*4;a[i]=a[i+1]=a[i+2]=240;
    }x+=p[0].length*sx+3;
  }return a;
}
const hash='a'.repeat(64);
const pack=()=>mergeTemplates(emptyTemplates(),trainCount(extractCountGlyphs(synthetic('1,234,567,890')),'1,234,567,890',hash));
test('count parsing preserves zero and rejects malformed thousands grouping',()=>{
  assert.equal(parseCount('0'),0);assert.equal(parseCount('12,345'),12345);
  for(const s of ['','00','1000','1,00','1,234,','-1','１','1.5','9,999,999,999,999,999'])assert.throws(()=>parseCount(s));
});
test('synthetic glyphs train all eleven labels and classify another count',()=>{
  const p=pack();assert.deepEqual(templateCoverage(p),[]);
  const r=recognizeCount(extractCountGlyphs(synthetic('90,172',8)),p);
  assert.equal(r.candidate,90172);assert.equal(r.display,'90,172');assert.equal(r.confirmed,false);assert.equal(r.matches.length,6);assert.deepEqual(r.warnings,[]);
});
test('reject empty crops, missing templates, incompatible labels and invalid pack',()=>{
  assert.throws(()=>extractCountGlyphs(new Uint8ClampedArray(DIGIT_W*DIGIT_H*4)));
  assert.throws(()=>extractCountGlyphs(new Uint8ClampedArray(4)));
  const g=extractCountGlyphs(synthetic('1,234'));
  assert.throws(()=>trainCount(g,'123',hash));
  assert.throws(()=>recognizeCount(g,emptyTemplates()));
  const p=pack();assert.throws(()=>validateTemplates({...p,algorithm:'other'}));assert.throws(()=>validateTemplates({...p,templates:[{...p.templates[0],pixels:[2]}]}));
});
test('a verified stock count learns from a crop with the correct digits and comma',()=>{
  const learning=emptyLearning();
  const preferred=extractCountGlyphs(synthetic('234'));
  const alternative=extractCountGlyphs(synthetic('1,234'));
  learnRow({screen:'items',sha:hash,count:1234,glyphs:preferred,numberOptions:[preferred,alternative]},learning);
  assert.equal(learning.counts.templates.map(t=>t.char).join(''),'1,234');
});
test('background reading keeps a recovered count provisional',()=>{
  const learning=emptyLearning();
  learning.counts=pack();
  const glyphs=extractCountGlyphs(synthetic('90,172'));
  const row={screen:'items',code:'1',icon:{},count:null,countCandidate:90172,
    recoveredCount:true,numberOptions:[glyphs,glyphs]};
  suggestReading(row,learning);
  assert.equal(row.count,null);
  assert.equal(row.countCandidate,90172);
  const unrestricted={...row,recoveredCount:false};
  suggestReading(unrestricted,learning);
  assert.equal(unrestricted.count,90172);
});
test('same templates merge without duplication and never retain arbitrary metadata',()=>{
  const p=pack(),q=mergeTemplates(p,p.templates);assert.equal(p.templates.length,q.templates.length);
  const r=validateTemplates({...p,private:'discard',templates:p.templates.map(x=>({...x,private:'discard'}))});
  assert.equal(r.private,undefined);assert.equal(r.templates[0].private,undefined);
});
test('verified stock patches reject duplicate IDs, positions and unsafe quantities',()=>{
  const p={schemaVersion:1,kind:'verified-item-stock',sourceSha256:hash,entries:[{id:'10',count:0,row:0,column:1},{id:'11',count:123,row:1,column:0}]};
  assert.deepEqual(validateStockPatch(p),p);
  for(const entries of [[p.entries[0],{...p.entries[1],id:'10'}],[p.entries[0],{...p.entries[1],row:0,column:1}],[{...p.entries[0],id:'__proto__'}],[{...p.entries[0],count:-1}],[{...p.entries[0],count:1.2}],[]])assert.throws(()=>validateStockPatch({...p,entries}));
});
