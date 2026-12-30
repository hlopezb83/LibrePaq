import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { PeriodLock, TaxParametersRecord } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { getCompanyById } from './companies.repo';
import { getCfdiDocuments } from './cfdi.repo';
import { getPolizas } from './polizas.repo';
import { syncThirdPartiesFromCfdis } from './third-parties.repo';
import { getTaxParameters } from './fiscal.repo';
import type { ExtendedBackupBundle } from '../../shared/backup-tables';
import { exportOptionalSqliteBackupTables } from './backup-export-optional';
import { enrichExtraSqliteExport, exportExtraSqliteBackupTables } from './backup-export-extras';
import { ensureBackupSqliteColumns } from './backup-restore-helpers.repo';
import { exportSqlitePolizaPedimentos } from './backup-restore-pedimentos.repo';

interface BankStatementDbRow {
  id: string;
  company_id: string;
  account_id: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  referencia: string;
  descripcion: string;
  cargo_banco: number;
  abono_banco: number;
  matched_movement_id: string | null;
}

export function exportCompanyBackupBundle(
  companyId: string,
  userId?: string | null
): ExtendedBackupBundle {
  ensureBackupSqliteColumns();
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const accounts = getAccounts(company.id);
  const cfdis = getCfdiDocuments(company.id, { includeXml: true, backup: true });
  const polizas = getPolizas(company.id);
  const syncedThirdParties = syncThirdPartiesFromCfdis(company.id);
  const tpExtraRows = db
    .query<{ id: string; deductible_pct?: number }, [string]>('SELECT id, deductible_pct FROM third_parties WHERE company_id = ?')
    .all(company.id);
  const tpDedMap = new Map(tpExtraRows.map((r) => [r.id, Number(r.deductible_pct ?? 100)]));
  const thirdParties = syncedThirdParties.map((tp) => ({
    ...tp,
    deductiblePct: tpDedMap.get(tp.id) ?? 100
  }));

  const fixedAssets = (
    db.query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id)
  ).map(mapFixedAssetRow);
  const lockRows = db
    .query<{
    company_id: string;
    ejercicio: number;
    periodo: number;
    is_locked: number;
    locked_at: string | null;
    notes: string;
  }, [string]>('SELECT * FROM period_locks WHERE company_id = ?')
    .all(company.id);
  const periodLocks: PeriodLock[] = lockRows.map((r) => ({
    companyId: r.company_id,
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    isLocked: Boolean(r.is_locked),
    lockedAt: r.locked_at,
    notes: r.notes
  }));

  const rawTaxRows = db
    .query<Record<string, unknown>, [string]>('SELECT * FROM tax_parameters WHERE company_id = ? ORDER BY ejercicio ASC, periodo ASC')
    .all(company.id);
  const taxParameters: TaxParametersRecord[] =
    rawTaxRows.length > 0
      ? rawTaxRows.map((r) => ({
          companyId: String(r.company_id),
          ejercicio: Number(r.ejercicio),
          periodo: Number(r.periodo ?? 0),
          coeficienteUtilidad: Number(r.coeficiente_utilidad ?? 0),
          perdidasFiscalesPendientes: Number(r.perdidas_fiscales_pendientes ?? 0),
          pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0),
          saldoFavorIvaAnterior: Number(r.saldo_favor_iva_anterior ?? 0),
          tipoCambioDofCierre: Number(r.tipo_cambio_dof_cierre ?? 0),
          ptuPagadaEjercicio: Number(r.ptu_pagada_ejercicio ?? 0)
        }))
      : [getTaxParameters(company.id, company.currentYear, 0)];

  const bankRows = db
    .query<BankStatementDbRow, [string]>('SELECT * FROM bank_statement_lines WHERE company_id = ?')
    .all(company.id);
  const bankStatementLines = bankRows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    accountId: r.account_id,
    fecha: r.fecha,
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    referencia: r.referencia,
    descripcion: r.descripcion,
    cargoBanco: Number(r.cargo_banco || 0),
    abonoBanco: Number(r.abono_banco || 0),
    matchedMovementId: r.matched_movement_id,
    matchedPolizaFolio: null
  }));

  const optionalTables = exportOptionalSqliteBackupTables(company.id);
  const extraTables = exportExtraSqliteBackupTables(company.id);
  const enriched = enrichExtraSqliteExport(company.id, cfdis, polizas, thirdParties, fixedAssets);

  return {
    version: '2.1',
    exportedAt: new Date().toISOString(),
    company,
    accounts,
    cfdis: enriched.cfdis,
    polizas: enriched.polizas,
    thirdParties: enriched.thirdParties,
    fixedAssets: enriched.fixedAssets,
    periodLocks,
    taxParameters,
    bankStatementLines,
    polizaPedimentos: exportSqlitePolizaPedimentos(company.id),
    ...optionalTables,
    ...extraTables
  };
}
