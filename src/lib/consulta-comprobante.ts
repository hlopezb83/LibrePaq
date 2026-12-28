import { z } from 'zod';
import { apiClient } from './api-client';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';

// Un UUID exacto puede pertenecer a otro ejercicio, o a un REP cuyo mes de pago
// no es el del timbre. Evitar cambiar el periodo activo o recorrer páginas.
export async function buscarComprobante(company: string, uuid: string, signal: AbortSignal) {
  if (!company || !z.guid().safeParse(uuid).success) return null;
  const key = uuid.toUpperCase();
  const exact = (id: string, value: string) => id === company && value.toUpperCase() === key;
  if (!isCloudBackendActive() || isGuestDemoMode()) {
    const docs = (await apiClient.getCfdis(company)).filter(d => exact(d.companyId, d.uuid));
    signal.throwIfAborted();
    return docs.length === 1 ? docs[0] : null;
  }
  const { data, error } = await getRequiredSupabase().from('cfdi_documents')
    .select('id,company_id,uuid').eq('company_id', company).ilike('uuid', key).limit(2).abortSignal(signal);
  signal.throwIfAborted();
  const row = data?.[0];
  if (error || !row?.id || data?.length !== 1 || !exact(row.company_id, row.uuid)) return null;
  const docs = await apiClient.getVaultRows(company, [row.id], true);
  signal.throwIfAborted();
  const doc = docs[0];
  return docs.length === 1 && doc?.id === row.id && exact(doc.companyId, doc.uuid) ? doc : null;
}

// Solo adjuntar una fecha cuando corresponda al UUID y al estado que ve el usuario.
const relationship = z.object({
  originalUuid: z.guid(), originalFolio: z.string(), replacementUuid: z.guid(), replacementFolio: z.string(),
  relation: z.literal('04'), source: z.literal('vault_xml'), cancellationReceipt: z.literal('unknown'),
  cancellationStatus: z.string().nullable(), originalSatStatus: z.string().nullable(),
});

const check = z.object({
  uuid: z.guid(), satStatus: z.string().nullable(), satSource: z.enum(['manual', 'metadata', 'uuid', 'vault']),
  satCheckedAt: z.iso.datetime({ offset: true }).nullable(), substitutions: z.array(relationship).default([]),
});

export async function consultarVigenciaLocal(company: string, id: string, uuid: string, status: string, signal: AbortSignal) {
  if (!company || !id || !isCloudBackendActive() || isGuestDemoMode()) return null;
  const { data, error } = await getRequiredSupabase().rpc('erp_cfdi_checks', {
    p_company: company, p_ids: [id],
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error || !data || typeof data !== 'object' || !Object.hasOwn(data, id)) return null;
  const row = check.safeParse(Reflect.get(data, id));
  const key = uuid.toUpperCase();
  if (!row.success || row.data.uuid.toUpperCase() !== key || row.data.satStatus !== status) return null;
  return { ...row.data, substitutions: row.data.substitutions.filter(pair =>
    pair.originalUuid.toUpperCase() === key || pair.replacementUuid.toUpperCase() === key) };
}
