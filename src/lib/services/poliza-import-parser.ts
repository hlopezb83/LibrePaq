import { fromCents, sumCents, toCents } from '../../shared/engine/invariants-and-math';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { Account, PolizaType } from '../../shared/types';
import { parseAnexo24PolizasXmlGroups } from './poliza-anexo24-pl-parser';
import {
  isValidCalendarIsoDate,
  normalizePolizaImportDate,
  normalizePolizaImportTipo,
  parseContpaqiTxtGroups,
  parseDelimitedLine,
  parsePolizaImportPeriodo,
  parseStrictImportAmount,
  parseXlsxToRows,
  type RawImportGroup
} from './poliza-import-formats';

/** Ronda 16 (P2-10): coherencia entre la columna Periodo y la fecha calendario. */
function validatePolizaImportPeriodo(g: RawImportGroup, validDate: boolean): string[] {
  if (g.periodoInvalido) {
    return [`Periodo "${g.periodoInvalido}" inválido (usa 1..13; 13 = Ajuste/Cierre Anual)`];
  }
  if (!validDate || g.periodo === undefined || g.periodo === null) return [];
  const month = Number(g.fecha.slice(5, 7));
  if (g.periodo === 13 && month !== 12) {
    return ['El Periodo 13 (Ajuste/Cierre Anual) solo admite fechas de diciembre'];
  }
  if (g.periodo !== 13 && g.periodo !== month) {
    return [`El Periodo ${g.periodo} no coincide con el mes de la fecha (${month})`];
  }
  return [];
}

export interface ParsedPolizaImportMovement {
  accountCode: string;
  accountId: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cfdiUuid: string | null;
  error?: string;
}

export interface ParsedPolizaImportItem {
  key: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  tipo: PolizaType;
  concepto: string;
  totalCargos: number;
  totalAbonos: number;
  isBalanced: boolean;
  isPeriodLocked: boolean;
  hasAccountError: boolean;
  canImport: boolean;
  errors: string[];
  warnings: string[];
  movements: ParsedPolizaImportMovement[];
}

export interface PolizaImportPreview {
  polizas: ParsedPolizaImportItem[];
  validCount: number;
  lockedCount: number;
  unbalancedCount: number;
  accountErrorCount: number;
  globalErrors: string[];
  globalWarnings: string[];
}

function findPrioritizedCol(
  headers: readonly string[],
  patterns: readonly string[],
  excludePatterns: readonly string[] = []
): number {
  for (const p of patterns) {
    const idx = headers.findIndex(
      (h) => h.includes(p) && !excludePatterns.some((ex) => h.includes(ex))
    );
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseTabularGroups(tableRows: string[][], globalErrors: string[]): RawImportGroup[] {
  const headers = tableRows[0]!.map((h) =>
    h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
  const iFecha = findPrioritizedCol(headers, ['fecha']);
  const iTipo = findPrioritizedCol(headers, ['tipo']);
  const iGrupo = findPrioritizedCol(headers, ['folio', 'poliza', 'grupo'], ['concepto']);
  const iConceptoPol = findPrioritizedCol(
    headers,
    ['concepto poliza', 'concepto general', 'concepto_poliza', 'concepto'],
    ['concepto partida', 'concepto_partida', 'concepto mov', 'concepto_mov']
  );
  const iCuenta = findPrioritizedCol(headers, ['cuenta', 'codigo']);
  const iRef = findPrioritizedCol(headers, ['ref']);
  const iConceptoMov = findPrioritizedCol(headers, [
    'concepto partida',
    'concepto_partida',
    'concepto mov',
    'concepto_mov',
    'descripcion',
    'detalle'
  ]);
  const iCargo = findPrioritizedCol(headers, ['cargo', 'debe']);
  const iAbono = findPrioritizedCol(headers, ['abono', 'haber']);
  const iUuid = findPrioritizedCol(headers, ['uuid']);
  const iPeriodo = findPrioritizedCol(headers, ['periodo', 'mes contable']);

  if (iFecha < 0 || iCuenta < 0 || iCargo < 0 || iAbono < 0) {
    globalErrors.push('Faltan columnas requeridas (Fecha, Cuenta, Cargo, Abono).');
    return [];
  }

  const groupMap = new Map<string, RawImportGroup>();
  const folioDatesSeen = new Map<string, { fecha: string; firstKey: string }>();
  let lastGroupKey = '';

  for (let r = 1; r < tableRows.length; r += 1) {
    const cols = tableRows[r]!;
    const fecha = normalizePolizaImportDate(cols[iFecha] || '');
    const tipo = normalizePolizaImportTipo(iTipo >= 0 ? (cols[iTipo] || 'DIARIO') : 'DIARIO');
    const grupo = iGrupo >= 0 ? (cols[iGrupo] || '').trim() : '';
    const rowConceptoPol = iConceptoPol >= 0 ? (cols[iConceptoPol] || '').trim() : '';
    const concepto = rowConceptoPol || `Póliza importada ${fecha}`;
    const rawPeriodo = iPeriodo >= 0 ? (cols[iPeriodo] || '') : '';
    const periodo = parsePolizaImportPeriodo(rawPeriodo);
    const periodoKey = periodo === 13 ? '__P13' : '';
    const key = `${fecha}${periodoKey}__${tipo}__${grupo || concepto}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        key,
        fecha,
        tipo,
        folio: grupo || undefined,
        concepto,
        periodo: periodo ?? undefined,
        periodoInvalido: periodo === null ? rawPeriodo.trim() : undefined,
        warnings: [],
        rows: []
      };
      groupMap.set(key, grp);
      if (grupo) {
        const folioKey = `${tipo}${periodoKey}__${grupo}`;
        const prev = folioDatesSeen.get(folioKey);
        if (prev && prev.fecha !== fecha) {
          const msg = `Folio duplicado "${grupo}" (${tipo}) en fechas distintas (${prev.fecha} y ${fecha}).`;
          grp.warnings.push(msg);
          const firstGrp = groupMap.get(prev.firstKey);
          if (firstGrp && !firstGrp.warnings.includes(msg)) firstGrp.warnings.push(msg);
        } else if (!prev) {
          folioDatesSeen.set(folioKey, { fecha, firstKey: key });
        }
      }
    } else {
      if (rowConceptoPol && grp.concepto && rowConceptoPol !== grp.concepto) {
        const msg = `Fusión de partidas bajo folio "${grupo || key}" con conceptos distintos ("${grp.concepto}" / "${rowConceptoPol}").`;
        if (!grp.warnings.includes(msg)) grp.warnings.push(msg);
      }
      if (lastGroupKey && lastGroupKey !== key) {
        const msg = `Partidas no contiguas fusionadas en la póliza "${grupo || grp.concepto}" (${fecha}).`;
        if (!grp.warnings.includes(msg)) grp.warnings.push(msg);
      }
    }
    lastGroupKey = key;

    const cargo = parseStrictImportAmount(cols[iCargo]);
    const abono = parseStrictImportAmount(cols[iAbono]);
    grp.rows.push({
      code: cols[iCuenta] || '',
      ref: iRef >= 0 ? (cols[iRef] || '') : '',
      concepto: (iConceptoMov >= 0 ? cols[iConceptoMov] : '') || grp.concepto,
      cargo,
      abono,
      uuid: iUuid >= 0 && cols[iUuid] ? cols[iUuid]!.toUpperCase() : null
    });
  }
  return Array.from(groupMap.values());
}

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
