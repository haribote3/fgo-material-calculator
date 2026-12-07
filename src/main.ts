import {patchBackup} from './core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const text=(id:string,s:string)=>{el(id).textContent=s;};
const readJson=async(file:File)=>JSON.parse(await file.text());
let lastHash:{a:string,b:string,distance:number}|null=null;
let lastOutput:unknown=null;
let patchGeneration=0;
function clearPatch(){patchGeneration++;lastOutput=null;el<HTMLButtonElement>('download').disabled=true;text('patchresult','');}
function file(id:string){const f=el<HTMLInputElement>(id).files?.[0];if(!f)throw new Error('ファイルを選択してください');return f;}
async function pixels(f:Blob){
  const bmp=await createImageBitmap(f);try{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Canvas unavailable');
    ctx.fillStyle='white';ctx.fillRect(0,0,32,32);ctx.drawImage(bmp,0,0,32,32);
    const d=ctx.getImageData(0,0,32,32).data;return Float64Array.from({length:1024},(_,i)=>0.299*d[i*4]+0.587*d[i*4+1]+0.114*d[i*4+2]);
  }finally{bmp.close();}
}
async function compare(){
  const button=el<HTMLButtonElement>('compare');button.disabled=true;el<HTMLInputElement>('imageA').disabled=true;el<HTMLInputElement>('imageB').disabled=true;lastHash=null;el<HTMLButtonElement>('cache').disabled=true;
  text('hashresult','処理中…');let worker:Worker|undefined;
  try{
    const a=await pixels(file('imageA')),b=await pixels(file('imageB'));
    worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
    const result=await new Promise<{a:string,b:string,distance:number}>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Worker timeout')),15000);
      worker!.onmessage=e=>{clearTimeout(timeout);e.data.error?reject(new Error(e.data.error)):resolve(e.data);};
      worker!.onerror=e=>{clearTimeout(timeout);reject(new Error(e.message));};worker!.postMessage({a,b},[a.buffer,b.buffer]);
    });
    lastHash=result;text('hashresult',`pHash距離: ${result.distance} / 63（小さいほど類似）\nA: ${result.a}\nB: ${result.b}\n識別の確定・信頼度判定は行いません。`);
    el<HTMLButtonElement>('cache').disabled=false;
  }catch(e){text('hashresult',String(e));}finally{worker?.terminate();button.disabled=false;el<HTMLInputElement>('imageA').disabled=false;el<HTMLInputElement>('imageB').disabled=false;}
}
function db():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const r=indexedDB.open('fgo-poc01',1);r.onupgradeneeded=()=>r.result.createObjectStore('features');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function cache(mode:'save'|'read'|'clear'){
  let d:IDBDatabase|undefined;try{d=await db();const tx=d.transaction('features',mode==='read'?'readonly':'readwrite'),s=tx.objectStore('features');
    let result:unknown;const done=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});
    if(mode==='save'){if(!lastHash)throw new Error('比較結果なし');s.put(lastHash,'last');}else if(mode==='clear')s.clear();else{const r=s.get('last');r.onsuccess=()=>{result=r.result;};}
    await done;text('cacheresult',mode==='read'?(result?JSON.stringify(result,null,2):'保存なし'):mode==='save'?'特徴量のみ保存しました。':'キャッシュを消去しました。');
  }catch(e){text('cacheresult',String(e));}finally{d?.close();}
}
async function preview(){clearPatch();const generation=patchGeneration;try{const patch=JSON.parse(el<HTMLTextAreaElement>('patch').value),original=await readJson(file('backup'));if(generation!==patchGeneration)return;const r=patchBackup(original,patch);text('patchresult',JSON.stringify({changes:r.changes,warnings:r.warnings},null,2));if(r.warnings.length){text('patchresult',el('patchresult').textContent+'\n警告があるため出力を停止しました。');return;}if(!r.changes.length)return;lastOutput=r.output;el<HTMLButtonElement>('download').disabled=false;}catch(e){if(generation===patchGeneration)text('patchresult',String(e));}}
function download(){if(!lastOutput)return;const url=URL.createObjectURL(new Blob([JSON.stringify(lastOutput,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='chaldea-userdata-poc-updated.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function probe(){
  text('proberesult','確認中…');const button=el<HTMLButtonElement>('probe');button.disabled=true;
  try{const url=new URL(el<HTMLInputElement>('probeurl').value);if(url.protocol!=='https:'||!['api.atlasacademy.io','static.atlasacademy.io','assets.atlasacademy.io'].includes(url.hostname)||url.username||url.password||url.search||url.hash||url.port)throw new Error('Atlas AcademyのHTTPS URL（クエリなし）のみ許可');
    if(!el<HTMLInputElement>('permission').checked)throw new Error('取得条件を確認してチェックしてください');
    const response=await fetch(url,{mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(20000)});if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const type=response.headers.get('content-type')??'';if(type.startsWith('image/')){await pixels(await response.blob());text('proberesult','CORS取得・Canvasピクセル読み取り成功');}else{const data=await response.json();text('proberesult',`CORS取得・JSON解析成功（${Array.isArray(data)?'配列':'オブジェクト'}）`);}
  }catch(e){text('proberesult',`取得失敗: ${String(e)}\nCORS・接続・URL・応答形式等を個別に確認してください。`);}finally{button.disabled=false;}
}
el('compare').addEventListener('click',compare);el('cache').addEventListener('click',()=>cache('save'));el('readcache').addEventListener('click',()=>cache('read'));el('clearcache').addEventListener('click',()=>cache('clear'));el('preview').addEventListener('click',preview);el('download').addEventListener('click',download);el('backup').addEventListener('change',clearPatch);el('patch').addEventListener('input',clearPatch);el('probe').addEventListener('click',probe);

for(const key of ['imageA','imageB'])el(key).addEventListener('change',()=>{lastHash=null;el<HTMLButtonElement>('cache').disabled=true;text('hashresult','');});
