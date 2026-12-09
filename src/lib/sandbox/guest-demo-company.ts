import { fromCents, normalizeAccountInitialBalance, toCents, validateAccountHierarchy } from '../../shared/accounting-engine';
import { getSeedAccountsForPreset } from '../../shared/catalogs/base-accounts.seed';
import {
  inferAccountNatureFromCode,
  inferAccountTypeFromCode,
  normalizeParentCode,
  validateAccountParentGraph
} from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { Account, AccountNature, AccountType, Company, CompanyBackupBundle } from '../../shared/types';
import type { BatchImportAccountRowPayload, CreateCompanyPayload } from '../data-client.types';
import { getGuestDemoState } from './guest-demo-store';

export async function createGuestDemoCompany(payload: CreateCompanyPayload): Promise<Company> {
  const s = getGuestDemoState();
  const id = `comp_demo_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date();
  const currentYear = payload.currentYear || now.getFullYear();
  const currentPeriod = payload.currentPeriod || now.getMonth() + 1;
  const company: Company = {
    id,
    name: payload.name,
    rfc: payload.rfc.toUpperCase(),
    regimenFiscal: payload.regimenFiscal,
    codigoPostal: payload.codigoPostal,
    maskFormat: 'XXX-XX-XXX',
    currentYear,
    currentPeriod,
    createdAt: now.toISOString(),
    userId: 'usr_guest_demo'
  };
  s.companies.push(company);

  const resolvedPreset =
    payload.catalogPreset ??
    (payload.regimenFiscal.startsWith('626') ? 'RESICO_SIMPLIFIED' : 'SAT_STANDARD');
  const customBankLabel = payload.initialBankName
    ? `${payload.initialBankName} Cta ${payload.initialBankAccount || 'Principal'}`
    : null;

  const tplAccounts = getSeedAccountsForPreset(resolvedPreset);
  const createdAccounts: Account[] = tplAccounts.map((tpl, idx) => ({
    id: `acc_${id}_${idx + 1}`,
    companyId: id,
    code: tpl.code,
    name: tpl.code === '102-01-001' && customBankLabel ? customBankLabel : tpl.name,
    parentCode: tpl.parentCode ?? null,
    type: tpl.type,
    nature: tpl.nature,
    level: tpl.level,
    isAffectable: tpl.isAffectable,
    satGroupCode: tpl.satGroupCode,
    currency: 'MXN',
    initialBalance: 0
  }));
  s.accounts.push(...createdAccounts);

  const bankBalanceCents = toCents(Number(payload.initialBankBalance || 0));
  if (payload.createOpeningEntry && bankBalanceCents > 0) {
    const bankAcc = createdAccounts.find((a) => a.code === '102-01-001');
    const capAcc = createdAccounts.find((a) => a.code === '301-01-001');
    if (bankAcc && capAcc) {
      const amount = fromCents(bankBalanceCents);
      const polId = `pol_${id}_apertura`;
      const fecha = `${currentYear}-${String(Math.min(12, currentPeriod)).padStart(2, '0')}-01`;
      s.polizas.push({
        id: polId,
        companyId: id,
        tipo: 'DIARIO',
        folio: 1,
        fecha,
        ejercicio: currentYear,
        periodo: currentPeriod,
        concepto: `Asiento de Apertura - Saldo Inicial en Bancos (${payload.initialBankName || 'Bancos'}) y Capital Social`,
        cfdiUuid: null,
        origin: 'MANUAL',
        totalCargos: amount,
        totalAbonos: amount,
        isBalanced: true,
        createdAt: now.toISOString(),
        movements: [
          {
            id: `mov_${polId}_1`,
            polizaId: polId,
            accountId: bankAcc.id,
            accountCode: bankAcc.code,
            accountName: bankAcc.name,
            referencia: 'APERTURA',
            concepto: `Apertura cuenta bancaria ${payload.initialBankName || 'Bancos'}`,
            cargo: amount,
            abono: 0,
            cfdiUuid: null
          },
          {
            id: `mov_${polId}_2`,
            polizaId: polId,
            accountId: capAcc.id,
            accountCode: capAcc.code,
            accountName: capAcc.name,
            referencia: 'APERTURA',
            concepto: 'Aportación de Capital Social Inicial',
            cargo: 0,
            abono: amount,
            cfdiUuid: null
          }
        ]
      });
    }
  }
  return company;
}

export async function replaceGuestDemoCatalog(
  companyId: string,
  rows: BatchImportAccountRowPayload[]
): Promise<{ importedCount: number; updatedCount: number }> {
  const s = getGuestDemoState();
  const hasLocked = s.periodLocks.some((l) => l.companyId === companyId && l.isLocked);
  if (hasLocked) {
    throw new Error('Existe al menos un periodo contable bloqueado ante el SAT. Ábrelo primero para reemplazar el catálogo.');
  }
  if (s.polizas.some((p) => p.companyId === companyId) || s.bankLines.some((b) => b.companyId === companyId)) {
    throw new Error('No es posible reemplazar el catálogo: la empresa ya tiene pólizas o líneas bancarias.');
  }
  const parentSet = new Set<string>();
  for (const r of rows) {
    const p = normalizeParentCode(r?.code?.trim() ?? '', r?.parentCode);
    if (p) parentSet.add(p);
  }
  const nextAccounts: Account[] = [];
  for (const r of rows.slice(0, SAFETY_BOUNDS.MAX_CSV_ROWS)) {
    if (!r?.code || !r?.name) continue;
    const code = r.code.trim();
    const rawSat = r.satGroupCode?.trim() || undefined;
    const type: AccountType = (r.type as AccountType) || inferAccountTypeFromCode(code, undefined, rawSat);
    const nature: AccountNature = inferAccountNatureFromCode(type, r.nature, code, rawSat);
    const level = r.level ?? 3;
    nextAccounts.push({
      id: r.id || `${companyId}_${code}`,
      companyId,
      code,
      name: r.name.trim(),
      parentCode: normalizeParentCode(code, r.parentCode),
      type,
      nature,
      level,
      isAffectable: parentSet.has(code) ? false : (r.isAffectable ?? level >= 3),
      satGroupCode: rawSat || code.slice(0, 3),
      currency: r.currency === 'USD' ? 'USD' : 'MXN',
      initialBalance: normalizeAccountInitialBalance(Number(r.initialBalance ?? 0), type)
    });
  }
  const issues = validateAccountParentGraph(nextAccounts, { requireKnownParent: true });
  if (issues.length > 0) {
    throw new Error(`Jerarquía de cuentas inválida: ${issues.map((x) => x.message).join(' ')}`);
  }
  s.accounts = [...s.accounts.filter((a) => a.companyId !== companyId), ...nextAccounts];
  return { importedCount: nextAccounts.length, updatedCount: 0 };
}

export async function exportGuestDemoCompanyBackup(companyId: string): Promise<CompanyBackupBundle> {
  const s = getGuestDemoState();
  const company = (companyId ? s.companies.find((c) => c.id === companyId) : s.companies[0]) ?? s.companies[0];
  if (!company) throw new Error('Empresa demo no encontrada');
  return {
    version: '2.0',
    exportedAt: new Date().toISOString(),
    company,
    accounts: s.accounts.filter((a) => a.companyId === company.id),
    cfdis: s.cfdis.filter((c) => c.companyId === company.id),
    polizas: s.polizas.filter((p) => p.companyId === company.id),
    thirdParties: s.thirdParties.filter((t) => t.companyId === company.id),
    fixedAssets: s.fixedAssets.filter((f) => f.companyId === company.id),
    periodLocks: s.periodLocks.filter((l) => l.companyId === company.id),
    taxParameters: s.taxParameters.filter((t) => t.companyId === company.id),
    bankStatementLines: s.bankLines.filter((b) => b.companyId === company.id),
    accountingRules: s.accountingRules.filter((r) => r.companyId === company.id),
    annualTaxSnapshots: s.annualSnapshots.filter((sn) => sn.companyId === company.id),
    inventoryPeriods: s.inventoryPeriods.filter((ip) => ip.companyId === company.id),
    bankStatementMatches: s.bankMatches.filter((bm) => bm.companyId === company.id)
  };
}

export async function createGuestDemoAccount(payload: {
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType | string;
  nature: AccountNature | string;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency?: 'MXN' | 'USD';
  initialBalance: number;
}): Promise<Account> {
  const s = getGuestDemoState();
  const companyAccounts = s.accounts.filter((a) => a.companyId === payload.companyId);
  validateAccountHierarchy(companyAccounts, payload.parentCode, payload.code);
  const resolvedType = payload.type as AccountType;
  const resolvedNature = payload.nature as AccountNature;
  const initialBalance = normalizeAccountInitialBalance(Number(payload.initialBalance || 0), resolvedType);
  const acc: Account = {
    ...payload,
    type: resolvedType,
    nature: resolvedNature,
    currency: payload.currency ?? 'MXN',
    initialBalance,
    id: `acc_${crypto.randomUUID().slice(0, 10)}`
  };
  s.accounts.push(acc);
  return acc;
}

export async function updateGuestDemoAccount(
  accountId: string,
  payload: {
    name?: string;
    satGroupCode?: string;
    type?: AccountType | string;
    nature?: AccountNature | string;
    currency?: 'MXN' | 'USD';
    initialBalance?: number;
  }
): Promise<Account & { updated: boolean }> {
  const s = getGuestDemoState();
  const acc = s.accounts.find((a) => a.id === accountId);
  if (!acc) throw new Error('Cuenta no encontrada');
  const nextType = (payload.type as AccountType | undefined) ?? acc.type;
  const nextNature = (payload.nature as AccountNature | undefined) ?? acc.nature;
  const nextBalance =
    payload.initialBalance !== undefined || payload.type !== undefined
      ? normalizeAccountInitialBalance(Number(payload.initialBalance ?? acc.initialBalance ?? 0), nextType)
      : acc.initialBalance;
  Object.assign(acc, payload, { type: nextType, nature: nextNature, initialBalance: nextBalance });
  return { ...acc, updated: true };
}

export async function deleteGuestDemoAccount(accountId: string): Promise<{ deleted: boolean; hasMovements?: boolean }> {
  const s = getGuestDemoState();
  const used = s.polizas.some((p) => p.movements.some((m) => m.accountId === accountId));
  if (used) return { deleted: false, hasMovements: true };
  s.accounts = s.accounts.filter((a) => a.id !== accountId);
  return { deleted: true };
}
