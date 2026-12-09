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
function pixelContrast(rgba: Uint8ClampedArray, a: number, b: number) {
  return (Math.abs(rgba[a] - rgba[b]) + Math.abs(rgba[a + 1] - rgba[b + 1]) + Math.abs(rgba[a + 2] - rgba[b + 2])) / 3;
}
function horizontalEdge(rgba: Uint8ClampedArray, y: number, x: number) {
  const a = (y * W + x) * 4;
  return pixelContrast(rgba, a, a + 4);
}

function cellRegions(screen: Screen, card: Rect): Record<string, Rect> {
  const {x, y, w, h} = card;
  if (screen === 'items') {
    return {
      icon: box(x + 7, y + 7, 106, 106),
      name: box(x + 126, y + 5, 285, 37),
      count: box(x + 130, y + 48, 281, 65),
      countDigits: box(x + 139, y + 78, w - 191, 30),
    };
  }
  const base = CONFIG[screen];
  const scaled = (left: number, top: number, width: number, height: number) =>
    box(x + Math.round(left * w / base.w), y + Math.round(top * h / base.h),
      Math.round(width * w / base.w), Math.round(height * h / base.h));
  const regions = {
    portrait: scaled(7, 21, base.w - 14, screen === 'normal' ? 87 : 92),
    classIcon: scaled(1, 1, 36, 34),
    topText: scaled(36, 3, base.w - 40, 23),
    status: scaled(12, 48, base.w - 24, 29),
    skills: screen === 'normal' ? scaled(29, 76, base.w - 34, 24)
      : scaled(14, 78, base.w - 19, screen === 'append' ? 21 : 24),
  };
  return screen === 'append' ? {...regions, coinCandidate: box(x + 6, y + 99, w - 12, 22)} : regions;
}

function hasHorizontalBorder(rgba: Uint8ClampedArray, card: Rect, borderY: number, coverage = .65) {
  const sampleWidth = card.w - 32;
  for (let y = Math.max(0, borderY - 8); y <= Math.min(H - 2, borderY + 8); y++) {
    let strong = 0;
    for (let x = card.x + 16; x < card.x + card.w - 16; x++) {
      const index = (y * W + x) * 4;
      if (pixelContrast(rgba, index, index + W * 4) > 22) strong++;
    }
    if (strong / sampleWidth >= coverage) return true;
  }
  return false;
}

function sparseNormalTail(rgba: Uint8ClampedArray, columns: number[], scores: number[][][],
  config: {w: number; h: number; pitch: number}, rows: Layout['rows']): Cell[] {
  const previous = rows.at(-1);
  if (!previous?.complete || previous.detectedColumns < Math.ceil(columns.length / 2)) return [];
  const y = Math.round(previous.start + config.pitch);
  const bottom = y + config.h;
  if (bottom > H) return [];

  // The last row packs cards from the left, even if only one card remains.
  const found: Cell[] = [];
  for (const [column, x] of columns.entries()) {
    const card = box(x, y, config.w, config.h);
    const sides = scores[column].slice(y + 12, bottom - 12);
    const support = sides.filter(([left, right]) => left > 18 && right > 18).length / sides.length;
    if (support < .68 || !hasHorizontalBorder(rgba, card, y) || !hasHorizontalBorder(rgba, card, bottom)) break;
    found.push({row: rows.length, column, complete: true, card, regions: cellRegions('normal', card)});
  }
  return found;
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
      const card=box(x,top,c.w,bottom-top);
      cells.push({row:rowIndex,column,complete:actualComplete,card,regions:actualComplete?cellRegions(screen,card):{}});
    }
    if(detectedColumns)rows.push({start:top,end:bottom,complete:actualComplete,detectedColumns});
  }
  if (screen === 'normal') {
    const tail = sparseNormalTail(rgba, xs, columnScores, c, rows);
    if (tail.length) {
      const {y, h} = tail[0].card;
      rows.push({start: y, end: y + h, complete: true, detectedColumns: tail.length});
      cells.push(...tail);
    }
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

function chooseLayout(rgba: Uint8ClampedArray, layouts: Layout[]): Layout | undefined {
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

export function detectScreenLayout(rgba: Uint8ClampedArray, requested?: Screen): Layout | undefined {
  const normal = [detectLayout(rgba, 'normal'), detectLayout(rgba, 'normal', true)]
    .sort((a, b) => layoutScore(b) - layoutScore(a))[0];
  const append = detectLayout(rgba, 'append');
  const items = detectLayout(rgba, 'items');
  const layouts = [normal, append, items];
  if (requested === 'exchange') return {...append, screen: requested};
  if (requested) return layouts.find(layout => layout.screen === requested);

  const detected = chooseLayout(rgba, layouts);
  if (detected?.screen !== 'items') return detected;
  // A servant row can line up with the sides of the material grid, but a material card
  // also has wide top and bottom edges across the gaps between the servant cards.
  const hasWideCard = items.cells.some(({complete, card}) => complete &&
    hasHorizontalBorder(rgba, card, card.y, .9) && hasHorizontalBorder(rgba, card, card.y + card.h, .9));
  return hasWideCard ? items : chooseLayout(rgba, [normal, append]);
}

export function scaleRect(r:Rect,width:number,height:number):Rect{
  const x=Math.round(r.x*width/W),y=Math.round(r.y*height/H),right=Math.round((r.x+r.w)*width/W),bottom=Math.round((r.y+r.h)*height/H);
  return box(x,y,right-x,bottom-y);
}
export function supportedAspect(width:number,height:number){return Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&Math.abs(width/height/(W/H)-1)<=.01;}
