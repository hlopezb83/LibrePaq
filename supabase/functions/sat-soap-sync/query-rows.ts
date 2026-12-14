import { optionalText, queryRows, rowId } from '../_shared/query-rows.ts';
import type { PendingSatRequestRow } from './verifica-outcome.ts';

function count(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw Error('Contador de solicitud SAT inválido.');
  return value;
}

export function pendingRequestsFrom(input: unknown): PendingSatRequestRow[] {
  return queryRows(input).map(row => {
    const packages = row.completed_package_ids ?? [];
    if (!Array.isArray(packages) || !packages.every((v): v is string => typeof v === 'string')) {
      throw Error('Identificadores de paquetes SAT inválidos.');
    }
    return {
      id: rowId(row.id), id_solicitud_sat: rowId(row.id_solicitud_sat), completed_package_ids: packages,
      tipo_solicitud: optionalText(row.tipo_solicitud), fecha_inicial: optionalText(row.fecha_inicial),
      fecha_final: optionalText(row.fecha_final), retry_count: count(row.retry_count),
      cfdis_descargados: count(row.cfdis_descargados), backoff_minutes: count(row.backoff_minutes),
    };
  });
}

export function scheduledCompanies(input: unknown) {
  return queryRows(input).map(row => {
    const frequency = optionalText(row.auto_sync_frequency);
    if (frequency != null && !['DAILY', 'WEEKLY', 'BIWEEKLY'].includes(frequency)) {
      throw Error('Frecuencia de sincronización inválida.');
    }
    return {
      company_id: rowId(row.company_id), rfc_titular: optionalText(row.rfc_titular),
      nombre_titular: optionalText(row.nombre_titular), valid_to: optionalText(row.valid_to),
      auto_sync_frequency: frequency, last_auto_sync_end_date: optionalText(row.last_auto_sync_end_date),
      auto_sync_consecutive_errors: count(row.auto_sync_consecutive_errors),
    };
  });
}
