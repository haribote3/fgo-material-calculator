import test from 'node:test';
import assert from 'node:assert/strict';
import {W,H,CONFIG,detectLayout,detectScreenLayout,scaleRect,supportedAspect} from '../dist/layout-core.js';
function artificial(screen,ys,missing=[]){
  const data=new Uint8ClampedArray(W*H*4),c=CONFIG[screen];
  for(let i=0;i<data.length;i+=4){data[i]=20;data[i+1]=55;data[i+2]=130;data[i+3]=255;}
  for(const [row,y] of ys.entries())for(let col=0;col<c.cols;col++){
    if(missing.some(([r,j])=>r===row&&j===col))continue;
    const x=Math.floor(c.x+col*c.dx);
    for(let yy=Math.max(c.top,y);yy<Math.min(H,y+c.h);yy++)for(let xx=x;xx<x+c.w;xx++){
      const i=(yy*W+xx)*4;data[i]=220;data[i+1]=205;data[i+2]=160;
    }
  }
  return data;
}
test('normal skill layout handles seven columns and lower clipped row',()=>{
  const r=detectLayout(artificial('normal',[185,324,463,602]),'normal');
  assert.equal(r.cells.filter(x=>x.complete).length,21);assert.equal(r.cells.filter(x=>!x.complete).length,7);
  assert.ok(r.cells[0].regions.skills);assert.ok(!r.cells[0].regions.coinCandidate);
  assert.ok(r.cells.filter(x=>!x.complete).every(x=>Object.keys(x.regions).length===0));
});
test('wide material cards require more than vertical edges, even when they outscore the skill grid', () => {
  const starts = [185, 324, 463];
  const data = artificial('normal', starts.slice(0, 2));
  const {x, dx, w} = CONFIG.items;
  for (const top of starts) {
    for (const edge of [x, x + w, x + dx, x + dx + w]) {
      for (let y = top; y < top + CONFIG.normal.h; y++) {
        for (let px = edge; px < edge + 2; px++) {
          const offset = (y * W + px) * 4;
          for (let channel = 0; channel < 3; channel++) data[offset + channel] -= 25;
        }
      }
    }
  }
  assert.equal(detectLayout(data, 'items').cells.filter(cell => cell.complete).length, 6);
  const detected = detectScreenLayout(data);
  assert.equal(detected?.screen, 'normal');
  assert.equal(detected.cells.filter(cell => cell.complete).length, 14);
  assert.equal(detectScreenLayout(data, 'items')?.screen, 'items');
});
test('append and exchange eight columns, variable scroll offset',()=>{
  for(const screen of ['append','exchange']){
    const r=detectLayout(artificial(screen,[177,323,469,615]),screen);
    assert.equal(r.cells.filter(x=>x.complete).length,24);assert.equal(r.cells.filter(x=>!x.complete).length,8);
    assert.equal(Object.hasOwn(r.cells[0].regions,'coinCandidate'),screen==='append');
  }
});
test('items: two columns, clipped top and bottom, separate name and count',()=>{
  const r=detectScreenLayout(artificial('items',[-17,124,265,406,547,688]));
  assert.equal(r?.screen,'items');
  assert.equal(r.cells.filter(x=>x.complete).length,8);assert.equal(r.cells.filter(x=>!x.complete).length,4);
  assert.ok(r.cells.filter(x=>x.complete).every(x=>x.regions.icon&&x.regions.name&&x.regions.count));
  assert.equal(r.rows[0].start,96);
});
test('missing column does not invent a card if row has majority evidence',()=>{
  const r=detectLayout(artificial('normal',[185],[[0,3]]),'normal');
  assert.equal(r.cells.length,6);assert.ok(r.cells.every(x=>x.column!==3));
});
test('normal layout recovers a fully visible last row containing one card', () => {
  const missing = Array.from({length: 6}, (_, col) => [2, col + 1]);
  const data = artificial('normal', [270, 409, 548], missing);
  const layout = detectScreenLayout(data);
  assert.equal(layout?.screen, 'normal');
  assert.deepEqual(layout.rows.map(row => row.detectedColumns), [7, 7, 1]);
  assert.equal(layout.cells.length, 15);
  const tail = layout.cells.at(-1);
  assert.deepEqual([tail.row, tail.column, tail.complete], [2, 0, true]);
  assert.ok(tail.regions.portrait && tail.regions.skills);
});
test('normal layout leaves a sparse row out when the card does not fit at the bottom', () => {
  const missing = Array.from({length: 6}, (_, col) => [2, col + 1]);
  const data = artificial('normal', [309, 448, 587], missing);
  const layout = detectLayout(data, 'normal');
  assert.equal(layout.cells.filter(cell => cell.complete).length, 14);
});
test('blank image, wrong dimensions, scaling and aspect gate',()=>{
  assert.equal(detectLayout(artificial('normal',[]),'normal').cells.length,0);
  assert.throws(()=>detectLayout(new Uint8ClampedArray(1),'normal'));
  assert.equal(supportedAspect(1536,707),true);assert.equal(supportedAspect(3072,1414),true);assert.equal(supportedAspect(1920,1080),false);
  assert.deepEqual(scaleRect({x:211,y:185,w:116,h:128},3072,1414),{x:422,y:370,w:232,h:256});
});

test('normal upper clipped row may start below the scanning boundary',()=>{
  const a=artificial('normal',[104,243,382,521,660]);
  // Simulate viewport masking the first ten scan lines, as in a scrolled list.
  for(let y=160;y<170;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;a[i]=20;a[i+1]=55;a[i+2]=130;
  }
  const r=detectLayout(a,'normal');
  assert.equal(r.cells.filter(c=>c.complete).length,21);
  assert.equal(r.cells.filter(c=>!c.complete).length,14);
  assert.ok(r.rows[0].start>=160&&r.rows[0].start<=172);
});
