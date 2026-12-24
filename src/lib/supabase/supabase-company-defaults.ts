import { getSeedAccountsForPreset, type CatalogPreset } from '../../shared/catalogs/base-accounts.seed';
import { isBankAccount } from '../../shared/bank-registry';

export interface CreateCompanyDefaultsInput {
  companyId: string;
  cleanRfc: string;
  name: string;
  currentYear: number;
  currentPeriod: number;
  catalogPreset?: CatalogPreset;
  replaceBaseCatalog?: boolean;
  initialBankName?: string;
  initialBankAccount?: string;
  initialBankBalance?: number;
  createOpeningEntry?: boolean;
  fielCerBase64?: string;
  fielKeyBase64?: string;
  fielPassword?: string;
}

export function buildCompanySeedPayloads(input: CreateCompanyDefaultsInput): {
  accounts: Array<Record<string, unknown>>;
  polizas: Array<Record<string, unknown>>;
  movements: Array<Record<string, unknown>>;
} {
  const { companyId, currentYear, currentPeriod } = input;
  const bankName = input.initialBankName
    ? `${input.initialBankName} Cta ${input.initialBankAccount || 'Principal'}`
    : null;

  const omitted = !input.initialBankName?.trim() && !input.initialBankAccount?.trim() &&
    !input.createOpeningEntry && !input.initialBankBalance;
  const accounts =
    input.replaceBaseCatalog && input.catalogPreset === 'CUSTOM'
      ? []
      : getSeedAccountsForPreset(input.catalogPreset ?? 'SAT_STANDARD')
        .filter(base => !omitted || !base.isAffectable || !isBankAccount(base))
        .map((base) => ({
          id: `${companyId}_${base.code}`,
          company_id: companyId,
          code: base.code,
          name: base.code === '102-01-001' && bankName ? bankName : base.name,
          parent_code: base.parentCode ?? null,
          type: base.type,
          nature: base.nature,
          level: base.level,
          is_affectable: base.isAffectable,
          sat_group_code: base.satGroupCode,
          currency: base.currency,
          initial_balance: 0.0
        }));

  const polizas: Array<Record<string, unknown>> = [];
  const movements: Array<Record<string, unknown>> = [];
  const bankBalance = Number(input.initialBankBalance || 0);

  if (input.createOpeningEntry && bankBalance > 0) {
    const codes = new Set(accounts.map((a) => String(a.code)));
    if (!codes.has('102-01-001') || !codes.has('301-01-001')) {
      throw new Error(
        'No se puede crear la póliza de apertura porque faltan las cuentas base 102-01-001 o 301-01-001.'
      );
    }
    const polizaId = `pol_${companyId}_apertura`;
    const fecha = `${currentYear}-${String(Math.min(12, currentPeriod)).padStart(2, '0')}-01`;
    const now = new Date().toISOString();

    polizas.push({
      id: polizaId,
      company_id: companyId,
      tipo: 'DIARIO',
      folio: 1,
      fecha,
      ejercicio: currentYear,
      periodo: currentPeriod,
      concepto: `Asiento de Apertura - Saldo Inicial en Bancos (${input.initialBankName || 'Bancos'}) y Capital Social`,
      cfdi_uuid: null,
      origin: 'MANUAL',
      created_at: now
    });

    movements.push(
      {
        id: `mov_${polizaId}_1`,
        poliza_id: polizaId,
        account_id: `${companyId}_102-01-001`,
        account_code: '102-01-001',
        account_name: bankName || 'Bancos Nacionales Moneda Nacional',
        referencia: 'APERTURA',
        concepto: `Apertura cuenta bancaria ${input.initialBankName || 'Bancos'}`,
        cargo: bankBalance,
        abono: 0
      },
      {
        id: `mov_${polizaId}_2`,
        poliza_id: polizaId,
        account_id: `${companyId}_301-01-001`,
        account_code: '301-01-001',
        account_name: 'Capital Fijo',
        referencia: 'APERTURA',
        concepto: 'Aportación de Capital Social Inicial',
        cargo: 0,
        abono: bankBalance
      }
    );
  }

  return { accounts, polizas, movements };
}
