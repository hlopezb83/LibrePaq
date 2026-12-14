import type { WorkspaceQuota } from './admin-types';

/** Cuota base asignada a workspaces sin registro explícito en `workspace_quotas`. */
const DEFAULT_FREE_QUOTA: Pick<
  WorkspaceQuota,
  'planTier' | 'maxCompanies' | 'maxCfdisPerMonth' | 'maxStorageMb'
> = {
  planTier: 'FREE',
  maxCompanies: 3,
  maxCfdisPerMonth: 500,
  maxStorageMb: 250
};

/** Construye un objeto `WorkspaceQuota` por defecto para un workspace dado. */
export function createDefaultWorkspaceQuota(workspaceId: string): WorkspaceQuota {
  return {
    workspaceId,
    userId: null,
    ...DEFAULT_FREE_QUOTA,
    notes: null,
    updatedAt: new Date().toISOString(),
    updatedBy: null
  };
}

/** Determina si un registro de empresa corresponde a un entorno demo o sin propietario real. */
export function isDemoCompanyRecord(company: {
  rfc?: unknown;
  name?: unknown;
  user_id?: unknown;
  userId?: unknown;
}): boolean {
  const hasUidKey = 'userId' in company || 'user_id' in company;
  const uid = company.userId ?? company.user_id;
  const uidStr = uid ? String(uid) : '';
  if (hasUidKey && (!uidStr || uidStr === 'demo')) return true;
  const rfc = String(company.rfc || '').toUpperCase();
  const name = String(company.name || '').toUpperCase();
  return rfc === 'CEJ2106158A0' || name.startsWith('[DEMO]');
}

/** Evalúa si una solicitud de descarga SAT presenta un estado o código de error. */
export function isSatErrorCode(estadoSolicitud: unknown, codigoEstadoSat: unknown): boolean {
  const st = String(estadoSolicitud || '').trim().toUpperCase();
  const code = String(codigoEstadoSat || '').trim();
  if (st === 'TERMINADA' && code === '5004') return false;
  return st === 'ERROR' || st === 'RECHAZADA' || st === 'VENCIDA' || (code !== '' && code !== '5000');
}
