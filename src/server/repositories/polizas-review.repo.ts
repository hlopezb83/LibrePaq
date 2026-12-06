import { db, type PolizaDbRow } from '../connection';
import type { Poliza, PolizaReviewStatus } from '../../shared/types';
import { assertPeriodOpen } from './period-locks.repo';
import { getPolizaById } from './polizas.repo';

const CONTADOR_OR_HIGHER = new Set(['OWNER', 'SOCIO', 'CONTADOR']);
const WRITE_ROLES = new Set(['OWNER', 'SOCIO', 'CONTADOR', 'AUXILIAR']);
const VALID_REVIEW_STATUSES = new Set<PolizaReviewStatus>(['BORRADOR', 'REVISADA', 'APROBADA']);

export function resolveInitialReviewStatus(
  requestedStatus?: PolizaReviewStatus | null,
  actorRole?: string | null
): PolizaReviewStatus {
  const role = (actorRole || '').toUpperCase();
  if (role === 'AUXILIAR') {
    return requestedStatus === 'REVISADA' ? 'REVISADA' : 'BORRADOR';
  }
  return requestedStatus && VALID_REVIEW_STATUSES.has(requestedStatus) ? requestedStatus : 'APROBADA';
}

export function assertPolizaEditableByActor(
  existing: Pick<PolizaDbRow, 'review_status'>,
  actorRole?: string | null
): void {
  const role = (actorRole || '').toUpperCase();
  const status = (existing.review_status || 'APROBADA').toUpperCase();
  if (role === 'AUXILIAR' && status === 'APROBADA') {
    throw new Error(
      'POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser editada ni eliminada por un Auxiliar.'
    );
  }
}

export function transitionPolizaReviewStatus(params: {
  companyId: string;
  polizaId: string;
  targetStatus: PolizaReviewStatus;
  actorRole: string | null;
  actorLabel: string;
}): Poliza {
  const { companyId, polizaId, targetStatus, actorRole, actorLabel } = params;
  if (!VALID_REVIEW_STATUSES.has(targetStatus)) {
    throw new Error('INVALID_REVIEW_STATUS: Estatus de revisión inválido.');
  }

  const row = db
    .query('SELECT * FROM polizas WHERE id = ? AND company_id = ?')
    .get(polizaId, companyId) as PolizaDbRow | null;
  if (!row) {
    throw new Error('Póliza no encontrada.');
  }

  assertPeriodOpen(row.company_id, Number(row.ejercicio), Number(row.periodo));

  const role = (actorRole || '').toUpperCase();
  if (!WRITE_ROLES.has(role)) {
    throw new Error('UNAUTHORIZED_REVIEW: No tienes permiso para cambiar el estatus de esta póliza.');
  }

  const currentStatus = (row.review_status || 'APROBADA') as PolizaReviewStatus;
  if (
    targetStatus === 'APROBADA' ||
    currentStatus === 'APROBADA' ||
    (targetStatus === 'BORRADOR' && currentStatus !== 'BORRADOR')
  ) {
    if (!CONTADOR_OR_HIGHER.has(role)) {
      throw new Error(
        'UNAUTHORIZED_REVIEW: Se requiere rol CONTADOR o superior para aprobar, modificar o devolver pólizas aprobadas.'
      );
    }
  }

  const now = new Date().toISOString();
  if (targetStatus === 'REVISADA') {
    db.prepare(
      'UPDATE polizas SET review_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND company_id = ?'
    ).run('REVISADA', actorLabel, now, polizaId, companyId);
  } else if (targetStatus === 'APROBADA') {
    db.prepare(
      'UPDATE polizas SET review_status = ?, approved_by = ?, approved_at = ? WHERE id = ? AND company_id = ?'
    ).run('APROBADA', actorLabel, now, polizaId, companyId);
  } else {
    db.prepare(
      'UPDATE polizas SET review_status = ?, approved_by = NULL, approved_at = NULL WHERE id = ? AND company_id = ?'
    ).run('BORRADOR', polizaId, companyId);
  }

  const updated = getPolizaById(polizaId);
  if (!updated) throw new Error('Error al leer la póliza actualizada.');
  return updated;
}
