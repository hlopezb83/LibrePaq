// SQLSTATE 40001 también se usa al descartar un paquete de otra revisión.
// El mensaje es local. Nunca presentamos el contenido del error de transporte.
export class ChangedDiary extends Error {
  constructor(){
    super('Cambió la revisión del diario o la evidencia bancaria. Actualiza el diario y revisa los movimientos y el último acuse antes de continuar.');
  }
}
export function checkDiaryRevision(error:{code?:string}|null){
  if(error?.code==='40001') throw new ChangedDiary();
}

// Una aprobación puede coincidir con la escritura de otra empresa. Solo
// reintentar una vez si PostgreSQL confirmó que no obtuvo el bloqueo. Un
// fallo de transporte o de permisos nunca autoriza un segundo intento.
export async function withApprovalLock<T extends {error:{code:string}|null}>(
  action:string,send:()=>PromiseLike<T>
):Promise<T>{
  const first=await send();
  if(action!=='approve' || first.error?.code!=='55P03')return first;
  await new Promise<void>(resolve=>setTimeout(resolve,250));
  return await send();
}
