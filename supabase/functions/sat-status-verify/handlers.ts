import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse } from '../_shared/admin-edge-auth.ts';
import {
  buildConsultaCfdiSoapEnvelope,
  verifyCfdiBatch,
  type VerifyBatchItemInput,
  type VerifyBatchItemResult,
  type VerifyBatchPayload
} from './cfdi-status-service.ts';
import {
  MAX_CHECK_69B_RFCS,
  SITUACION_69B_PRECEDENCE,
  checkEfos69B,
  upsertEfos69BBatch,
  type Check69BPayload,
  type Sat69BSituacion,
  type ThirdParty69BStatus,
  type Upsert69BBatchPayload,
  type Upsert69BRecordInput
} from './efos-69b-service.ts';

export type SatVerifyAction = 'VERIFY_BATCH' | 'CHECK_69B' | 'UPSERT_69B_BATCH';
export type SatStatusVerifyPayload = VerifyBatchPayload | Check69BPayload | Upsert69BBatchPayload;

export {
  MAX_CHECK_69B_RFCS,
  SITUACION_69B_PRECEDENCE,
  buildConsultaCfdiSoapEnvelope,
  checkEfos69B,
  upsertEfos69BBatch,
  verifyCfdiBatch,
  type Check69BPayload,
  type Sat69BSituacion,
  type ThirdParty69BStatus,
  type Upsert69BBatchPayload,
  type Upsert69BRecordInput,
  type VerifyBatchItemInput,
  type VerifyBatchItemResult,
  type VerifyBatchPayload
};

/** Verifica vigencia de hasta 50 CFDIs ante ConsultaCFDIService.svc del SAT y detecta cancelados con póliza. */
export async function handleVerifyBatch(
  supabase: SupabaseClient,
  payload: VerifyBatchPayload,
  headers: Record<string, string>
): Promise<Response> {
  const res = await verifyCfdiBatch(supabase, payload);
  if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status, headers);
  const { status, ...body } = res;
  return jsonResponse(body, status, headers);
}

/** Consulta RFCs en `public.sat_efos_69b` y sincroniza `third_parties.estatus_69b` de la empresa. */
export async function handleCheck69B(
  supabase: SupabaseClient,
  payload: Check69BPayload,
  headers: Record<string, string>
): Promise<Response> {
  const res = await checkEfos69B(supabase, payload);
  if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status, headers);
  const { status, ...body } = res;
  return jsonResponse(body, status, headers);
}

/** Inserta/actualiza un lote del padrón oficial 69-B en `public.sat_efos_69b` con privilegios service_role. */
export async function handleUpsert69BBatch(
  supabase: SupabaseClient,
  payload: Upsert69BBatchPayload,
  headers: Record<string, string>
): Promise<Response> {
  const res = await upsertEfos69BBatch(supabase, payload);
  if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status, headers);
  const { status, ...body } = res;
  return jsonResponse(body, status, headers);
}
