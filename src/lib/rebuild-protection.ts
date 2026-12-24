import { getRequiredSupabase } from './supabase';
import { canReadExerciseReports } from './rebuild-year';

export async function assertDocumentIntake(company:string,year:number) {
  if(!canReadExerciseReports()) return;
  const {data,error}=await getRequiredSupabase().rpc('exercise_document_open',{p_company:company,p_year:year});
  if(error || data!==true) throw Error('Verifica el ejercicio abierto y tus permisos antes de incorporar comprobantes.');
}

// La RPC impide que el cliente use el diario anterior para salidas oficiales.
// Los triggers vuelven a comprobar las escrituras en la misma transacción.
export async function assertOperationalExercise(company:string,year:number) {
  if(!canReadExerciseReports()) return;
  const {data,error}=await getRequiredSupabase().rpc('exercise_protected',{p_company:company,p_year:year});
  if(error || typeof data!=='boolean') throw Error('No fue posible verificar el libro vigente. Actualiza el ejercicio.');
  if(data) throw Error('Ejercicio de laboratorio. Consulta el diario reconstruido en el expediente. El cierre y el XML oficiales están bloqueados.');
}
