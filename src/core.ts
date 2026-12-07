// Pure functions. All matching scores are uncalibrated, not probabilities.
export function hash32(gray: ArrayLike<number>): string {
  if (gray.length !== 1024) throw new Error('32x32 grayscale image required');
  const cos = Array.from({length: 8}, (_, k) => Array.from({length:32}, (_, x) => Math.cos((2*x+1)*k*Math.PI/64)));
  const coeff: number[] = [];
  for(let v=0;v<8;v++) for(let u=0;u<8;u++) {
    let sum=0;
    for(let y=0;y<32;y++) for(let x=0;x<32;x++) sum+=gray[y*32+x]*cos[u][x]*cos[v][y];
    coeff.push(sum * (u===0?Math.SQRT1_2:1)*(v===0?Math.SQRT1_2:1));
  }
  const sorted=coeff.slice(1).sort((a,b)=>a-b), median=sorted[31];
  return coeff.map((v,i)=>i===0?'0':v>median?'1':'0').join('');
}
export function distance(a:string,b:string):number {
  if(!/^[01]{64}$/.test(a)||!/^[01]{64}$/.test(b)) throw new Error('Invalid hash');
  return [...a].reduce((n,v,i)=>n+Number(v!==b[i]),0);
}

type Obj=Record<string,unknown>;
function obj(v:unknown,where:string):Obj {
  if(v===null||typeof v!=='object'||Array.isArray(v)) throw new Error(`${where}: object required`);
  return v as Obj;
}
function only(o:Obj,keys:string[],where:string){for(const k of Object.keys(o))if(!keys.includes(k))throw new Error(`${where}: unsupported field ${k}`);}
function id(k:string){if(!/^[1-9][0-9]*$/.test(k)||!Number.isSafeInteger(Number(k)))throw new Error('Invalid ID: '+k);}
function levels(v:unknown,len:number,min:number,nullable:boolean): (number|null)[] {
  if(!Array.isArray(v)||v.length!==len||v.some(x=>!(nullable&&x===null)&&(!Number.isInteger(x)||x<min||x>10)))throw new Error(`Expected ${len} levels (${min}-10${nullable?' or null':''})`);
  return v;
}
export type Change={path:string,before:unknown,after:unknown};
export function patchBackup(source:unknown, rawPatch:unknown):{output:Obj,changes:Change[],warnings:string[]} {
  const backup=obj(source,'backup'), patch=obj(rawPatch,'patch');
  if(backup.version!==4)throw new Error('Only Chaldea model version 4 is supported in this PoC');
  only(patch,['userIndex','servants','items'],'patch');
  if(!Array.isArray(backup.users)||typeof patch.userIndex!=='number'||!Number.isInteger(patch.userIndex)||patch.userIndex<0||patch.userIndex>=backup.users.length)throw new Error('Select a valid userIndex');
  const index=patch.userIndex, output=structuredClone(backup), users=output.users as unknown[], user=obj(users[index],'user');
  const servants=obj(user.servants,'servants'),items=obj(user.items,'items');
  if(!Array.isArray(user.plans))throw new Error('plans array required');
  const changes:Change[]=[],warnings:string[]=[];
  for(const [key,value] of Object.entries(obj(patch.servants??{},'patch.servants'))){
    id(key);if(!Object.hasOwn(servants,key))throw new Error(`Unknown individual ID ${key}; create/resolve in Chaldea first`);
    const p=obj(value,key),status=obj(servants[key],key),cur=obj(status.cur,key+'.cur');
    only(p,['skills','appendSkills'],key);
    for(const [field,len,min] of [['skills',3,1],['appendSkills',5,0]] as const){
      if(!Object.hasOwn(p,field))continue;
      const old=levels(cur[field],len,min,false),incoming=levels(p[field],len,min,true),next=[...old];
      for(let i=0;i<len;i++){
        const value=incoming[i];if(value===null||value===old[i])continue;
        if(value<(old[i] as number))throw new Error(`${key}.${field}[${i}]: level decrease blocked`);
        next[i]=value;changes.push({path:`users/${index}/servants/${key}/cur/${field}/${i}`,before:old[i],after:value});
        for(const [pi,plan] of (user.plans as unknown[]).entries()){
          const planned=obj(obj(plan,'plan').servants??{},'plan.servants')[key];
          if(planned===undefined)continue;
          const targets=levels(obj(planned,'target')[field],len,min,false);
          if(value<(targets[i] as number)||value===targets[i])continue;
          warnings.push(`${key}.${field}[${i}]: plan ${pi} target ${targets[i]} < current ${value}; Chaldea may adjust on import`);
        }
      }
      cur[field]=next;
    }
  }
  for(const [key,value] of Object.entries(obj(patch.items??{},'patch.items'))){
    id(key);if(value===null)continue;
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error('Invalid item count: '+key);
    if(!Object.hasOwn(items,key))warnings.push(`Item ${key}: new ID; verify against reference data`);
    if(items[key]===value)continue;
    changes.push({path:`users/${index}/items/${key}`,before:items[key]??null,after:value});items[key]=value;
  }
  return {output,changes,warnings};
}
