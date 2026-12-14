import {expect,spyOn} from 'bun:test';

interface RequestSnapshot{
  path:string;
  method:string;
  body:unknown;
  headers:Headers;
  query:URLSearchParams;
}

/** Intercepta el transporte HTTP local y permite devolver respuestas parciales y fallos por operación. */
export async function localHttp(
  run:(log:RequestSnapshot[])=>Promise<void>,
  respond:(request:RequestSnapshot,index:number)=>Response=()=>Response.json({ok:true})
){
  const log:RequestSnapshot[]=[];
  const intercept=async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(input),'http://127.0.0.1:9');
    const row={path:url.pathname,method:init?.method??'GET',query:url.searchParams,
      headers:new Headers(init?.headers),body:typeof init?.body==='string'?JSON.parse(init.body):undefined};
    log.push(row);
    if(url.origin!=='http://127.0.0.1:9'||!row.path.startsWith('/api/'))throw Error('Destino fuera del simulador');
    return respond(row,log.length-1);
  };
  const http=spyOn(globalThis,'fetch').mockImplementation(Object.assign(intercept,{preconnect:()=>{}}));
  try{
    await run(log);
    for(const req of log){
      expect(req.path.startsWith('/api/')).toBe(true);
      if(req.body!==undefined)expect(req.headers.get('content-type')).toBe('application/json');
    }
  }finally{http.mockRestore();}
}
