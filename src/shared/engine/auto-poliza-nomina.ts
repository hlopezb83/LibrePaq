import type { Account, CfdiDocument, PolizaType } from '../types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { extractNominaTipoRegimen } from '../cfdi-xml-complements';
import { assertAccountingInvariant } from './invariants-and-math';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import { extractNominaPayrollSplits } from './auto-poliza-nomina-splits';
import { resolveEmployeeReceivableAccount } from './auto-poliza-helpers';
import { makeDraft, toMxnCents } from './auto-poliza-movement';

/** Cuenta por código exacto o agrupador SAT mayor; sin fallback genérico (P0-16/P0-18). */
function resolveNominaAccount(
  accounts: readonly Account[],
  code: string,
  satMajor: string,
  label: string
): Account {
  const found =
    accounts.find((a) => a.isAffectable && a.code === code) ??
    accounts.find((a) => a.isAffectable && (a.satGroupCode || '').startsWith(satMajor)) ??
    accounts.find((a) => a.isAffectable && a.code.startsWith(`${satMajor}-`));
  assertAccountingInvariant(
    found !== undefined,
    'ACCOUNT_NOT_FOUND',
    `No se encontró la cuenta ${code} (${label}) requerida para la póliza de nómina.`
  );
  return found;
}
const ASIMILADOS_TIPO_REGIMEN = new Set(['05', '06', '07', '08', '09', '10', '11']);

export function buildPayrollNominaMovements(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  overrides?: AutoPolizaOverrides
): { polizaType: PolizaType; polizaConcept: string; movements: AutoPolizaMovementDraft[] } {
  assertAccountingInvariant(
    cfdi.direction !== 'RECIBIDO',
    'CFDI_NOMINA_RECIBIDO',
    'Los CFDI de Nómina recibidos (direction RECIBIDO) no generan póliza de nómina patronal.'
  );
  const ref = `${cfdi.serie}-${cfdi.folio}`;
  const opOverride = overrides?.operationAccountCode ?? overrides?.expenseOrIncomeAccountId;
  const counterOverride = overrides?.counterAccountCode ?? overrides?.bankOrCounterpartyAccountId;

  const accSueldos = resolveFiscalAccount(accounts, 'SUELDOS_Y_SALARIOS', opOverride);
  const accBancos = resolveFiscalAccount(accounts, 'BANCO_SECUNDARIO', counterOverride);
  const isAsimilados = ASIMILADOS_TIPO_REGIMEN.has(extractNominaTipoRegimen(cfdi.xmlRaw));
  const accIsrRetPorPagar = resolveFiscalAccount(
    accounts,
    isAsimilados ? 'ISR_RETENIDO_ASIMILADOS' : 'ISR_RETENIDO_POR_PAGAR'
  );

  const subtotalCents = toMxnCents(cfdi.subtotal, cfdi);
  const rawOtrosPagos = extractNominaOtrosPagos(cfdi.xmlRaw);
  const otrosPagosCents = Math.min(subtotalCents, toMxnCents(rawOtrosPagos, cfdi));
  const nomSplits = extractNominaPayrollSplits(cfdi.xmlRaw);
  const subsidioCents = nomSplits.hasOtroPagoTags
    ? Math.min(otrosPagosCents, nomSplits.subsidioCents)
    : otrosPagosCents;
  const isrReintegroCents = Math.min(otrosPagosCents - subsidioCents, nomSplits.isrReintegroCents);
  const viaticosCents = Math.min(
    otrosPagosCents - subsidioCents - isrReintegroCents,
    nomSplits.viaticosCents
  );
  const nonSubsidioOtrosCents = Math.max(
    0,
    otrosPagosCents - subsidioCents - isrReintegroCents - viaticosCents
  );
  const sueldosGravadosCents = Math.max(
    0,
    subtotalCents - subsidioCents - isrReintegroCents - viaticosCents
  );

  const isrCents = toMxnCents(cfdi.isrRetenido, cfdi);
  const imssDescuentoCents = toMxnCents(cfdi.descuento, cfdi);
  const totalCents = toMxnCents(cfdi.total, cfdi);

  const cargosTotal = sueldosGravadosCents + subsidioCents + isrReintegroCents + viaticosCents;
  const abonosTotal = isrCents + imssDescuentoCents + totalCents;
  const diffCents = abonosTotal - cargosTotal;
  const isExcessDeductionsZeroTotal = totalCents === 0 && diffCents > 5;
  const excessDeductionsCents = isExcessDeductionsZeroTotal ? diffCents : 0;
  if (!isExcessDeductionsZeroTotal) {
    assertAccountingInvariant(
      Math.abs(diffCents) <= 5 && sueldosGravadosCents + diffCents >= 0,
      'UNBALANCED_NOMINA_CFDI',
      `El CFDI de Nómina ${ref} presenta un descuadre de ${Math.abs(diffCents)} centavos (máximo permitido: 5 centavos en Sueldos y Salarios).`
    );
  }
  const adjustedSueldosGravadosCents = isExcessDeductionsZeroTotal
    ? sueldosGravadosCents
    : sueldosGravadosCents + diffCents;

  const movements: AutoPolizaMovementDraft[] = [];
  if (adjustedSueldosGravadosCents > 0) {
    const sueldoDirectoCents = Math.max(0, adjustedSueldosGravadosCents - nonSubsidioOtrosCents);
    const effNonSubsidioOtrosCents = Math.max(0, adjustedSueldosGravadosCents - sueldoDirectoCents);
    if (sueldoDirectoCents > 0) {
      movements.push(makeDraft(accSueldos, ref, sueldoDirectoCents, 0, cfdi.conceptoPrincipal));
    }
    if (effNonSubsidioOtrosCents > 0) {
      movements.push(
        makeDraft(accSueldos, ref, effNonSubsidioOtrosCents, 0, `Otros pagos gravados/no subsidio Nómina ${ref}`)
      );
    }
  }
  if (subsidioCents > 0) {
    const accSubsidio = resolveFiscalAccount(accounts, 'SUBSIDIO_EMPLEO_POR_APLICAR');
    movements.push(
      makeDraft(accSubsidio, ref, subsidioCents, 0, `Subsidio al Empleo Nómina ${ref}`)
    );
  }
  if (isrReintegroCents > 0) {
    movements.push(
      makeDraft(accIsrRetPorPagar, ref, isrReintegroCents, 0, `Reintegro/compensación ISR Nómina ${ref}`)
    );
  }
  if (viaticosCents > 0) {
    const accViaticos = resolveNominaAccount(accounts, '107-01-001', '107', 'Viáticos / Deudores diversos');
    movements.push(makeDraft(accViaticos, ref, viaticosCents, 0, `Viáticos Nómina ${ref}`));
  }
  if (isrCents > 0) {
    movements.push(
      makeDraft(accIsrRetPorPagar, ref, 0, isrCents, `Retenciones ISR Nómina ${ref}`)
    );
  }
  if (imssDescuentoCents > 0) {
    const accOtrasRet = resolveFiscalAccount(accounts, 'OTRAS_CUENTAS_POR_PAGAR');
    const hasSplit =
      nomSplits.hasDeduccionTags &&
      (nomSplits.otherNonIsrDeduccionesCents > 0 ||
        nomSplits.deduccion211Cents > 0 ||
        nomSplits.deduccion107Cents > 0);
    if (hasSplit) {
      const imssPart = Math.min(imssDescuentoCents, nomSplits.imssObreroCents);
      const ded211 = Math.min(imssDescuentoCents - imssPart, nomSplits.deduccion211Cents);
      const ded107 = Math.min(imssDescuentoCents - imssPart - ded211, nomSplits.deduccion107Cents);
      const otherPart = Math.max(0, imssDescuentoCents - imssPart - ded211 - ded107);
      if (imssPart > 0) {
        movements.push(makeDraft(accOtrasRet, ref, 0, imssPart, `Cuotas Obreras IMSS ${ref}`));
      }
      if (ded211 > 0) {
        const acc211 = resolveNominaAccount(accounts, '211-01-001', '211', 'Deducciones por pagar');
        movements.push(makeDraft(acc211, ref, 0, ded211, `Deducciones nómina por pagar ${ref}`));
      }
      if (ded107 > 0) {
        const acc107 = resolveNominaAccount(accounts, '107-01-001', '107', 'Deudores diversos');
        movements.push(makeDraft(acc107, ref, 0, ded107, `Descuento a deudores/empleado nómina ${ref}`));
      }
      if (otherPart > 0) {
        const accOtherDed =
          accounts.find((a) => a.isAffectable && (a.code === '205-01-001' || a.code.startsWith('205-'))) ??
          accOtrasRet;
        movements.push(makeDraft(accOtherDed, ref, 0, otherPart, `Otras deducciones nómina ${ref}`));
      }
    } else {
      movements.push(
        makeDraft(accOtrasRet, ref, 0, imssDescuentoCents, `Cuotas Obreras IMSS / Descuentos ${ref}`)
      );
    }
  }
  const employeeReceivableCents = totalCents < 0 ? Math.abs(totalCents) : excessDeductionsCents;
  if (employeeReceivableCents > 0) {
    const accDeudores = resolveEmployeeReceivableAccount(accounts, accBancos);
    movements.push(
      makeDraft(
        accDeudores,
        ref,
        employeeReceivableCents,
        0,
        `Saldo a cargo de empleado / Deudores diversos nómina ${ref} - ${cfdi.receptorNombre}`
      )
    );
  } else if (totalCents > 0) {
    movements.push(
      makeDraft(accBancos, ref, 0, totalCents, `Pago neto nómina ${ref} - ${cfdi.receptorNombre}`)
    );
  }

  return {
    polizaType: overrides?.polizaType ?? 'EGRESO',
    polizaConcept: `Nómina ${ref} - ${cfdi.receptorNombre}`,
    movements
  };
}
