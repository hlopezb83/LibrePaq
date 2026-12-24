import type { Account, CfdiDocument } from '../types';
import { isBankAccount } from '../bank-registry';
import { bankChoiceRequired, selectableBank } from './add-posting-bank-choice';
import { FISCAL_ACCOUNT_ROLES, type FiscalAccountRoleKey } from '../sat-constants';
import { assertAccountingInvariant } from './invariants-and-math';
import { findAccountByRoleMajor, satMajorOf, STRICT_FISCAL_MAJOR_GROUPS } from './auto-poliza-account-matching';
export { resolveMatchingAccountingRule } from './auto-poliza-rule-matching';

/**
 * NASA Power of 10 - Reglas 8 y 9 (H-02, H-05):
 * Resolución segura de cuentas contables sin usar Non-Null Assertions (`!`).
 */
export function resolveFiscalAccount(
  accounts: readonly Account[],
  roleKey: FiscalAccountRoleKey,
  explicitIdOrCode?: string
): Account {
  assertAccountingInvariant(
    accounts.length > 0,
    'EMPTY_CATALOG',
    'El catálogo de cuentas está vacío para la empresa activa.'
  );

  if (roleKey === 'IVA_RETENIDO_PENDIENTE_ENTERO' || roleKey === 'IVA_RETENIDO_POR_PAGAR' || roleKey === 'IVA_PENDIENTE_PAGO') {
    const spec = FISCAL_ACCOUNT_ROLES[roleKey];
    const dedicated = accounts.find(a => a.code === spec.code && a.isAffectable && a.type === spec.fallbackType &&
      a.satGroupCode === spec.satGroupCode && /iva/i.test(a.name) &&
      (roleKey === 'IVA_PENDIENTE_PAGO' ? !/reten/i.test(a.name) : /reten/i.test(a.name)) &&
      (roleKey !== 'IVA_RETENIDO_POR_PAGAR' || !/ppd|pendiente de pago/i.test(a.name)));
    if (!dedicated) throw new Error('Revise o dé de alta la cuenta exclusiva ' + spec.code + ' con agrupador ' + spec.satGroupCode + ' antes de contabilizar.');
    return dedicated;
  }

  const bankRole = roleKey === 'BANCO_PRINCIPAL' || roleKey === 'BANCO_SECUNDARIO';
  if (explicitIdOrCode) {
    const explicit = accounts.find(
      (a) => a.id === explicitIdOrCode || a.code === explicitIdOrCode
    );
    if (explicit && isBankAccount(explicit) && bankChoiceRequired(accounts) &&
        (!bankRole || !selectableBank(explicit))) {
      throw Error('Revisa el auxiliar bancario y su uso en la póliza.');
    }
    if (explicit && explicit.isAffectable) return explicit;
  }
  if (bankRole && bankChoiceRequired(accounts)) throw Error('Selecciona explícitamente el banco de la operación.');

  const role = FISCAL_ACCOUNT_ROLES[roleKey];
  const byExactCode = accounts.find((a) => a.code === role.code && a.isAffectable);
  if (byExactCode) return byExactCode;

  for (const aliasCode of role.aliases) {
    const byAlias = accounts.find((a) => a.code === aliasCode && a.isAffectable);
    if (byAlias) return byAlias;
  }

  const bySatCode = accounts.find(
    (a) => a.isAffectable && a.satGroupCode === role.satGroupCode
  );
  if (bySatCode) return bySatCode;

  // Ronda 16 (P0-16): prefijo mayor `satGroupCode` y máscara de 4 dígitos ANTES de cualquier fallback.
  const byMajor = findAccountByRoleMajor(accounts, roleKey, role.satGroupCode);
  if (byMajor) return byMajor;

  const blockGenericFallback =
    ('noGenericAssetFallback' in role && Boolean(role.noGenericAssetFallback)) ||
    role.satGroupCode.startsWith('110') ||
    role.satGroupCode.startsWith('113');

  if (blockGenericFallback) {
    const fallback113 = accounts.find((a) => a.isAffectable && a.code === '113-02-001');
    if (fallback113) return fallback113;
    assertAccountingInvariant(
      false,
      'ACCOUNT_NOT_FOUND',
      `No se encontró cuenta contable específica (${role.code} ni 113-02-001) para el rol ${roleKey}. Crea o habilita la cuenta antes de contabilizar.`
    );
  }

  // Cuentas fiscales, bancos y cartera: nunca caer en un fallback genérico por tipo.
  assertAccountingInvariant(
    !STRICT_FISCAL_MAJOR_GROUPS.has(satMajorOf(role.satGroupCode)),
    'ACCOUNT_NOT_FOUND',
    `No se encontró cuenta contable específica (${role.code}, agrupador ${role.satGroupCode}) para el rol ${roleKey}. Crea o habilita la cuenta en el catálogo antes de contabilizar.`
  );

  const byFallbackType = accounts.find(
    (a) => a.isAffectable && a.type === role.fallbackType
  );
  if (byFallbackType) return byFallbackType;

  const firstAffectable = accounts.find((a) => a.isAffectable) ?? accounts[0];
  assertAccountingInvariant(
    firstAffectable !== undefined,
    'ACCOUNT_NOT_FOUND',
    `No se encontró cuenta contable para el rol ${roleKey} (${role.code}).`
  );
  return firstAffectable;
}

/**
 * Resuelve la cuenta de Gastos No Deducibles (801-01-002 / 801-01-001 / 801-* antes que satGroupCode).
 */
export function resolveNonDeductibleAccount(accounts: readonly Account[]): Account {
  assertAccountingInvariant(
    accounts.length > 0,
    'EMPTY_CATALOG',
    'El catálogo de cuentas está vacío para la empresa activa.'
  );

  const role = FISCAL_ACCOUNT_ROLES.GASTO_NO_DEDUCIBLE;
  const byRole = accounts.find((a) => a.code === role.code && a.isAffectable);
  if (byRole) return byRole;

  const by801Exact = accounts.find((a) => a.code === '801-01-001' && a.isAffectable);
  if (by801Exact) return by801Exact;

  const by801Prefix = accounts.find(
    (a) => (a.code === '801' || a.code.startsWith('801-')) && a.isAffectable
  );
  if (by801Prefix) return by801Prefix;

  const bySat = accounts.find((a) => a.satGroupCode === role.satGroupCode && a.isAffectable);
  if (bySat) return bySat;

  return resolveFiscalAccount(accounts, 'GASTO_IMPUESTO_UTILIDAD');
}

/**
 * Selecciona automáticamente la cuenta de gasto/costo más adecuada según el concepto del CFDI.
 */
export function inferExpenseAccountForCfdi(
  cfdi: Pick<CfdiDocument, 'conceptoPrincipal' | 'emisorNombre'>,
  accounts: readonly Account[],
  explicitIdOrCode?: string
): Account {
  if (explicitIdOrCode) {
    const found = accounts.find(
      (a) => (a.id === explicitIdOrCode || a.code === explicitIdOrCode) && a.isAffectable
    );
    if (found) return found;
  }
  const text = `${cfdi.conceptoPrincipal} ${cfdi.emisorNombre}`.toLowerCase();
  if (text.includes('arrendamiento') || text.includes('renta') || text.includes('inmobiliaria')) {
    return resolveFiscalAccount(accounts, 'ARRENDAMIENTO');
  }
  if (text.includes('fibra') || text.includes('internet') || text.includes('telmex') || text.includes('telecom')) {
    return resolveFiscalAccount(accounts, 'TELECOMUNICACIONES');
  }
  if (text.includes('cloud') || text.includes('aws') || text.includes('servidor')) {
    return resolveFiscalAccount(accounts, 'COSTO_CLOUD_SERVIDORES');
  }
  if (text.includes('nómina') || text.includes('sueldo')) {
    return resolveFiscalAccount(accounts, 'SUELDOS_Y_SALARIOS');
  }
  return resolveFiscalAccount(accounts, 'HONORARIOS_SERVICIOS');
}
