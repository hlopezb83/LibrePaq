import { isJsonRecord } from './json-record';
import { toCents, validateDoubleEntryMovements } from './engine/invariants-and-math';
import { z } from 'zod';
import type { CompanyBackupBundle } from './types';
import { cfdiDocument } from './backup-cfdi';
import { account, poliza, thirdPartyRecord, fixedAssetRecord, periodLock, taxParametersRecord, bankStatementLine } from './backup-accounting';
import { accountingRuleRecord, annualTaxInputs, inventoryPeriodRecord, bankN1MatchRecord, businessSegment, polizaTemplate, customInpcEntry, fiscalLossCarryforward } from './backup-settings';
import { backupExtensions } from './backup-extensions';

const company = z.looseObject({
  id: z.string().trim().min(1), libreCargaEnabled: z.boolean().optional(),
  name: z.string().trim().min(1), rfc: z.string().trim().min(1), regimenFiscal: z.string(),
  codigoPostal: z.string(), maskFormat: z.string(), currentYear: z.int(), currentPeriod: z.int().min(1).max(13),
  createdAt: z.string(), userId: z.string().nullable().optional(),
  organizationId: z.string().nullable().optional(),
});

const companyBackupBundle = z.looseObject({
  version: z.enum(['2.0', '2.1']), exportedAt: z.string(), company, accounts: z.array(account),
  cfdis: z.array(cfdiDocument), polizas: z.array(poliza), thirdParties: z.array(thirdPartyRecord),
  fixedAssets: z.array(fixedAssetRecord), periodLocks: z.array(periodLock),
  taxParameters: z.array(taxParametersRecord), bankStatementLines: z.array(bankStatementLine).optional(),
  accountingRules: z.array(accountingRuleRecord).optional(),
  annualTaxSnapshots: z.array(annualTaxInputs).optional(),
  inventoryPeriods: z.array(inventoryPeriodRecord).optional(),
  bankStatementMatches: z.array(bankN1MatchRecord).optional(),
  businessSegments: z.array(businessSegment).optional(),
  polizaTemplates: z.array(polizaTemplate).optional(),
  customInpcEntries: z.array(customInpcEntry).optional(),
  fiscalLossCarryforwards: z.array(fiscalLossCarryforward).optional(),
  ...backupExtensions
});

// El formato local anterior a 2.0 incluía únicamente empresa, cuentas, CFDI y pólizas.
// Nunca completar colecciones ausentes de un respaldo con versión declarada.
function legacyDefaults(input: unknown): unknown {
  if (!isJsonRecord(input) || 'version' in input || !isJsonRecord(input.company)) return input;
  return {
    version: '2.0', exportedAt: '', thirdParties: [], fixedAssets: [], periodLocks: [], taxParameters: [],
    ...input,
    company: { maskFormat: 'XXX-XX-XXX', currentYear: 2026, currentPeriod: 10, createdAt: '', ...input.company }
  };
}

export function parseCompanyBackup(input: unknown): CompanyBackupBundle | null {
  const parsed = companyBackupBundle.safeParse(legacyDefaults(input));
  if (!parsed.success) return null;
  const bundle = parsed.data;
  for (const rows of Object.values(bundle)) {
    if (!Array.isArray(rows)) continue;
    const ids = new Set<string>();
    for (const row of rows) {
      if (!isJsonRecord(row)) return null;
      if (typeof row.id === 'string') {
        if (ids.has(row.id)) return null;
        ids.add(row.id);
      }
      for (const key of ['companyId', 'company_id']) {
        if (row[key] != null && row[key] !== bundle.company.id) return null;
      }
    }
  }
  const accountIds = new Set(bundle.accounts.map(a => a.id));
  const movementIds = new Set<string>();
  try {
    for (const entry of bundle.polizas) {
      if (entry.movements.some(m => !accountIds.has(m.accountId) || m.polizaId !== entry.id)) return null;
      for (const movement of entry.movements) {
        if (movementIds.has(movement.id)) return null;
        movementIds.add(movement.id);
      }
      const totals = validateDoubleEntryMovements(entry.movements);
      if (toCents(entry.totalCargos) !== toCents(totals.totalCargo)
        || toCents(entry.totalAbonos) !== toCents(totals.totalAbono)) return null;
    }
  } catch {
    return null;
  }
  return bundle;
}

export interface BackupFileSelection {
  target: { files: ArrayLike<File> | null; value: string };
}

export function readCompanyBackup(text: string): CompanyBackupBundle {
  const input: unknown = JSON.parse(text);
  const bundle = parseCompanyBackup(input);
  if (!bundle) throw new Error('El archivo no contiene una estructura de respaldo válida de LibrePaq.');
  return bundle;
}
