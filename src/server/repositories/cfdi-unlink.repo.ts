import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { assertPeriodOpen } from './period-locks.repo';

interface CfdiUnlinkRow {
  id: string;
  uuid: string | null;
  company_id: string;
  status_sat: string;
  poliza_id: string | null;
}

interface RevPolizaRow {
  id: string;
  ejercicio: number;
  periodo: number;
  reversed_poliza_id: string | null;
  system_job_key: string | null;
}

function ensurePolizasReversedPolizaColumn(): void {
  const cols = db.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'reversed_poliza_id')) {
    db.exec('ALTER TABLE polizas ADD COLUMN reversed_poliza_id TEXT NULL;');
  }
  if (!cols.some((c) => c.name === 'system_job_key')) {
    db.exec('ALTER TABLE polizas ADD COLUMN system_job_key TEXT NULL;');
  }
}

/**
 * Desvincula en transacción SQLite los CFDIs cancelados cuya póliza ya fue revertida.
 */
export function unlinkReversedCancelledCfdisRepo(
  companyId: string,
  cfdiIds: string[],
  reversePolizaId?: string
): { unlinkedCount: number; cfdiIds: string[] } {
  const uniqueIds = Array.from(
    new Set(cfdiIds.map((id) => id.trim()).filter((id) => id.length > 0))
  );
  if (uniqueIds.length === 0) {
    return { unlinkedCount: 0, cfdiIds: [] };
  }

  ensurePolizasReversedPolizaColumn();

  let unlinkedCount = 0;
  const tx = db.transaction(() => {
    let revRow: RevPolizaRow | null = null;
    if (reversePolizaId && reversePolizaId.trim().length > 0) {
      revRow = db
        .query(
          'SELECT id, ejercicio, periodo, reversed_poliza_id, system_job_key FROM polizas WHERE id = ? AND company_id = ?'
        )
        .get(reversePolizaId.trim(), companyId) as RevPolizaRow | null;
      assertAccountingInvariant(
        Boolean(revRow),
        'REVERSE_POLIZA_NOT_FOUND',
        'La póliza inversa especificada no existe en esta empresa.'
      );
      assertPeriodOpen(companyId, Number(revRow!.ejercicio), Number(revRow!.periodo));
    }

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db
      .query(
        `SELECT id, uuid, company_id, status_sat, poliza_id
         FROM cfdi_documents
         WHERE id IN (${placeholders})`
      )
      .all(...uniqueIds) as CfdiUnlinkRow[];

    assertAccountingInvariant(
      rows.length === uniqueIds.length,
      'CFDI_NOT_FOUND',
      'Uno o más CFDIs solicitados no existen en el ADD.'
    );

    for (const row of rows) {
      assertAccountingInvariant(
        row.company_id === companyId,
        'CFDI_COMPANY_MISMATCH',
        `El CFDI ${row.id} no pertenece a la empresa indicada.`
      );
      assertAccountingInvariant(
        row.status_sat === 'CANCELADO',
        'CFDI_NOT_CANCELLED',
        `El CFDI ${row.id} no tiene estatus CANCELADO.`
      );
      assertAccountingInvariant(
        Boolean(row.poliza_id),
        'CFDI_NOT_LINKED',
        `El CFDI ${row.id} no tiene una póliza vinculada.`
      );
    }

    const linkedPolizaIds = Array.from(
      new Set(rows.map((r) => r.poliza_id).filter((id): id is string => Boolean(id)))
    );
    if (linkedPolizaIds.length > 0) {
      const pPlaceholders = linkedPolizaIds.map(() => '?').join(', ');
      const polizaPeriods = db
        .query(`SELECT id, ejercicio, periodo FROM polizas WHERE company_id = ? AND id IN (${pPlaceholders})`)
        .all(companyId, ...linkedPolizaIds) as Array<{ id: string; ejercicio: number; periodo: number }>;
      for (const p of polizaPeriods) {
        const hasValidOpenReversal = Boolean(
          revRow &&
            (revRow.reversed_poliza_id === p.id ||
              (typeof revRow.system_job_key === 'string' &&
                revRow.system_job_key.startsWith(`REVERSE_PARTIAL:${p.id}:`)))
        );
        if (!hasValidOpenReversal) {
          assertPeriodOpen(companyId, Number(p.ejercicio), Number(p.periodo));
        }
      }
    }

    const result = db
      .prepare(
        `UPDATE cfdi_documents
         SET poliza_id = NULL
         WHERE company_id = ?
           AND id IN (${placeholders})
           AND status_sat = 'CANCELADO'
           AND poliza_id IS NOT NULL`
      )
      .run(companyId, ...uniqueIds);

    const delPc = db.prepare(
      'DELETE FROM poliza_cfdis WHERE company_id = ? AND poliza_id = ? AND lower(cfdi_uuid) = lower(?)'
    );
    for (const row of rows) {
      if (row.poliza_id && row.uuid) {
        delPc.run(companyId, row.poliza_id, row.uuid);
      }
    }

    unlinkedCount = Number(result.changes ?? 0);
  });

  tx();
  return { unlinkedCount, cfdiIds: uniqueIds };
}
