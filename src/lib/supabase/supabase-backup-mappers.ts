import type { SupabaseClient } from '@supabase/supabase-js';
import { isCiMockSupabaseMode } from '../supabase';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { CompanyBackupBundle } from '../../shared/types';
import { chunkArray } from './supabase-pagination';
import { OPTIONAL_BACKUP_TABLES, type ExtendedBackupBundle } from '../../shared/backup-tables';
import { isMissingTableError } from './supabase-backup-tables';
import { restoreOptionalBackupTables } from './supabase-backup-optional';
import { clearPolizaPedimentos, restorePolizaPedimentos } from './supabase-backup-pedimentos';
import { restoreExtraBackupTables } from './supabase-backup-extras';
import { type UpsertRow, assertTableUpsert, restoreFiscalRecords } from './supabase-restore-documents';

export async function clearCompanyChildTables(
  client: SupabaseClient,
  companyId: string
): Promise<void> {
  if (!isCiMockSupabaseMode()) {
    throw new Error('clearCompanyChildTables solo está permitido en modo de prueba ci-mock.');
  }
  // Eliminar period_locks PRIMERO para evitar disparos de PERIOD_LOCKED en triggers al limpiar tablas hijas
  const { error: lockErr } = await client.from('period_locks').delete().eq('company_id', companyId);
  if (lockErr) throw new Error(`[Clear period_locks] ${lockErr.message}`);

  for (const table of OPTIONAL_BACKUP_TABLES) {
    const { error } = await client.from(table).delete().eq('company_id', companyId);
    if (error && !isMissingTableError(error)) throw new Error(`[Clear ${table}] ${error.message}`);
  }
  await clearPolizaPedimentos(client, companyId);
  const tables = [
    'bank_statement_lines',
    'cfdi_documents',
    'polizas',
    'fixed_assets',
    'third_parties',
    'tax_parameters'
  ];
  for (const table of tables) {
    const { error } = await client.from(table).delete().eq('company_id', companyId);
    if (error) throw new Error(`[Clear ${table}] ${error.message}`);
  }
}

export async function restoreBackupChildTables(
  client: SupabaseClient,
  companyId: string,
  bundle: ExtendedBackupBundle,
  batchImportAccounts: (
    cid: string,
    accounts: CompanyBackupBundle['accounts']
  ) => Promise<{ importedCount: number; updatedCount: number }>
): Promise<void> {
  if (Array.isArray(bundle.accounts) && bundle.accounts.length > 0) {
    await batchImportAccounts(companyId, bundle.accounts);
  }

  if (Array.isArray(bundle.taxParameters) && bundle.taxParameters.length > 0) {
    const dedupTax = new Map<string, UpsertRow>();
    for (const tp of bundle.taxParameters) {
      if (!tp) continue;
      const ej = tp.ejercicio || bundle.company.currentYear || getCurrentFiscalPeriod().year;
      const per = tp.periodo ?? 0;
      dedupTax.set(`${ej}:${per}`, {
        company_id: companyId,
        ejercicio: ej,
        periodo: per,
        coeficiente_utilidad: tp.coeficienteUtilidad,
        perdidas_fiscales_pendientes: tp.perdidasFiscalesPendientes,
        pagos_provisionales_anteriores: tp.pagosProvisionalesAnteriores,
        saldo_favor_iva_anterior: tp.saldoFavorIvaAnterior,
        tipo_cambio_dof_cierre: tp.tipoCambioDofCierre,
        ptu_pagada_ejercicio: Number(tp.ptuPagadaEjercicio ?? 0)
      });
    }
    for (const chunk of chunkArray(Array.from(dedupTax.values()), 100)) {
      await assertTableUpsert(client, 'tax_parameters', chunk, {
        onConflict: 'company_id,ejercicio,periodo'
      });
    }
  }

  if (Array.isArray(bundle.polizas) && bundle.polizas.length > 0) {
    const polsToUpsert = bundle.polizas.map((p) => ({
      id: p.id,
      company_id: companyId,
      tipo: p.tipo,
      folio: p.folio,
      fecha: p.fecha,
      ejercicio: p.ejercicio,
      periodo: p.periodo,
      concepto: p.concepto,
      cfdi_uuid: p.cfdiUuid || null,
      origin: p.origin || 'MANUAL',
      reversed_poliza_id: p.reversedPolizaId ?? null,
      system_job_key: p.systemJobKey ?? null,
      created_at: p.createdAt || new Date().toISOString()
    }));
    for (const chunk of chunkArray(polsToUpsert, 100)) {
      await assertTableUpsert(client, 'polizas', chunk, { onConflict: 'id' });
    }

    const movsToUpsert = bundle.polizas.flatMap((p) =>
      (p.movements || []).map((m, idx) => ({
        id: m.id,
        poliza_id: p.id,
        account_id: m.accountId,
        account_code: m.accountCode || '',
        account_name: m.accountName || '',
        referencia: m.referencia || '',
        concepto: m.concepto || '',
        cargo: Number(m.cargo || 0),
        abono: Number(m.abono || 0),
        cargo_me: m.cargoMe ?? null,
        abono_me: m.abonoMe ?? null,
        tipo_cambio: m.tipoCambio ?? null,
        cfdi_uuid: m.cfdiUuid || null,
        payment_method_sat: m.paymentMethodSat ?? null,
        bank_code_ori: m.bankCodeOri ?? null,
        account_ori: m.accountOri ?? null,
        bank_code_dest: m.bankCodeDest ?? null,
        account_dest: m.accountDest ?? null,
        beneficiary_name: m.beneficiaryName ?? null,
        beneficiary_rfc: m.beneficiaryRfc ?? null,
        cheque_num: m.chequeNum ?? null,
        business_segment_id: m.businessSegmentId ?? null,
        line_position: idx + 1
      }))
    );
    for (const chunk of chunkArray(movsToUpsert, 150)) {
      await assertTableUpsert(client, 'poliza_movements', chunk, { onConflict: 'id' });
    }
  }

  await restorePolizaPedimentos(
    client,
    bundle.polizaPedimentos,
    (bundle.polizas || []).map((p) => p.id)
  );

  await restoreFiscalRecords(client, companyId, bundle);

  if (Array.isArray(bundle.bankStatementLines) && bundle.bankStatementLines.length > 0) {
    const bLinesToUpsert = bundle.bankStatementLines.map((b) => ({
      id: b.id,
      company_id: companyId,
      account_id: b.accountId,
      fecha: b.fecha,
      ejercicio: b.ejercicio,
      periodo: b.periodo,
      referencia: b.referencia || '',
      descripcion: b.descripcion || '',
      cargo_banco: Number(b.cargoBanco || 0),
      abono_banco: Number(b.abonoBanco || 0),
      matched_movement_id: b.matchedMovementId || null
    }));
    for (const chunk of chunkArray(bLinesToUpsert, 150)) {
      await assertTableUpsert(client, 'bank_statement_lines', chunk, { onConflict: 'id' });
    }
  }

  await restoreOptionalBackupTables(client, companyId, bundle);
  await restoreExtraBackupTables(client, companyId, bundle);

  // Restaurar period_locks AL FINAL para no bloquear triggers de inserción en tablas hijas/opcionales
  if (Array.isArray(bundle.periodLocks) && bundle.periodLocks.length > 0) {
    const locksToUpsert = bundle.periodLocks.map((pl) => ({
      company_id: companyId,
      ejercicio: pl.ejercicio,
      periodo: pl.periodo,
      is_locked: pl.isLocked,
      locked_at: pl.lockedAt || null,
      notes: pl.notes || ''
    }));
    for (const chunk of chunkArray(locksToUpsert, 100)) {
      await assertTableUpsert(client, 'period_locks', chunk, {
        onConflict: 'company_id,ejercicio,periodo'
      });
    }
  }
}
