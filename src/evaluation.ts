import {evaluateReports} from './evaluation-core.js';
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
let result:ReturnType<typeof evaluateReports>|null=null, busy=false;
function invalidate(){result=null;el<HTMLButtonElement>('exportEval').disabled=true;el('evaluationStatus').textContent='';el('evaluationOutput').textContent='';}
async function load(id:string){const files=Array.from(el<HTMLInputElement>(id).files??[]);
  if(!files.length||files.length>500||files.some(f=>f.size>8*1024*1024)||files.reduce((n,f)=>n+f.size,0)>64*1024*1024)throw new Error('1ファイル8 MiB、最大500ファイル、合計64 MiB以内にしてください');
  const data:unknown[]=[];for(const file of files)data.push(JSON.parse(await file.text()));return data;
}
async function run(){if(busy)return;invalidate();busy=true;const button=el<HTMLButtonElement>('evaluate');button.disabled=true;el<HTMLInputElement>('reports').disabled=true;el<HTMLInputElement>('truths').disabled=true;
  try{const reports=await load('reports'),truth=await load('truths');result=evaluateReports(reports,truth);el('evaluationStatus').textContent='集計しました。未照合行・参照カバレッジ・調整用と最終評価用の区別を確認してください。';el('evaluationOutput').textContent=JSON.stringify(result,null,2);el<HTMLButtonElement>('exportEval').disabled=false;}
  catch(e){el('evaluationStatus').textContent=String(e);}finally{busy=false;button.disabled=false;el<HTMLInputElement>('reports').disabled=false;el<HTMLInputElement>('truths').disabled=false;}
}
function download(){if(!result||busy)return;const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fgo-evaluation.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
el('reports').addEventListener('change',invalidate);el('truths').addEventListener('change',invalidate);el('evaluate').addEventListener('click',run);el('exportEval').addEventListener('click',download);
