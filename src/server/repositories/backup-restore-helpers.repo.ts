import { db } from '../connection';
import { ensureDatabaseSchemaOnce } from '../db-ddl';
import { fromCents, normalizeAccountInitialBalance, toCents, validateDoubleEntryMovements } from '../../shared/accounting-engine';
import type { Account, CompanyBackupBundle, Poliza } from '../../shared/types';
import { assertNoCrossTenantRowId, assertNoCrossTenantMovementId } from './backup-restore-guards';
export { sqliteTableExists, assertNoCrossTenantRowId, assertNoCrossTenantMovementId } from './backup-restore-guards';
export { restoreSqliteCfdis, restoreSqliteThirdPartiesAndBank } from './backup-restore-documents';

export interface SqliteExtendedBackupBundle extends CompanyBackupBundle {
  polizaPedimentos?: Array<Record<string, unknown>>;
  payrollPeriodSettings?: Array<{
    companyId: string; ejercicio: number; periodo: number; stateCode: string;
    isnRate: number; imssPatronal: number; rcv: number; infonavit: number; updatedAt?: string;
  }>;
  polizaCfdis?: Array<{
    id: string;
    companyId: string;
    polizaId: string;
    cfdiUuid: string;
    createdAt?: string;
  }>;
  bankReconciliationClosures?: Array<{
    id: string;
    companyId: string;
    accountId: string;
    ejercicio: number;
    periodo: number;
    saldoBancoCierre: number;
    updatedAt?: string;
  }>;
  deliverableBranding?: Array<{
    id: string;
    scopeKey: string;
    companyId?: string | null;
    organizationId?: string | null;
    firmName: string;
    preparerName: string;
    auditorName: string;
    auditorCedula: string;
    legalRepName: string;
    legalRepTitle: string;
    issuanceCity: string;
    logoDataUrl?: string | null;
    notesText: string;
    updatedAt?: string;
  }>;
}

export function ensureExtendedSqliteBackupTables(): void {
  ensureDatabaseSchemaOnce(db);
}

export function ensureBackupSqliteColumns(): void {
  // created_at column migration (ADD COLUMN created_at TEXT) consolidated in db-migrations.ts
  ensureDatabaseSchemaOnce(db);
}

export function restoreSqliteAccounts(companyId: string, accounts: Account[]): void {
  const stmt = db.prepare(`
    INSERT INTO accounts (
      id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const a of accounts) {
    const accId = a.id || `${companyId}_${a.code}`;
    assertNoCrossTenantRowId('accounts', accId, companyId);
    stmt.run(
      accId,
      companyId,
      a.code,
      a.name,
      a.parentCode ?? null,
      a.type,
      a.nature,
      Number(a.level || 1),
      a.isAffectable ? 1 : 0,
      a.satGroupCode || a.code.slice(0, 3),
      a.currency === 'USD' ? 'USD' : 'MXN',
      normalizeAccountInitialBalance(Number(a.initialBalance || 0), a.type)
    );
  }
}

export function restoreSqlitePolizas(companyId: string, polizas: Poliza[]): void {
  const insertPol = db.prepare(`
    INSERT OR REPLACE INTO polizas (
      id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin,
      reversed_poliza_id, system_job_key, review_status, reviewed_by, reviewed_at, approved_by, approved_at, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMov = db.prepare(`
    INSERT OR REPLACE INTO poliza_movements (
      id, poliza_id, account_id, account_code, account_name, referencia, concepto, cargo, abono, cfdi_uuid,
      cargo_me, abono_me, tipo_cambio,
      payment_method_sat, bank_code_ori, account_ori, bank_code_dest, account_dest,
      beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of polizas) {
    assertNoCrossTenantRowId('polizas', p.id, companyId);
    const rs = p.reviewStatus === 'BORRADOR' || p.reviewStatus === 'REVISADA' || p.reviewStatus === 'APROBADA'
      ? p.reviewStatus
      : 'APROBADA';
    insertPol.run(
      p.id,
      companyId,
      p.tipo,
      p.folio,
      p.fecha,
      p.ejercicio,
      p.periodo,
      p.concepto,
      p.cfdiUuid || null,
      p.origin || 'MANUAL',
      p.reversedPolizaId ?? null,
      p.systemJobKey ?? null,
      rs,
      p.reviewedBy ?? null,
      p.reviewedAt ?? null,
      p.approvedBy ?? null,
      p.approvedAt ?? null,
      p.createdAt || new Date().toISOString()
    );
    if (Array.isArray(p.movements) && p.movements.length > 0) {
      validateDoubleEntryMovements(p.movements);
      for (const m of p.movements) {
        assertNoCrossTenantMovementId(m.id, companyId);
        insertMov.run(
          m.id, p.id, m.accountId, m.accountCode || '', m.accountName || '',
          m.referencia || '', m.concepto || '', fromCents(toCents(m.cargo || 0)), fromCents(toCents(m.abono || 0)),
          m.cfdiUuid || null, m.cargoMe ?? null, m.abonoMe ?? null, m.tipoCambio ?? null,
          m.paymentMethodSat ?? null, m.bankCodeOri ?? null, m.accountOri ?? null,
          m.bankCodeDest ?? null, m.accountDest ?? null, m.beneficiaryName ?? null,
          m.beneficiaryRfc ?? null, m.chequeNum ?? null, m.businessSegmentId ?? null
        );
      }
    }
  }
}
