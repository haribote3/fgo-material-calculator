import {FEATURE_VERSION,RANKING_VERSION,MAX_REFS,isId,parseCrops,validateLibrary,type Rect,type Reference,type Feature,type Match} from './recognition-core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const setText=(id:string,value:string)=>{el(id).textContent=value;};
const MAX_FILE=40*1024*1024,MAX_PIXELS=32_000_000;
let refs:Reference[]=[];
type Result={rect:Rect;match:Match;review:'unreviewed'|'unknown'|'selected'|'manual';selectedId:string|null};
let session:{sourceSha256:string;imageWidth:number;imageHeight:number;referenceFingerprint:string;referenceManifest:{id:string;variant:string;sourceSha256:string}[];rows:Result[]}|null=null;
let busy=false,previewGeneration=0;
function selected(id:string){const f=el<HTMLInputElement>(id).files?.[0];if(!f)throw new Error('画像を選択してください');if(f.size>MAX_FILE)throw new Error('画像は40 MiB以下にしてください');return f;}
async function bitmap(f:File){const b=await createImageBitmap(f);if(b.width*b.height>MAX_PIXELS){b.close();throw new Error('画像は3200万画素以下にしてください');}return b;}
async function sha256(f:Blob){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function rgba(b:ImageBitmap,r:Rect){const c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Canvas unavailable');ctx.fillStyle='white';ctx.fillRect(0,0,32,32);ctx.drawImage(b,r.x,r.y,r.w,r.h,0,0,32,32);return ctx.getImageData(0,0,32,32).data;}
function workerTask<T>(payload:unknown,transfer:Transferable[]):Promise<T>{
  return new Promise((resolve,reject)=>{
    const w=new Worker(new URL('./recognition-worker.js',import.meta.url),{type:'module'});
    const timeout=setTimeout(()=>{w.terminate();reject(new Error('Worker timeout'));},60000);
    const finish=()=>{clearTimeout(timeout);w.terminate();};
    w.onmessage=e=>{finish();e.data.ok?resolve(e.data.value):reject(new Error(e.data.error));};
    w.onerror=e=>{finish();reject(new Error(e.message));};
    try{w.postMessage(payload,transfer);}catch(e){finish();reject(e);}
  });
}
async function task(status:string,fn:()=>Promise<void>){
  if(busy)return;busy=true;el<HTMLFieldSetElement>('referenceControls').disabled=true;el<HTMLFieldSetElement>('queryControls').disabled=true;
  el<HTMLButtonElement>('exportReview').disabled=true;
  try{await fn();}catch(e){setText(status,String(e));}finally{busy=false;el<HTMLFieldSetElement>('referenceControls').disabled=false;el<HTMLFieldSetElement>('queryControls').disabled=false;el<HTMLButtonElement>('exportReview').disabled=!session;}
}
function invalidate(){session=null;el('recognitionresult').replaceChildren();el<HTMLButtonElement>('exportReview').disabled=true;setText('exportStatus','');}
function renderRefs(){
  const root=el('referenceList');root.replaceChildren();
  const ids=new Set(refs.map(r=>r.id));const summary=document.createElement('p');summary.textContent=`${refs.length}画像 / ${ids.size}種類`;root.append(summary);
  const list=document.createElement('ul');
  for(const r of refs.slice(0,200)){const li=document.createElement('li');li.textContent=`${r.id} / ${r.variant} / ${r.label}`;list.append(li);}
  if(refs.length>200){const li=document.createElement('li');li.textContent=`ほか ${refs.length-200}画像（一覧表示のみ省略）`;list.append(li);}root.append(list);
}
function db():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const r=indexedDB.open('fgo-recognition-lab',1);r.onupgradeneeded=()=>r.result.createObjectStore('library');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function store(mode:'save'|'load'|'clear'){
  const d=await db();try{
    const t=d.transaction('library',mode==='load'?'readonly':'readwrite'),s=t.objectStore('library');
    let stored:unknown;const done=new Promise<void>((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=()=>reject(t.error);t.onerror=()=>reject(t.error);});
    if(mode==='save')s.put({version:FEATURE_VERSION,refs},'current');
    else if(mode==='clear')s.delete('current');
    else{const r=s.get('current');r.onsuccess=()=>{stored=r.result;};}
    await done;
    if(mode==='load'){
      if(!stored){setText('referenceStatus','保存済みの参照データがありません。');return;}
      const data=stored as {version:unknown;refs:unknown};if(data.version!==FEATURE_VERSION)throw new Error('Feature version mismatch');
      refs=validateLibrary(data.refs);invalidate();renderRefs();setText('referenceStatus','保存済み特徴量を読み込みました。');
    }else if(mode==='clear'){refs=[];invalidate();renderRefs();setText('referenceStatus','参照・保存データを消去しました。');}
    else setText('referenceStatus','特徴量をPCに保存しました。');
  }finally{d.close();}
}
async function add(){
  setText('referenceStatus','登録処理中…');
  const id=el<HTMLInputElement>('refId').value.trim(),variant=el<HTMLInputElement>('refVariant').value.trim(),label=el<HTMLInputElement>('refLabel').value.trim();
  if(!isId(id)||!variant||variant.length>80||label.length>120)throw new Error('種類ID・画像差分名を確認してください');
  if(refs.some(r=>r.id===id&&r.variant===variant))throw new Error('同一種類ID・画像差分名は登録済みです');
  if(refs.length>=MAX_REFS)throw new Error('参照数の上限です');
  const f=selected('refFile'),b=await bitmap(f);let pixels:Uint8ClampedArray;
  try{pixels=rgba(b,{x:0,y:0,w:b.width,h:b.height});}finally{b.close();}
  const sourceSha256=await sha256(f),feature=await workerTask<Feature>({kind:'feature',rgba:pixels},[pixels.buffer as ArrayBuffer]);
  refs=validateLibrary([...refs,{id,variant,label,sourceSha256,feature}]);invalidate();renderRefs();setText('referenceStatus','参照画像を登録しました（未保存）。');
}
async function previewImage(){
  const generation=++previewGeneration;invalidate();const canvas=el<HTMLCanvasElement>('queryCanvas');canvas.hidden=true;canvas.width=canvas.height=1;setText('queryDimensions','');
  try{const b=await bitmap(selected('queryFile'));try{
    if(generation!==previewGeneration)return;
    const scale=Math.min(1,800/b.width,650/b.height);canvas.width=Math.max(1,Math.round(b.width*scale));canvas.height=Math.max(1,Math.round(b.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');ctx.drawImage(b,0,0,canvas.width,canvas.height);canvas.hidden=false;
    setText('queryDimensions',`原画像: ${b.width} × ${b.height} px（プレビューは縮小表示）`);setText('queryStatus','切り出し座標を指定するか、画像全体で検索してください。');
  }finally{b.close();}}catch(e){if(generation===previewGeneration)setText('queryStatus',String(e));}
}
function renderMatches(){
  const root=el('recognitionresult');root.replaceChildren();
  for(const [i,row] of (session?.rows??[]).entries()){
    const article=document.createElement('article');article.className='match-row';article.dataset.index=String(i);
    const title=document.createElement('h3');title.textContent=`領域 ${i+1}: ${row.rect.x},${row.rect.y},${row.rect.w},${row.rect.h}`;article.append(title);
    const all=new Map<string,string>();
    for(const ranking of [row.match.phash,row.match.combined]){
      const heading=document.createElement('p');heading.textContent=`${ranking.mode==='phash'?'pHash':'pHash＋色・位置'} / 1位と2位の差: ${ranking.gap===null?'比較不能':ranking.gap.toFixed(4)}`;article.append(heading);
      const table=document.createElement('table');table.className='candidate-table';const head=document.createElement('tr');for(const name of ['種類ID / 差分','距離（小さいほど類似）','pHash','色距離']){const th=document.createElement('th');th.textContent=name;head.append(th);}table.append(head);
      for(const c of ranking.candidates){
        all.set(c.id,c.label);const tr=document.createElement('tr');
        for(const v of [`${c.id} ${c.label} / ${c.variant}`,c.score.toFixed(4),String(c.hashDistance),c.colorDistance.toFixed(4)]){const td=document.createElement('td');td.textContent=v;tr.append(td);}table.append(tr);
      }article.append(table);
    }
    const label=document.createElement('label');label.textContent='手動確認';
    const select=document.createElement('select');select.className='review-select';select.setAttribute('aria-label',`領域 ${i+1} の確認`);
    for(const [value,name] of [['unreviewed','未確認'],['unknown','不明・候補なし'],...Array.from(all,([id,label])=>[id,`${id} ${label}`]),['manual','その他の種類IDを入力']]){
      const option=document.createElement('option');option.value=value;option.textContent=name;select.append(option);
    }
    const manual=document.createElement('input');manual.type='text';manual.inputMode='numeric';manual.placeholder='正しい種類ID';manual.hidden=true;manual.setAttribute('aria-label',`領域 ${i+1} の手入力ID`);
    select.addEventListener('change',()=>{manual.hidden=select.value!=='manual';row.selectedId=null;row.review='unreviewed';if(select.value==='unknown')row.review='unknown';else if(select.value==='manual'){row.review='manual';row.selectedId=isId(manual.value.trim())?manual.value.trim():null;}else if(isId(select.value)){row.review='selected';row.selectedId=select.value;}setText('exportStatus','');});
    manual.addEventListener('input',()=>{row.selectedId=isId(manual.value.trim())?manual.value.trim():null;setText('exportStatus','');});
    label.append(select,manual);article.append(label);root.append(article);
  }
}
async function match(){
  invalidate();setText('queryStatus','比較処理中…');
  if(!refs.length)throw new Error('参照画像を登録・読み込みしてください');
  const f=selected('queryFile'),b=await bitmap(f);let rects:Rect[],pixels:Uint8ClampedArray[],width=b.width,height=b.height;
  try{rects=parseCrops(el<HTMLTextAreaElement>('cropRects').value,width,height);pixels=rects.map(r=>rgba(b,r));}finally{b.close();}
  const sourceSha256=await sha256(f),matches=await workerTask<Match[]>({kind:'rank',queries:pixels,references:refs},pixels.map(x=>x.buffer as ArrayBuffer));
  const sorted=refs.slice().sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:a.variant<b.variant?-1:a.variant>b.variant?1:0);
  const referenceFingerprint=await sha256(new Blob([JSON.stringify({featureVersion:FEATURE_VERSION,refs:sorted})]));
  const referenceManifest=sorted.map(({id,variant,sourceSha256})=>({id,variant,sourceSha256}));
  session={sourceSha256,imageWidth:width,imageHeight:height,referenceFingerprint,referenceManifest,rows:rects.map((rect,i)=>({rect,match:matches[i],review:'unreviewed',selectedId:null}))};
  renderMatches();setText('queryStatus',`${rects.length}領域の候補を検索しました。自動確定はしていません。`);
}
async function truthTemplate(){
  const f=selected('queryFile'),b=await bitmap(f);let rects:Rect[];
  try{rects=parseCrops(el<HTMLTextAreaElement>('cropRects').value,b.width,b.height);}finally{b.close();}
  const sourceSha256=await sha256(f),split=el<HTMLSelectElement>('truthSplit').value;
  const data={schemaVersion:1,samples:rects.map(rect=>({sourceSha256,rect,split,expectedId:''}))};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='fgo-ground-truth-template.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setText('queryStatus','正解ラベル用の空欄テンプレートを出力しました。候補検索前に独立した正解を記入してください。');
}
function exportResult(){
  if(busy||!session)return;if(session.rows.some(r=>r.review==='manual'&&!r.selectedId)){setText('exportStatus','手入力の種類IDを確認してください。');return;}
  const data={schemaVersion:2,featureVersion:FEATURE_VERSION,rankingVersion:RANKING_VERSION,...session};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='fgo-recognition-review.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setText('exportStatus','確認結果のJSONを出力しました。未確認・不明はnullです。');
}
el('addRef').addEventListener('click',()=>task('referenceStatus',add));
el('saveLibrary').addEventListener('click',()=>task('referenceStatus',()=>store('save')));
el('loadLibrary').addEventListener('click',()=>task('referenceStatus',()=>store('load')));
el('clearLibrary').addEventListener('click',()=>task('referenceStatus',()=>store('clear')));
el('queryFile').addEventListener('change',previewImage);
el('cropRects').addEventListener('input',()=>{invalidate();setText('queryStatus','座標を変更しました。候補を再検索してください。');});
el('truthTemplate').addEventListener('click',()=>task('queryStatus',truthTemplate));
el('runMatch').addEventListener('click',()=>task('queryStatus',match));
el('exportReview').addEventListener('click',exportResult);
renderRefs();
