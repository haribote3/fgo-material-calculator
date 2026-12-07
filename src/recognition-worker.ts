import {feature32,rankBatch} from './recognition-core.js';
const scope=globalThis as unknown as {onmessage:((e:MessageEvent)=>void)|null;postMessage:(v:unknown)=>void};
scope.onmessage=e=>{try{
  if(e.data.kind==='feature')scope.postMessage({ok:true,value:feature32(e.data.rgba)});
  else if(e.data.kind==='rank')scope.postMessage({ok:true,value:rankBatch(e.data.queries,e.data.references)});
  else throw new Error('Unknown worker task');
}catch(err){scope.postMessage({ok:false,error:String(err)});}};
