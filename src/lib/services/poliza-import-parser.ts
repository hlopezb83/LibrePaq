import { fromCents, sumCents, toCents } from '../../shared/engine/invariants-and-math';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { Account } from '../../shared/types';
import { parseAnexo24PolizasXmlGroups } from './poliza-anexo24-pl-parser';
import { isValidCalendarIsoDate, parseContpaqiTxtGroups, parseDelimitedLine, parseXlsxToRows, type RawImportGroup } from './poliza-import-formats';
import { parseTabularGroups } from './poliza-import-columnas';
import { validatePolizaImportPeriodo, type ParsedPolizaImportMovement, type ParsedPolizaImportItem, type PolizaImportPreview } from './poliza-import-contratos';
export { type ParsedPolizaImportMovement, type ParsedPolizaImportItem, type PolizaImportPreview } from './poliza-import-contratos';

export function buildPolizaImportPreview(params: {
  fileName: string;
  textContent?: string;
  arrayBuffer?: ArrayBuffer;
  affectableAccounts: readonly Account[];
  lockedPeriods: ReadonlySet<string>;
}): PolizaImportPreview {
  const { fileName, textContent = '', arrayBuffer, affectableAccounts, lockedPeriods } = params;
  const lower = fileName.toLowerCase();
  const accByCode = new Map(affectableAccounts.map((a) => [a.code.trim(), a]));
  const accCompactMap = new Map(
    affectableAccounts.map((a) => [a.code.replace(/[^A-Z0-9]/gi, '').toUpperCase(), a])
  );

  const resolveAcc = (rawCode: string): Account | undefined => {
    const clean = rawCode.trim();
    return accByCode.get(clean) ?? accCompactMap.get(clean.replace(/[^A-Z0-9]/gi, '').toUpperCase());
  };

  let rawGroups: RawImportGroup[] = [];
  const globalErrors: string[] = [];
  let tableRows: string[][] = [];

  if (lower.endsWith('.xlsx') && arrayBuffer) {
    try {
      tableRows = parseXlsxToRows(arrayBuffer);
    } catch (e) {
      globalErrors.push(e instanceof Error ? e.message : 'No se pudo leer el archivo .xlsx');
    }
  } else if (
    lower.endsWith('.xml') ||
    textContent.includes('<PLZ:Polizas') ||
    textContent.includes('<Polizas')
  ) {
    rawGroups = parseAnexo24PolizasXmlGroups(textContent, globalErrors);
  } else {
    const cleanText = textContent.replace(/^\uFEFF/, '');
    const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const looksLikeContpaqiPm =
      lines.some((l) => /^P(?:\t|\s{2,})/i.test(l.trim())) &&
      lines.some((l) => /^M(?:\t|\s{2,})/i.test(l.trim()));
    if (looksLikeContpaqiPm) {
      rawGroups = parseContpaqiTxtGroups(lines);
    } else if (lines.length > 0) {
      const sep = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(';') ? ';' : ',';
      tableRows = lines.map((l) => parseDelimitedLine(l, sep));
    }
  }

  if (rawGroups.length === 0 && tableRows.length > 1) {
    rawGroups = parseTabularGroups(tableRows, globalErrors);
  }

  const polizas: ParsedPolizaImportItem[] = rawGroups.map((g) => {
    const validDate = isValidCalendarIsoDate(g.fecha);
    const resolvedPeriod = validDate
      ? resolvePolizaYearPeriod(g.fecha, g.periodo ?? null)
      : { ejercicio: 0, periodo: 0 };
    const periodoErrors = validatePolizaImportPeriodo(g, validDate);
    const isPeriodLocked =
      resolvedPeriod.ejercicio > 0 &&
      lockedPeriods.has(`${resolvedPeriod.ejercicio}:${resolvedPeriod.periodo}`);

    let hasAccountError = false;
    let hasInvalidAmount = false;
    let hasNegativeAmount = false;
    let hasSimultaneousSide = false;

    const movements: ParsedPolizaImportMovement[] = g.rows.map((r) => {
      const acc = resolveAcc(r.code);
      const rowErrors: string[] = [];
      if (!acc) {
        hasAccountError = true;
        rowErrors.push(`Cuenta "${r.code}" no existe o no es afectable`);
      }
      if (!Number.isFinite(r.cargo) || !Number.isFinite(r.abono)) {
        hasInvalidAmount = true;
        rowErrors.push('Importe numérico inválido');
      } else if (r.cargo < 0 || r.abono < 0) {
        hasNegativeAmount = true;
        rowErrors.push('Importe negativo no permitido (>= 0)');
      }
      if (Number.isFinite(r.cargo) && Number.isFinite(r.abono) && toCents(r.cargo) > 0 && toCents(r.abono) > 0) {
        hasSimultaneousSide = true;
        rowErrors.push('No puede tener Cargo y Abono simultáneos');
      }
      return {
        accountCode: acc?.code || r.code,
        accountId: acc?.id || '',
        accountName: acc?.name || 'Cuenta no encontrada / no afectable',
        referencia: r.ref,
        concepto: r.concepto,
        cargo: Number.isFinite(r.cargo) ? fromCents(toCents(r.cargo)) : 0,
        abono: Number.isFinite(r.abono) ? fromCents(toCents(r.abono)) : 0,
        cfdiUuid: r.uuid,
        error: rowErrors.length > 0 ? rowErrors.join('; ') : undefined
      };
    });

    const totalCargosCents = sumCents(movements.map((m) => m.cargo));
    const totalAbonosCents = sumCents(movements.map((m) => m.abono));
    const isBalanced = totalCargosCents === totalAbonosCents && totalCargosCents > 0;
    const errors: string[] = [];
    if (!validDate) errors.push('Fecha inválida (usa fecha calendario real YYYY-MM-DD)');
    errors.push(...periodoErrors);
    if (isPeriodLocked) {
      errors.push(`Periodo ${resolvedPeriod.ejercicio}-P${String(resolvedPeriod.periodo).padStart(2, '0')} bloqueado`);
    }
    if (movements.length < 2) errors.push('Mínimo 2 partidas por póliza (partida doble)');
    if (hasInvalidAmount) errors.push('Contiene importes numéricos inválidos');
    if (hasNegativeAmount) errors.push('Contiene montos negativos (< 0)');
    if (hasSimultaneousSide) errors.push('Partida con Cargo y Abono simultáneos');
    if (!isBalanced) errors.push('No cumple partida doble (Debe ≠ Haber o en $0.00)');
    if (hasAccountError) errors.push('Contiene cuentas inválidas o no afectables');

    return {
      key: g.key,
      fecha: g.fecha,
      ejercicio: resolvedPeriod.ejercicio,
      periodo: resolvedPeriod.periodo,
      tipo: g.tipo,
      concepto: g.concepto,
      totalCargos: fromCents(totalCargosCents),
      totalAbonos: fromCents(totalAbonosCents),
      isBalanced,
      isPeriodLocked,
      hasAccountError,
      canImport: errors.length === 0,
      errors,
      warnings: g.warnings,
      movements
    };
  });

  const globalWarnings = Array.from(new Set(polizas.flatMap((p) => p.warnings)));
  return {
    polizas,
    validCount: polizas.filter((p) => p.canImport).length,
    lockedCount: polizas.filter((p) => p.isPeriodLocked).length,
    unbalancedCount: polizas.filter((p) => !p.isBalanced).length,
    accountErrorCount: polizas.filter((p) => p.hasAccountError).length,
    globalErrors,
    globalWarnings
  };
}
