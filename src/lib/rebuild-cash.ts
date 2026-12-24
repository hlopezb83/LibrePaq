import type { TypedSupabaseClient } from './supabase';
import { readRebuildComparison, type RebuildComparison } from '../shared/rebuild-comparison';

export type CashAction = 'opening' | 'record' | 'allocate' | 'clearTransit' |
  'reviewOpening' | 'reviewGroup' | 'reviewTransit';
export type CashRequest = {
  p_company: string; p_year: number; p_action: CashAction;
  p_data: Record<string, unknown> & { request: string; run: string; revision: number; evidence: string };
};

// El formulario conserva el mismo objeto hasta obtener el acuse. Reintentar la entrega
// después de un error de red no equivale a solicitar otra aplicación.
export function cashRequest(model: RebuildComparison, action: CashAction, evidence: string,
  fields: Record<string, unknown>): CashRequest {
  const role = action.startsWith('review') ? 'review' : 'prepare';
  if (!model.simulation || model.sourceChanged || !model.cash || model.permission !== role) {
    throw Error('Actualiza el corte y verifica tu permiso antes de continuar.');
  }
  if (!/^sha256:[a-f0-9]{64}$/.test(evidence)) throw Error('Selecciona el soporte de la operación.');
  return {
    p_company: model.company, p_year: model.year, p_action: action,
    p_data: { ...fields, request: crypto.randomUUID(), run: model.run, revision: model.revision, evidence }
  };
}

export function cashReceipt(request: CashRequest, data: unknown) {
  const { p_data, p_year, p_company } = request;
  const next = readRebuildComparison(data, {
    company: p_company, year: p_year, run: p_data.run, minimumRevision: p_data.revision + 1
  });
  if (!next.cash || next.request !== p_data.request || next.receiptRevision !== p_data.revision + 1) {
    throw Error('No se pudo verificar el acuse de esta solicitud. Consulta el estado antes de repetirla.');
  }
  return next;
}

// Cliente inyectado en el laboratorio. No tomar un proyecto predeterminado del entorno.
export async function sendCashRequest(client: Pick<TypedSupabaseClient, 'rpc'>, request: CashRequest) {
  const { data, error } = await client.rpc('rebuild_exercise', request);
  if (error) throw new Error(error.message);
  return cashReceipt(request, data);
}
