import type { PolizaType } from '../../shared/types';
import { getRequiredSupabase } from '../supabase';

export function isDuplicateFolioError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === '23505' ||
    /duplicate key|unique constraint|polizas.*folio/i.test(err.message || '')
  );
}

export async function insertPolizaHeaderWithFolioRetry(params: {
  polizaId: string;
  companyId: string;
  tipo: PolizaType;
  initialFolio: number;
  fecha: string;
  year: number;
  period: number;
  concepto: string;
  primaryUuid: string | null;
  origin: string;
  createdAt: string;
  resolveNextFolio: () => Promise<number>;
}): Promise<number> {
  const client = getRequiredSupabase();
  let nextFolio = params.initialFolio;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { error } = await client.from('polizas').insert({
      id: params.polizaId,
      company_id: params.companyId,
      tipo: params.tipo,
      folio: nextFolio,
      fecha: params.fecha,
      ejercicio: params.year,
      periodo: params.period,
      concepto: params.concepto,
      cfdi_uuid: params.primaryUuid,
      origin: params.origin,
      created_at: params.createdAt
    });
    if (!error) return nextFolio;
    if (attempt < 4 && isDuplicateFolioError(error)) {
      nextFolio = Math.max(nextFolio + 1, await params.resolveNextFolio());
      continue;
    }
    throw new Error(error.message);
  }
  return nextFolio;
}

export async function updatePolizaHeaderWithFolioRetry(params: {
  polizaId: string;
  tipo: PolizaType;
  initialFolio: number;
  concepto: string;
  fecha: string;
  year: number;
  period: number;
  primaryUuid: string | null;
  allowFolioRetry: boolean;
  resolveNextFolio: () => Promise<number>;
}): Promise<number> {
  const client = getRequiredSupabase();
  let nextFolio = params.initialFolio;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { error } = await client
      .from('polizas')
      .update({
        tipo: params.tipo,
        folio: nextFolio,
        concepto: params.concepto,
        fecha: params.fecha,
        ejercicio: params.year,
        periodo: params.period,
        cfdi_uuid: params.primaryUuid
      })
      .eq('id', params.polizaId);
    if (!error) return nextFolio;
    if (params.allowFolioRetry && attempt < 4 && isDuplicateFolioError(error)) {
      nextFolio = Math.max(nextFolio + 1, await params.resolveNextFolio());
      continue;
    }
    throw new Error(error.message);
  }
  return nextFolio;
}
