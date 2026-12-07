import {W,H,detectLayout,scaleRect,supportedAspect,type Screen,type Layout} from './layout-core.js';
import type {Rect} from './recognition-core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
let result:(Omit<Layout,'cells'>&{cells:Layout['cells'];schemaVersion:number;sourceSha256:string;imageWidth:number;imageHeight:number;coordinateSystem:string})|null=null,busy=false;
function invalidate(){result=null;el<HTMLButtonElement>('layoutExport').disabled=true;el<HTMLCanvasElement>('layoutCanvas').hidden=true;el<HTMLTextAreaElement>('layoutCoords').value='';el('layoutWarnings').textContent='';el('layoutStatus').textContent='';}
function outline(ctx:CanvasRenderingContext2D,r:Rect,color:string,width:number){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.strokeRect(r.x,r.y,r.w,r.h);}
async function run(){
  if(busy)return;invalidate();busy=true;
  const button=el<HTMLButtonElement>('detect'),fileInput=el<HTMLInputElement>('layoutFile'),select=el<HTMLSelectElement>('screen');
  button.disabled=fileInput.disabled=select.disabled=true;
  try{
    const file=fileInput.files?.[0];if(!file||file.size>40*1024*1024)throw new Error('40 MiB以下の画像を選んでください');
    const screen=select.value as Screen,b=await createImageBitmap(file);
    const width=b.width,height=b.height;const canvas=el<HTMLCanvasElement>('layoutCanvas');canvas.width=W;canvas.height=H;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx){b.close();throw new Error('Canvas unavailable');}
    try{if(!supportedAspect(width,height)||width*height>32_000_000)throw new Error('未対応の画面比率または画像サイズです');ctx.drawImage(b,0,0,W,H);}finally{b.close();}
    const layout=detectLayout(ctx.getImageData(0,0,W,H).data,screen);
    for(const cell of layout.cells){outline(ctx,cell.card,cell.complete?'#00aaff':'#ff3355',3);for(const [name,rect] of Object.entries(cell.regions)){if(['portrait','icon','skills','name','count'].includes(name))outline(ctx,rect,['portrait','icon'].includes(name)?'#32ff68':'#ffdf00',2);}}
    canvas.hidden=false;
    const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
    const cells=layout.cells.map(cell=>({...cell,card:scaleRect(cell.card,width,height),regions:Object.fromEntries(Object.entries(cell.regions).map(([key,r])=>[key,scaleRect(r,width,height)]))}));
    result={...layout,rows:layout.rows.map(r=>({...r,start:Math.round(r.start*height/H),end:Math.round(r.end*height/H)})),cells,schemaVersion:1,sourceSha256:sha,imageWidth:width,imageHeight:height,coordinateSystem:'original-image-pixels'};
    el<HTMLTextAreaElement>('layoutCoords').value=cells.filter(c=>c.complete).map(c=>c.regions.portrait??c.regions.icon).map(r=>[r.x,r.y,r.w,r.h].join(',')).join('\n');
    el('layoutStatus').textContent=`完全カード: ${cells.filter(c=>c.complete).length} / 不完全カード: ${cells.filter(c=>!c.complete).length}（推定）`;
    el('layoutWarnings').textContent=layout.warnings.join('\n');el<HTMLButtonElement>('layoutExport').disabled=false;
  }catch(e){invalidate();el('layoutStatus').textContent=String(e);}finally{busy=false;button.disabled=fileInput.disabled=select.disabled=false;}
}
function save(){if(!result||busy)return;const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fgo-layout.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
el('screen').addEventListener('change',invalidate);el('layoutFile').addEventListener('change',invalidate);el('detect').addEventListener('click',run);el('layoutExport').addEventListener('click',save);
