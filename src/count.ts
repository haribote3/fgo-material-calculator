import {addLocalReference,candidateIds,imageDigest,loadImageReferences,localImageFeature} from './local-references.js';
import type {Feature,Reference} from './recognition-core.js';
import {mergeStockPatches} from './stock-import.js';
import {W,H,detectLayout,supportedAspect,type Cell} from './layout-core.js';
import {extractCountGlyphs,emptyTemplates,validateTemplates,templateCoverage,trainCount,mergeTemplates,recognizeCount,parseCount,validateStockPatch,type Glyph,type TemplatePack} from './count-core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const say=(id:string,s:string)=>{el(id).textContent=s;};
let pack:TemplatePack=emptyTemplates(),sourceSha256='',rows:{cell:Cell;glyphs:Glyph[]|null;error:string;canvas:HTMLCanvasElement;label:string;itemId:string;confirmed:boolean;prediction:ReturnType<typeof recognizeCount>|null;feature:Feature;candidates:string[]}[]=[],busy=false;
let captures: { name: string; sha: string; rows: typeof rows; partial: number }[] = [];
let refs: Reference[] = [];
function save(data:unknown,name:string){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function templateStatus(){const missing=templateCoverage(pack);say('templateStatus',`${pack.templates.length}テンプレート / ${missing.length?'不足文字: '+missing.join(' '):'全11文字あり'}`);}
function reset(){rows=[];sourceSha256='';captures=[];const select=el<HTMLSelectElement>('countCapture');select.replaceChildren();select.disabled=true;el<HTMLButtonElement>('exportStockBatch').disabled=true;el('countRows').replaceChildren();for(const id of ['trainCounts','recognizeCounts','exportStock'])el<HTMLButtonElement>(id).disabled=true;say('countStatus','');say('stockStatus','');}
function render(){
  const root=el('countRows');root.replaceChildren();
  for(const [i,row] of rows.entries()){
    const block=document.createElement('article');block.className='match-row';block.dataset.row=String(i);
    const h=document.createElement('h3');h.textContent=`行${row.cell.row+1}・列${row.cell.column+1}`;block.append(h,row.canvas);
    const info=document.createElement('p');info.textContent=row.error||`${row.glyphs?.length??0}文字を切り出し`;block.append(info);
    if(row.prediction){const p=document.createElement('p');p.textContent=`認識候補: ${row.prediction.display}（未確定） ${row.prediction.warnings.join(' / ')}`;block.append(p);}
    const fields=document.createElement('div');fields.className='columns';
    const l=document.createElement('label');l.textContent='表示上の正しい個数（例 1,234）';const value=document.createElement('input');value.type='text';value.className='count-label';value.value=row.label;l.append(value);
    const idl=document.createElement('label');idl.textContent='素材ID（任意、確認済みのID）';const id=document.createElement('input');id.type='text';id.inputMode='numeric';id.className='count-item';id.value=row.itemId;idl.append(id);fields.append(l,idl);block.append(fields);
    if(row.prediction?.candidate!==null&&row.prediction?.candidate!==undefined){const b=document.createElement('button');b.textContent='候補を個数欄に転記';b.addEventListener('click',()=>{row.label=row.prediction!.display;value.value=row.label;row.confirmed=false;check.checked=false;addRef.disabled=true;});block.append(b);}
    const cl=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.className='count-confirm';check.checked=row.confirmed;cl.append(check,document.createTextNode(' 画像と照合し、素材IDと個数を確認した'));
    value.addEventListener('input',()=>{row.label=value.value;row.confirmed=false;check.checked=false;});id.addEventListener('input',()=>{row.itemId=id.value;row.confirmed=false;check.checked=false;});check.addEventListener('change',()=>{row.confirmed=check.checked;});block.append(cl);
    const addRef = document.createElement('button');
    addRef.textContent = '確認した素材IDでアイコン参照を登録';
    addRef.disabled = !row.confirmed;
    const unconfirm = () => { row.confirmed = check.checked = false; addRef.disabled = true; };
    check.addEventListener('change', () => { addRef.disabled = !check.checked; });
    addRef.addEventListener('click', () => guarded('itemRefStatus', async () => {
      refs = addLocalReference(refs, row.itemId.trim(), row.feature, sourceSha256, row.cell.row, row.cell.column);
      say('itemRefStatus', `${refs.length}件の参照を読み込み中`);
      render();
    }));
    if (row.candidates.length) {
      const choices = document.createElement('select');
      choices.className = 'item-candidates';
      choices.append(new Option('素材IDの候補（未確認）', ''), ...row.candidates.map((v) => new Option(v, v)));
      choices.addEventListener('change', () => {
        if (!choices.value) return;
        row.itemId = id.value = choices.value;
        unconfirm();
      });
      block.append(choices);
    }
    value.addEventListener('input', unconfirm);
    id.addEventListener('input', unconfirm);
    block.append(addRef);
    root.append(block);
  }
  for(const id of ['trainCounts','recognizeCounts','exportStock'])el<HTMLButtonElement>(id).disabled=!rows.length;
  el<HTMLButtonElement>('exportStockBatch').disabled=!captures.length;
  el<HTMLButtonElement>('saveItemRefs').disabled=!refs.length;
  el<HTMLButtonElement>('suggestItems').disabled=!refs.length||!rows.length;
}
async function guarded(status:string,fn:()=>Promise<void>){if(busy)return;busy=true;const main=document.querySelector('main')!;main.inert=true;try{await fn();}catch(e){say(status,String(e));}finally{main.inert=false;busy=false;}}
async function readCountImage(f: File, sha: string){
  const bmp=await createImageBitmap(f),canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const ctx=canvas.getContext('2d',{willReadFrequently:true});try{if(!ctx||!supportedAspect(bmp.width,bmp.height)||bmp.width*bmp.height>32_000_000)throw new Error('未対応の画面比率・画像サイズ');ctx.drawImage(bmp,0,0,W,H);}finally{bmp.close();}
  const layout=detectLayout(ctx.getImageData(0,0,W,H).data,'items');
  const next:typeof rows=[];
  for(const cell of layout.cells.filter(c=>c.complete)){
    const crop=cell.regions.countDigits,card=cell.card,preview=document.createElement('canvas');preview.width=card.w;preview.height=card.h;preview.getContext('2d')!.drawImage(canvas,card.x,card.y,card.w,card.h,0,0,card.w,card.h);
    const iconRect = cell.regions.icon, icon = document.createElement('canvas');
    icon.width = icon.height = 32;
    icon.getContext('2d')!.drawImage(canvas, iconRect.x, iconRect.y, iconRect.w, iconRect.h, 0, 0, 32, 32);
    let glyphs:Glyph[]|null=null,error='';try{glyphs=extractCountGlyphs(ctx.getImageData(crop.x,crop.y,crop.w,crop.h).data);}catch(e){error=String(e);}
    next.push({cell,glyphs,error,canvas:preview,label:'',itemId:'',confirmed:false,prediction:null,feature:localImageFeature(icon),candidates:[]});
  }
  if (!next.length) throw new Error('完全なカードが見つかりません');
  return { name: f.name, sha, rows: next, partial: layout.cells.filter(c => !c.complete).length };
}
function selectCapture(index: number) {
  sourceSha256 = captures[index]?.sha ?? '';
  rows = captures[index]?.rows ?? [];
  render();
}
async function extract(){
  reset();
  const files = [...(el<HTMLInputElement>('countImage').files ?? [])];
  if (!files.length || files.length > 12) throw new Error('画像を1～12枚選択してください');
  const seen = new Set<string>(), failures: string[] = [];
  let duplicates = 0;
  for (const file of files) {
    try {
      if (file.size > 40 * 1024 * 1024) throw new Error('画像は40 MiB以内');
      const sha = await imageDigest(file);
      if (seen.has(sha)) { duplicates++; continue; }
      captures.push(await readCountImage(file, sha));
      seen.add(sha);
    } catch (error) {
      failures.push(`${file.name}: ${String(error)}`);
    }
  }
  const select = el<HTMLSelectElement>('countCapture');
  select.replaceChildren(...captures.map((capture, index) => new Option(capture.name, String(index))));
  select.disabled = captures.length < 2;
  selectCapture(0);
  const complete = captures.reduce((sum, capture) => sum + capture.rows.length, 0);
  const partial = captures.reduce((sum, capture) => sum + capture.partial, 0);
  say('countStatus', `画像 ${captures.length}枚 ／ 完全カード ${complete}件 ／ 見切れ ${partial}件 ／ 同一ファイルの除外 ${duplicates}件。${failures.join(' ／ ')}`);
}
function train(){try{
  const selected=rows.filter(r=>r.label.trim()!=='');if(!selected.length)throw new Error('正解個数を入力してください');
  const additions=selected.flatMap(r=>{if(!r.glyphs)throw new Error('切り出しに失敗した行は学習できません');return trainCount(r.glyphs,r.label.trim(),sourceSha256);});
  pack=mergeTemplates(pack,additions);for(const row of rows)row.prediction=null;templateStatus();render();say('countStatus','テンプレートを追加しました。元画像は保存していません。');
}catch(e){say('countStatus',String(e));}}
function recognize(){try{
  if(templateCoverage(pack).length)throw new Error('全11文字のテンプレートが必要です');
  for(const row of rows)row.prediction=row.glyphs?recognizeCount(row.glyphs,pack):null;
  render();say('countStatus','認識候補を計算しました。確定は行っていません。');
}catch(e){say('countStatus',String(e));}}
function exportStock(){try{
  const entries=rows.filter(r=>r.confirmed).map(r=>({id:r.itemId.trim(),count:parseCount(r.label.trim()),row:r.cell.row,column:r.cell.column}));
  const result=validateStockPatch({schemaVersion:1,kind:'verified-item-stock',sourceSha256,entries});
  save(result,'fgo-verified-item-stock.json');say('stockStatus',`${entries.length}件の確認済み所持数を出力しました。`);
}catch(e){say('stockStatus',String(e));}}
el('templateFile').addEventListener('change',()=>guarded('templateStatus',async()=>{const f=el<HTMLInputElement>('templateFile').files?.[0];if(!f||f.size>8*1024*1024)throw new Error('テンプレートJSON未選択・容量超過');const next=validateTemplates(JSON.parse(await f.text()));if(pack.templates.length&&!confirm('テンプレートを置き換えますか？'))return;pack=next;for(const row of rows)row.prediction=null;templateStatus();render();}));
el('exportTemplates').addEventListener('click',()=>save(pack,'fgo-count-templates.json'));
el('clearTemplates').addEventListener('click',()=>{if(!confirm('テンプレートを消去しますか？'))return;pack=emptyTemplates();for(const row of rows)row.prediction=null;templateStatus();render();});
el('countImage').addEventListener('change',reset);el('extractCounts').addEventListener('click',()=>guarded('countStatus',extract));el('trainCounts').addEventListener('click',train);el('recognizeCounts').addEventListener('click',recognize);el('exportStock').addEventListener('click',exportStock);templateStatus();
el('countCapture').addEventListener('change', () => selectCapture(Number(el<HTMLSelectElement>('countCapture').value)));
el('itemRefsFile').addEventListener('change', () => guarded('itemRefStatus', async () => {
  const next = await loadImageReferences(el<HTMLInputElement>('itemRefsFile'), 'item');
  if (refs.length && !confirm('現在の素材アイコン参照を置き換えますか？')) return;
  refs = next;
  for (const capture of captures) for (const row of capture.rows) row.candidates = [];
  say('itemRefStatus', `${refs.length}件の参照を読み込み中`);
  render();
}));
el('saveItemRefs').addEventListener('click', () => save({schemaVersion: 1, kind: 'item', references: refs}, 'fgo-item-refs.json'));
el('suggestItems').addEventListener('click', () => guarded('itemRefStatus', async () => {
  for (const capture of captures) for (const row of capture.rows) row.candidates = candidateIds(row.feature, refs);
  render();
}));
el('exportStockBatch').addEventListener('click', () => guarded('stockStatus', async () => {
  const reviewed = captures.filter((capture) => capture.rows.some((row) => row.confirmed)).map(({ rows, sha }) =>
    validateStockPatch({
      schemaVersion: 1, kind: 'verified-item-stock', sourceSha256: sha,
      entries: rows.filter((row) => row.confirmed).map((row) => ({
        id: row.itemId.trim(), count: parseCount(row.label.trim()), row: row.cell.row, column: row.cell.column,
      })),
    }));
  const merged = mergeStockPatches(reviewed);
  save({ schemaVersion: 1, kind: 'verified-item-stock-batch', captures: reviewed }, 'fgo-verified-stock-batch.json');
  say('stockStatus', `${reviewed.length}枚・素材 ${merged.length}種類の確認済み所持数を出力しました。`);
}));

el<HTMLButtonElement>('extractCounts').disabled = false;
