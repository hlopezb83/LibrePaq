import {expect} from 'bun:test';
import {strFromU8,unzipSync} from 'fflate';

export function replace(target:object,key:string,value:unknown){
  const original=Object.getOwnPropertyDescriptor(target,key);
  Object.defineProperty(target,key,{configurable:true,writable:true,value});
  return ()=>{
    if(original)Object.defineProperty(target,key,original);
    else Reflect.deleteProperty(target,key);
  };
}

export function cellVal(c: unknown): string {
  const value = typeof c === 'object' && c !== null && 'value' in c ? c.value : c;
  return String(value ?? '');
}

// La biblioteca XLSX retira el enlace asíncronamente. Se restaura el DOM tras esa operación.
export async function download(run:()=>unknown,waitForCleanup=false){
  const blobs:Blob[]=[];
  const removed=Promise.withResolvers<void>();
  const names:string[]=[];
  const restoreDoc=replace(globalThis,'document',{
    createElement:()=>({style:{},download:'',click(){names.push(this.download);}}),
    body:{appendChild:()=>{},removeChild:()=>removed.resolve()},
    getElementById:()=>null
  });
  const restoreUrl=replace(URL,'createObjectURL',(blob:Blob)=>{
    blobs.push(blob);
    return 'blob:prueba';
  });
  try{
    const result=await run();
    expect(blobs).toHaveLength(1);
    if(waitForCleanup)await removed.promise;
    expect(names).toHaveLength(1);
    return {name:names[0],blob:blobs[0]!,result};
  }finally{restoreUrl();restoreDoc();}
}

export async function workbook(run:()=>Promise<unknown>){
  const {name,blob,result}=await download(run,true);
  const zip=unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const xml=(file:string)=>strFromU8(zip['xl/'+file+'.xml']??new Uint8Array());
  const strings=Array.from(xml('sharedStrings').matchAll(/<si>(.*?)<\/si>/gs),m=>m[1]!);
  const rawSheet=(index=1)=>xml('worksheets/sheet'+index);
  const sheet=(index=1)=>rawSheet(index)
    .replace(/(<c [^>]*t="s"[^>]*><v>)(\d+)<\/v>/g,(_,prefix,id)=>prefix+strings[Number(id)]+'</v>');
  return {name,meta:xml('workbook'),text:xml('sharedStrings'),result,sheet,rawSheet};
}
