import {hash32,distance} from './core.js';
const scope = globalThis as unknown as {onmessage:((e:MessageEvent)=>void)|null;postMessage:(v:unknown)=>void};
scope.onmessage=e=>{try{const a=hash32(e.data.a),b=hash32(e.data.b);scope.postMessage({a,b,distance:distance(a,b)});}catch(err){scope.postMessage({error:String(err)});}};
