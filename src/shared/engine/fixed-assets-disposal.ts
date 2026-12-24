import { bankChoiceRequired, selectableBank } from './add-posting-bank-choice';
import { isBankAccount } from '../bank-registry';
import type { Account, CustomInpcEntry, FixedAssetRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import { calculateInpcFactor, getInpcMedioPeriodo } from '../sat-inpc-catalog';
import { assertAccountingInvariant, fromCents, sumCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft, type AutoPolizaPlan } from './auto-poliza.engine';

export type CustomInpcLike = Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>;
export type BajaIvaRatePct = 16 | 8 | 0 | 'EXENTO';

const LISR_ART36_AUTO_COMBUSTION_CAP_CENTS = 17_500_000;
const LISR_ART36_AUTO_ELECTRICO_CAP_CENTS = 25_000_000;

const CATEGORY_ASSET_CODE: Record<string, string> = {
  EDIFICIOS_5: '152-01-001',
  MAQUINARIA_10: '153-01-001',
  TRANSPORTE_25: '154-01-001',
  EQUIPO_TRANSPORTE_25: '154-01-001',
  MOBILIARIO_10: '155-01-001',
  COMPUTO_30: '156-01-001'
};

export function resolveFiscalDepreciableMoiCents(asset: FixedAssetRecord, moiCents: number): number {
  if (asset.categoria !== 'TRANSPORTE_25') return moiCents;
  const capType = (asset.vehicleCapType ?? '').trim().toUpperCase();
  if (capType === 'CARGA_EXENTO' || capType === 'NONE') return moiCents;
  if (capType === 'AUTO_ELECTRICO' || capType === 'ELECTRICO') {
    return Math.min(moiCents, LISR_ART36_AUTO_ELECTRICO_CAP_CENTS);
  }
  if (capType === 'AUTO_COMBUSTION' || capType === 'COMBUSTION') {
    return Math.min(moiCents, LISR_ART36_AUTO_COMBUSTION_CAP_CENTS);
  }
  const nameLower = asset.nombre.toLowerCase();
  if (nameLower.includes('camión') || nameLower.includes('camion') || nameLower.includes('tracto') || nameLower.includes('montacarga') || nameLower.includes('reparto')) {
    return moiCents;
  }
  const isElectricOrHybrid =
    nameLower.includes('eléctric') || nameLower.includes('electric') || nameLower.includes('híbrid') ||
    nameLower.includes('hibrid') || nameLower.includes('phev') || /\bev\b/i.test(nameLower);
  return Math.min(moiCents, isElectricOrHybrid ? LISR_ART36_AUTO_ELECTRICO_CAP_CENTS : LISR_ART36_AUTO_COMBUSTION_CAP_CENTS);
}

export interface FixedAssetDisposalSummary {
  depAcumuladaContable: number;
  valorNetoContable: number;
  utilidadOPerdidaContable: number;
  fiscalMoiTope: number;
  saldoPendienteFiscal: number;
  factorActualizacionBaja: number;
  costoFiscalActualizado: number;
  gananciaOPerdidaFiscal: number;
}

/**
 * Art. 31 LISR (actualización en enajenación): INPC del último mes de la primera mitad
 * del periodo de uso completo en el ejercicio previo a la baja.
 * Inicio = mes siguiente al de adquisición si se adquirió en el mismo ejercicio; si no, enero.
 */
export function resolveDisposalMedioMonth(fechaAdquisicion: string | undefined, bajaYear: number, bajaMonth: number): number {
  const safeBaja = Math.min(12, Math.max(1, bajaMonth));
  const acq = fechaAdquisicion ? parseCalendarDate(fechaAdquisicion, bajaYear, 1) : null;
  const startM = acq && acq.year === bajaYear ? acq.month + 1 : 1;
  const lastUsedMonth = safeBaja - 1;
  const usedMonths = Math.max(0, lastUsedMonth - startM + 1);
  if (usedMonths === 0) return safeBaja;
  return Math.min(lastUsedMonth, Math.max(startM, startM - 1 + Math.floor(usedMonths / 2)));
}

export function computeFixedAssetDisposalSummary(
  asset: FixedAssetRecord,
  fechaBaja: string,
  precioVenta: number,
  inpcEnajenacion?: number,
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): FixedAssetDisposalSummary {
  const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
  const annualRate = Math.max(0, Math.min(100, asset.tasaAnualPct)) / 100;
  const priorMonths = Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
  const depAcumCents = priorMonths > 0 ? Math.min(moiCents, Math.round((moiCents * annualRate * priorMonths) / 12)) : 0;
  const valorNetoCents = Math.max(0, moiCents - depAcumCents);
  const saleCents = Math.max(0, toCents(precioVenta));

  const fiscalMoiCents = resolveFiscalDepreciableMoiCents(asset, moiCents);
  const depFiscalCents = priorMonths > 0 ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * priorMonths) / 12)) : 0;
  const saldoFiscalCents = Math.max(0, fiscalMoiCents - depFiscalCents);
  const bajaDate = parseCalendarDate(fechaBaja);
  const medioMonth = resolveDisposalMedioMonth(asset.fechaAdquisicion, bajaDate.year, bajaDate.month);
  const inpcBaja =
    inpcEnajenacion && inpcEnajenacion > 0
      ? inpcEnajenacion
      : getInpcMedioPeriodo(bajaDate.year, medioMonth, customInpcEntries);
  const factor = calculateInpcFactor(asset.inpcAdquisicion > 0 ? asset.inpcAdquisicion : 1, inpcBaja);
  const costoFiscalActCents = Math.round(saldoFiscalCents * factor);

  return {
    depAcumuladaContable: fromCents(depAcumCents),
    valorNetoContable: fromCents(valorNetoCents),
    utilidadOPerdidaContable: fromCents(saleCents - valorNetoCents),
    fiscalMoiTope: fromCents(fiscalMoiCents),
    saldoPendienteFiscal: fromCents(saldoFiscalCents),
    factorActualizacionBaja: factor,
    costoFiscalActualizado: fromCents(costoFiscalActCents),
    gananciaOPerdidaFiscal: fromCents(saleCents - costoFiscalActCents)
  };
}

function resolveFixedAssetAccount(affectable: readonly Account[], asset: FixedAssetRecord): Account {
  const catCode = CATEGORY_ASSET_CODE[asset.categoria] ?? '156-01-001';
  const prefix = `${(asset.cuentaActivoCode || catCode).slice(0, 3)}-`;
  const found =
    affectable.find((a) => a.code === asset.cuentaActivoCode) ??
    affectable.find((a) => a.code === catCode) ??
    affectable.find((a) => a.code.startsWith(prefix)) ??
    affectable.find((a) => a.type === 'ACTIVO' && /^15\d/.test(a.code));
  assertAccountingInvariant(
    found !== undefined,
    'MISSING_FIXED_ASSET_ACCOUNT',
    `No se encontró una cuenta de Activo Fijo válida (15x, ej. ${asset.cuentaActivoCode || catCode}) para contabilizar la baja de ${asset.codigo}.`
  );
  return found;
}

export function disposalAccount(a: Account, company: string, day: string) {
  return a.companyId === company && a.isAffectable && a.currency === 'MXN' &&
    (isBankAccount(a) ? selectableBank(a, day) : /^107[.-]/.test(a.code));
}

export function buildFixedAssetDisposalPolizaPlan(params: {
  asset: FixedAssetRecord;
  accounts: readonly Account[];
  fechaBaja: string;
  precioVenta: number;
  cuentaCobroCode?: string;
  inpcEnajenacion?: number;
  customInpcEntries?: ReadonlyArray<CustomInpcLike>;
  ivaRatePct?: BajaIvaRatePct;
}): AutoPolizaPlan & { summary: FixedAssetDisposalSummary; ivaTrasladado: number; totalCobro: number } {
  const { asset, accounts, fechaBaja, precioVenta, cuentaCobroCode, inpcEnajenacion, customInpcEntries, ivaRatePct = 16 } = params;
  assertAccountingInvariant(accounts.length > 0, 'EMPTY_ACCOUNTS', 'El catálogo de cuentas está vacío.');
  const summary = computeFixedAssetDisposalSummary(asset, fechaBaja, precioVenta, inpcEnajenacion, customInpcEntries);
  const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
  const depAcumCents = toCents(summary.depAcumuladaContable);
  const saleCents = Math.max(0, toCents(precioVenta));
  const ivaCents =
    saleCents > 0 && (ivaRatePct === 16 || ivaRatePct === 8)
      ? Math.round(saleCents * (ivaRatePct / 100))
      : 0;
  const cobroCents = saleCents + ivaCents;
  const diffCents = toCents(summary.utilidadOPerdidaContable);

  const affectable = accounts.filter((a) => a.isAffectable);
  const accActivo = resolveFixedAssetAccount(affectable, asset);
  const accDepAcum = resolveFiscalAccount(accounts, 'DEPRECIACION_ACUMULADA', asset.cuentaDepAcumCode);
  const accIva = ivaCents > 0 ? resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO') : null;
  const accPerdida = affectable.find((a) => a.code.startsWith('601') && a.name.toLowerCase().includes('perdida'))
    ?? affectable.find((a) => a.code === '701-01-001') ?? resolveFiscalAccount(accounts, 'GASTO_DEPRECIACION');
  const accUtilidad = affectable.find((a) => a.code.startsWith('40') && a.name.toLowerCase().includes('utilidad'))
    ?? affectable.find((a) => a.code === '702-01-001') ?? resolveFiscalAccount(accounts, 'INGRESOS_TASA_16');

  const ref = `BAJA-${asset.codigo}`;
  const movements: AutoPolizaMovementDraft[] = [];
  if (cobroCents > 0) {
    const choice = affectable.find(a => a.code === cuentaCobroCode);
    const strict = bankChoiceRequired(accounts);
    const accCobro = strict ? choice : choice ?? resolveFiscalAccount(accounts, 'BANCO_PRINCIPAL');
    assertAccountingInvariant(!!accCobro && (!strict || !!disposalAccount(accCobro, asset.companyId, fechaBaja)),
      'BANK_ACCOUNT_REQUIRED', 'Selecciona un banco vigente o un deudor en pesos para la enajenación.');
    movements.push({ accountId: accCobro.id, accountCode: accCobro.code, accountName: accCobro.name, referencia: ref, cargo: fromCents(cobroCents), abono: 0, concepto: `Enajenación activo ${asset.codigo} (${asset.nombre})` });
  }
  if (depAcumCents > 0) {
    movements.push({ accountId: accDepAcum.id, accountCode: accDepAcum.code, accountName: accDepAcum.name, referencia: ref, cargo: fromCents(depAcumCents), abono: 0, concepto: `Cancelación dep. acumulada ${asset.codigo}` });
  }
  if (diffCents < 0) {
    movements.push({ accountId: accPerdida.id, accountCode: accPerdida.code, accountName: accPerdida.name, referencia: ref, cargo: fromCents(Math.abs(diffCents)), abono: 0, concepto: `Pérdida contable por baja/enajenación ${asset.codigo}` });
  }
  movements.push({ accountId: accActivo.id, accountCode: accActivo.code, accountName: accActivo.name, referencia: ref, cargo: 0, abono: fromCents(moiCents), concepto: `Baja de MOI activo ${asset.codigo}` });
  if (diffCents > 0) {
    movements.push({ accountId: accUtilidad.id, accountCode: accUtilidad.code, accountName: accUtilidad.name, referencia: ref, cargo: 0, abono: fromCents(diffCents), concepto: `Utilidad contable en venta de activo ${asset.codigo}` });
  }
  if (ivaCents > 0 && accIva) {
    movements.push({ accountId: accIva.id, accountCode: accIva.code, accountName: accIva.name, referencia: ref, cargo: 0, abono: fromCents(ivaCents), concepto: `IVA trasladado enajenación activo ${asset.codigo}` });
  }
  const totalCargoCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonoCents = sumCents(movements.map((m) => m.abono));
  return {
    polizaType: saleCents > 0 ? 'INGRESO' : 'DIARIO',
    polizaConcept: `Baja / Enajenación de Activo Fijo ${asset.codigo} (${asset.nombre})`,
    movements,
    totalCargo: fromCents(totalCargoCents),
    totalAbono: fromCents(totalAbonoCents),
    isBalanced: totalCargoCents > 0 && totalCargoCents === totalAbonoCents,
    summary,
    ivaTrasladado: fromCents(ivaCents),
    totalCobro: fromCents(cobroCents)
  };
}
