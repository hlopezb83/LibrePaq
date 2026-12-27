import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { isReadOnlyWriteBlocked } from './support-impersonation';

export type RatificationInput = { revision: string; reason: string; evidence: string; confirmed: boolean };
export type RatificationScope = { company: string; journal: string; actor: string };
const ratification = z.object({
  id:z.string(), company:z.string(), number:z.number(), kind:z.string(), concept:z.string(), uuid:z.string().nullable(),
  date:z.string(), period:z.number(), year:z.number(), revision:z.string().length(64), issue:z.string().nullable(),
  bankCount:z.number(), lines:z.array(z.object({
    name:z.string(), code:z.string(), debit:z.number(), credit:z.number()
  })),
  proof:z.object({ actor:z.string(), name:z.string(), at:z.string().datetime({offset:true}),
    reason:z.string(), evidence:z.string() }).nullable(),
});
export type AddRatification = z.infer<typeof ratification>;

const messages: Record<string,string> = {
  RATIFY_ACCESS:'Solo Contabilidad puede revisar la constancia en la empresa activa.',
  RATIFY_SCOPE:'La póliza ya no admite ratificación. Actualiza la lista y revisa su estado.',
  RATIFY_STALE:'La póliza cambió. Vuelve a consultar sus partidas antes de firmar.',
  RATIFY_LINES:'Revisa el saldo y termina de clasificar las partidas antes de ratificar.',
  RATIFY_LOCKED:'El periodo de la póliza está cerrado. Solo puedes consultar la constancia.',
  RATIFY_CFDI:'Revisa el CFDI vinculado y su vigencia en la Bóveda antes de ratificar.',
  RATIFY_ALREADY:'Ya existe una ratificación. Vuelve a consultar la constancia.',
  RATIFY_INPUT:'Verifica el motivo, la referencia y la confirmación de la revisión.',
};
export const ratificationMessage = (code: string) => messages[code] ||
  'No se pudo comprobar la ratificación. Consulta la constancia antes de volver a intentarlo.';

export function canConsultRatification() {
  return isCloudBackendActive() && !isGuestDemoMode() && !isReadOnlyWriteBlocked();
}

export async function requestRatification({company,journal,actor}: RatificationScope, input?: RatificationInput) {
  if (!canConsultRatification()) throw Error('RATIFY_ACCESS');
  const {data,error}=await getRequiredSupabase().rpc('erp_add_ratification',{
    p_company:company, p_journal:journal, p_actor:actor, p_confirm:input ?? null,
  });
  if (error) throw Error(error.message);
  const result=ratification.parse(data);
  if (result.company!==company || result.id!==journal || (input &&
    (result.revision!==input.revision || result.proof?.actor!==actor))) throw Error('RATIFY_SCOPE');
  return result;
}
