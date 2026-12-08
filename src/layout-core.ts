import type {Rect} from './recognition-core.js';
export const W=1536,H=707;
export type Screen='normal'|'append'|'exchange'|'items';
export const CONFIG={
  normal:{x:211,dx:130.8,cols:7,w:116,h:128,pitch:139.2,top:160},
  append:{x:232,dx:137.2,cols:8,w:122,h:134,pitch:146.3,top:160},
  exchange:{x:232,dx:137.2,cols:8,w:122,h:134,pitch:146.3,top:160},
  items:{x:319,dx:436,cols:2,w:420,h:126,pitch:141.1,top:96}
} as const;
const NORMAL_LARGE = { x: 212, dx: 152.4, cols: 6, w: 136, h: 148, pitch: 163.7, top: 160 };
export type Cell={row:number;column:number;complete:boolean;card:Rect;regions:Record<string,Rect>};
export type Layout={screen:Screen;rows:{start:number;end:number;complete:boolean;detectedColumns:number}[];cells:Cell[];warnings:string[]};
const median=(a:number[])=>{a.sort((x,y)=>x-y);const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;};
const box=(x:number,y:number,w:number,h:number):Rect=>({x,y,w,h});
function horizontalEdge(rgba: Uint8ClampedArray, y: number, x: number) {
  const a = (y * W + x) * 4, b = a + 4;
  return (Math.abs(rgba[a] - rgba[b]) + Math.abs(rgba[a + 1] - rgba[b + 1]) + Math.abs(rgba[a + 2] - rgba[b + 2])) / 3;
}
export function detectLayout(rgba:Uint8ClampedArray,screen:Screen,large=false):Layout{
  if(rgba.length!==W*H*4||!Object.hasOwn(CONFIG,screen))throw new Error('Unsupported screen or normalized image');
  const base=CONFIG[screen],c=large && screen==='normal'?NORMAL_LARGE:base;
  const xs=Array.from({length:c.cols},(_,i)=>Math.floor(c.x+i*c.dx));
  const maxEdge=(y:number,start:number)=>{let v=0;for(let x=start;x<start+7;x++)v=Math.max(v,horizontalEdge(rgba,y,x));return v;};
  const columnScores=xs.map(x=>Array.from({length:H},(_,y)=>[maxEdge(y,x-3),maxEdge(y,x+c.w-4)]));
  const profile=Array.from({length:H},(_,y)=>median(columnScores.flatMap(v=>v[y])));
  const smooth=profile.map((_,y)=>{let s=0;for(let d=-2;d<=2;d++)s+=profile[y+d]??0;return s/5;});
  const runs:{start:number;end:number}[]=[];
  for(let y=c.top;y<H;){
    if(smooth[y]<=12){y++;continue;}const start=y;while(y<H&&smooth[y]>12)y++;
    if(y-start>=8)runs.push({start,end:y});
  }
  const rows:Layout['rows']=[],cells:Cell[]=[],warnings:string[]=[];
  for(const r of runs){
    const length=r.end-r.start;
    const nearTop=r.start<=c.top+20,nearBottom=r.end>=H-3;
    const complete=length>=c.h-15&&length<=c.h+5;
    if(!complete&&!nearTop&&!nearBottom){warnings.push('Interior irregular edge run; excluded: '+r.start);continue;}
    const y=complete||!nearTop?r.start-5:r.end+1-c.h;
    const top=Math.max(c.top,y,nearTop&&!complete?r.start-2:y),bottom=Math.min(H,y+c.h);
    if(bottom<=top)continue;
    const rowIndex=rows.length;
    const actualComplete=complete&&y>=c.top&&y+c.h<=H;
    let detectedColumns=0;
    for(const [column,x] of xs.entries()){
      // Check column independently; avoid inventing cells in a visibly empty column.
      let support=0;for(let yy=r.start;yy<r.end;yy++){const scores=columnScores[column][yy];if((scores[0]+scores[1])/2>12)support++;}
      if(support/length<.55){warnings.push(`Weak column evidence: row ${rowIndex+1}, column ${column+1}`);continue;}
      detectedColumns++;
      const regions:Record<string,Rect>={};
      if(actualComplete){
        const scaled=(left:number,top:number,width:number,height:number)=>
          box(x+Math.round(left*c.w/base.w),y+Math.round(top*c.h/base.h),
            Math.round(width*c.w/base.w),Math.round(height*c.h/base.h));
        if(screen==='items'){
          regions.icon=box(x+7,y+7,106,106);
          regions.name=box(x+126,y+5,285,37);
          regions.count=box(x+130,y+48,281,65);
          regions.countDigits=box(x+139,y+78,c.w-191,30); // number only; exclude name, label and 個 suffix
        }else{
          regions.portrait=scaled(7,21,base.w-14,screen==='normal'?87:92);
          regions.classIcon=scaled(1,1,36,34);
          regions.topText=scaled(36,3,base.w-40,23);
          regions.status=scaled(12,48,base.w-24,29);
          regions.skills=screen==='normal'?scaled(29,76,base.w-34,24):scaled(14,78,base.w-19,screen==='append'?21:24);
          // Coin text exists in some append-strengthen displays only. This is a candidate ROI, not a count.
          if(screen==='append')regions.coinCandidate=box(x+6,y+99,c.w-12,22);
        }
      }
      cells.push({row:rowIndex,column,complete:actualComplete,card:box(x,top,c.w,bottom-top),regions});
    }
    if(detectedColumns)rows.push({start:top,end:bottom,complete:actualComplete,detectedColumns});
  }
  if(!rows.length)warnings.push('No supported rows detected; verify the selected screen and image layout.');
  if(rows.length>1)for(let i=1;i<rows.length;i++)if(rows[i].complete&&rows[i-1].complete&&Math.abs(rows[i].start-rows[i-1].start-c.pitch)>8)warnings.push('Unexpected row spacing; review all proposed regions.');
  warnings.push('Prototype: manual screen selection, fixed horizontal grid, no automatic identity/number confirmation. Sparse last rows may be missed.');
  return {screen,rows,cells,warnings};
}

function layoutScore(layout: Layout) {
  const complete = layout.cells.filter(cell => cell.complete).length;
  if (!complete) return 0;
  const rows = layout.rows.filter(row => row.complete).length;
  const irregularSpacing = layout.warnings.filter(warning => warning.startsWith('Unexpected')).length;
  return 2 * rows + 2 * complete / CONFIG[layout.screen].cols - irregularSpacing;
}

function borderStrength(rgba: Uint8ClampedArray, layout: Layout) {
  const cards = layout.cells.filter(cell => cell.complete);
  let strength = 0;
  for (const {card} of cards) {
    for (const edge of [card.x, card.x + card.w - 1]) {
      let best = 0;
      for (let x = edge - 3; x <= edge + 3; x++) {
        let contrast = 0, samples = 0;
        for (let y = card.y + 14; y < card.y + card.h - 14; y += 2) {
          contrast += Math.max(horizontalEdge(rgba, y, x - 1), horizontalEdge(rgba, y, x), horizontalEdge(rgba, y, x + 1));
          samples++;
        }
        best = Math.max(best, contrast / samples);
      }
      strength += best;
    }
  }
  return strength / (2 * cards.length);
}

export function detectScreenLayout(rgba: Uint8ClampedArray, requested?: Screen): Layout | undefined {
  const normal = [detectLayout(rgba, 'normal'), detectLayout(rgba, 'normal', true)]
    .sort((a, b) => layoutScore(b) - layoutScore(a))[0];
  const layouts = [normal, detectLayout(rgba, 'append'), detectLayout(rgba, 'items')];
  if (requested === 'exchange') return {...layouts[1], screen: requested};
  if (requested) return layouts.find(layout => layout.screen === requested);

  const ranked = layouts.map(layout => ({layout, score: layoutScore(layout)})).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (best.score <= 0) return;
  const close = ranked.filter(({score}) => score > 0 && best.score - score < .9);
  if (close.length === 1) return best.layout;
  // A grid can leave enough edges to resemble another layout. True cards have stronger continuous side borders.
  const [first, second] = close.map(({layout}) => ({layout, strength: borderStrength(rgba, layout)}))
    .sort((a, b) => b.strength - a.strength);
  if (first.strength >= 32 && first.strength - second.strength >= 12) return first.layout;
}

export function scaleRect(r:Rect,width:number,height:number):Rect{
  const x=Math.round(r.x*width/W),y=Math.round(r.y*height/H),right=Math.round((r.x+r.w)*width/W),bottom=Math.round((r.y+r.h)*height/H);
  return box(x,y,right-x,bottom-y);
}
export function supportedAspect(width:number,height:number){return Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&Math.abs(width/height/(W/H)-1)<=.01;}
