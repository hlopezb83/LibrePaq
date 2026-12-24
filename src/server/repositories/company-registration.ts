import { db, mapCompanyRow, type CompanyDbRow } from '../connection';
import { seedAccountsForCompanyOnDb } from '../seed-data';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { Company } from '../../shared/types';
import { createPolizaTransaction } from './polizas.repo';
import { saveFielCredentialsForCompany } from './fiel-credentials.repo';
import { getEffectiveCompanyRoleRepo } from './workspace-members.repo';

export function companyExistsById(companyId: string): boolean {
  const row = db
    .query('SELECT id FROM companies WHERE id = ?')
    .get(companyId) as { id: string } | null;
  return Boolean(row);
}

export function getCompanyById(
  companyId: string,
  userId?: string | null,
  userEmail?: string | null
): Company | null {
  const row = db
    .query('SELECT * FROM companies WHERE id = ?')
    .get(companyId) as CompanyDbRow | null;
  if (!row) {
    return null;
  }
  // Aislamiento Multi-Tenant estricto: empresas privadas exigen coincidencia de userId o membresía RBAC de despacho
  if (row.user_id && row.user_id !== 'demo') {
    if (userId && row.user_id === userId) {
      return mapCompanyRow(row);
    }
    if (userId || userEmail) {
      const eff = getEffectiveCompanyRoleRepo(companyId, userId, userEmail);
      if (eff.role !== null) {
        return mapCompanyRow(row);
      }
    }
    return null;
  }
  return mapCompanyRow(row);
}

export function createCompanyRecord(input: {
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  currentYear?: number;
  currentPeriod?: number;
  catalogPreset?: 'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM';
  initialBankName?: string;
  initialBankAccount?: string;
  initialBankBalance?: number;
  createOpeningEntry?: boolean;
  fielCerBase64?: string;
  fielKeyBase64?: string;
  fielPassword?: string;
  userId?: string | null;
}, mode: 'legacy' | 'onboarding' = 'legacy'): Company {
  const onboarding = mode === 'onboarding';
  const bank = input.initialBankName?.trim();
  const number = input.initialBankAccount?.replace(/[ -]/g, '');
  if (onboarding && (input.createOpeningEntry || Number(input.initialBankBalance ?? 0) !== 0)) {
    throw Error('Registra la apertura en Pólizas después de revisar el saldo y su contrapartida con el contador.');
  }
  if (onboarding && (bank || number) && (!bank || !number || !/^\d{4,18}$/.test(number))) {
    throw Error('Selecciona el banco e indica al menos los últimos cuatro dígitos de la cuenta, u omite ambos datos.');
  }
  const id = `comp_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const year = input.currentYear ?? 2026;
  const period = input.currentPeriod ?? 10;
  const userId = input.userId ?? null;

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at, user_id)
      VALUES (?, ?, ?, ?, ?, 'XXX-XX-XXX', ?, ?, ?, ?)
    `).run(id, input.name, input.rfc, input.regimenFiscal, input.codigoPostal, year, period, now, userId);

    // 1. Inicializar el catálogo contable base (Anexo 24 del SAT)
    if (onboarding) {
      db.prepare('INSERT INTO local_bank_choice(company_id) VALUES (?)').run(id);
      seedAccountsForCompanyOnDb(db, id, 0, input.catalogPreset, {
        bankLabel: bank && number ? `${bank} · ${number.slice(-4)} MXN` : undefined
      });
      return;
    }
    seedAccountsForCompanyOnDb(db, id, 0, input.catalogPreset);

    // 2. Personalizar cuenta bancaria principal si se especificó
    if (input.initialBankName) {
      const bankTitle = `${input.initialBankName} Cta ${input.initialBankAccount || 'Principal'}`;
      db.prepare(`
        UPDATE accounts
        SET name = ?
        WHERE company_id = ? AND code = '102-01-001'
      `).run(bankTitle, id);
    }

    // 3. Generar póliza de apertura (Diario #1) si se solicitó saldo inicial
    const bankBalance = Number(input.initialBankBalance ?? 0);
    if (input.createOpeningEntry && bankBalance > 0) {
      const openingDate = `${year}-${String(Math.min(12, period)).padStart(2, '0')}-01`;
      createPolizaTransaction({
        companyId: id,
        ejercicio: year,
        periodo: period,
        tipo: 'DIARIO',
        fecha: openingDate,
        concepto: `Asiento de Apertura - Saldo Inicial en Bancos (${input.initialBankName || 'BBVA'}) y Capital Social`,
        cfdiUuid: null,
        origin: 'MANUAL',
        movements: [
          {
            accountId: `${id}_102-01-001`,
            cargo: bankBalance,
            abono: 0,
            referencia: 'APERTURA',
            concepto: `Apertura cuenta bancaria ${input.initialBankName || 'Bancos Nacionales'}`
          },
          {
            accountId: `${id}_301-01-001`,
            cargo: 0,
            abono: bankBalance,
            referencia: 'APERTURA',
            concepto: 'Aportación de Capital Social Inicial'
          }
        ]
      });
    }
  });

  tx();

  // 4. Si se proporcionó e.firma (.cer + .key), guardar en fiel_credentials
  if (input.fielCerBase64 && input.fielKeyBase64) {
    try {
      saveFielCredentialsForCompany(id, {
        cerBase64: input.fielCerBase64,
        keyBase64: input.fielKeyBase64,
        passphrase: input.fielPassword || ''
      });
    } catch (e) {
      console.warn('Advertencia al guardar e.firma durante onboarding:', e);
    }
  }

  const created = getCompanyById(id, userId);
  assertAccountingInvariant(created !== null, 'COMPANY_CREATE_FAILED', 'No se pudo crear la empresa.');
  return created;
}
