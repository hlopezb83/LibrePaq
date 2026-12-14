import type { DiotTipoOperacion } from '../types/fiscal-annual.types';
import { computePago20BasesWithoutBreakdown, resolveDrPaidMxnForDiot, type DiotInheritedPago } from './diot-pago-amounts';
import { writeNonCreditableCols } from './diot-non-creditable.helper';
import { validateDiotBatchLines, type DiotBatchValidationWarning } from './diot-validation';
import { summarizeDiotPaidBasesCents, type DiotPaidBasesSummaryCents } from './diot-summary.helper';
import { roundArt20Cff } from './sat-dyp-formatter';
export { resolveDiotDocAmounts } from './diot-amounts';

export type DiotTipoTercero = '04' | '05' | '15';

export type { DiotTipoOperacion, DiotInheritedPago, DiotBatchValidationWarning, DiotPaidBasesSummaryCents };

export { computePago20BasesWithoutBreakdown, resolveDrPaidMxnForDiot, validateDiotBatchLines, summarizeDiotPaidBasesCents };

/** RFC genérico nacional que SAT exige en el Campo 3 para el tercero global (tipo 15, operación 87). */
export const DIOT_GLOBAL_RFC = 'XAXX010101000';

export const VALID_DIOT_OPERACIONES: ReadonlySet<DiotTipoOperacion> = new Set([
  '02', '03', '06', '07', '08', '85', '87'
]);

export function normalizeDiotTipoOperacion(
  raw: string | null | undefined,
  tipoTercero: DiotTipoTercero
): DiotTipoOperacion {
  if (tipoTercero === '15') return '87';
  const clean = (raw || '').trim();
  if (clean === '87') return '85';
  return VALID_DIOT_OPERACIONES.has(clean as DiotTipoOperacion) ? (clean as DiotTipoOperacion) : '85';
}

export interface DiotTxtRowInput {
  rfc: string; nombre: string; tipoTercero: DiotTipoTercero; tipoOperacion: DiotTipoOperacion;
  actosPagados16: number; actosPagados8?: number; actosPagados0?: number; actosExentos?: number;
  actosNoObjeto?: number; actosNoObjetoExtranjero?: number; iepsPagado?: number;
  ivaAcreditable16: number; ivaAcreditable8?: number; ivaRetenido: number;
  ivaAcreditableImportacionesTangibles?: number;
  ivaAcreditableImportacionesIntangibles?: number;
  /** Porción de cada IVA acreditable sujeta a proporción (Campos 19/21/23/25/27); el resto va íntegro (18/20/22/24/26). */
  ivaAcreditable16Proporcional?: number; ivaAcreditable8Proporcional?: number;
  ivaAcreditableImportacionesTangiblesProporcional?: number;
  ivaAcreditableImportacionesIntangiblesProporcional?: number;
  idFiscal?: string; pais?: string; nacionalidad?: string; jurisdiccionFiscal?: string;
  regionFronteriza?: 'NORTE' | 'SUR';
  ivaNoAcreditable16?: number; ivaNoAcreditable16Prorrata?: number;
  ivaNoAcreditable16NoRequisitos?: number; ivaNoAcreditable16Exento?: number; ivaNoAcreditable16NoObjeto?: number;
  ivaNoAcreditable8?: number; ivaNoAcreditable8Prorrata?: number;
  ivaNoAcreditable8NoRequisitos?: number; ivaNoAcreditable8Exento?: number; ivaNoAcreditable8NoObjeto?: number;
  ivaNoAcreditableImportacionesTangibles?: number; ivaNoAcreditableImportacionesTangiblesProrrata?: number;
  ivaNoAcreditableImportacionesTangiblesNoRequisitos?: number; ivaNoAcreditableImportacionesTangiblesExento?: number; ivaNoAcreditableImportacionesTangiblesNoObjeto?: number;
  ivaNoAcreditableImportacionesIntangibles?: number; ivaNoAcreditableImportacionesIntangiblesProrrata?: number;
  ivaNoAcreditableImportacionesIntangiblesNoRequisitos?: number; ivaNoAcreditableImportacionesIntangiblesExento?: number; ivaNoAcreditableImportacionesIntangiblesNoObjeto?: number;
  importacionesTangibles16?: number; importacionesIntangibles16?: number; importacionesExentas?: number;
  devolucionesMxn?: number; devoluciones8?: number;
  devolucionesImportacionesTangibles?: number; devolucionesImportacionesIntangibles?: number;
  /** Convención SAT DIOT 2025/2026 campo 54: '01' = Sí manifiesta efectos fiscales. */
  manifestacionEfectos?: string;
}

/**
 * Construye una línea del layout batch oficial SAT DIOT 2025/2026:
 * exactamente 54 campos delimitados por `|` (53 pipes por línea, sin pipes externos).
 */
export function buildDiot54BatchLine(row: DiotTxtRowInput): string {
  const cols = new Array<string>(54).fill('');
  const safeStr = (val: string | undefined) => (val || '').replace(/\|/g, ' ').trim();
  const roundAmt = (val: number | undefined) => {
    const rounded = roundArt20Cff(val || 0);
    return rounded > 0 ? String(rounded) : '';
  };

  cols[0] = row.tipoTercero;
  cols[1] = normalizeDiotTipoOperacion(row.tipoOperacion, row.tipoTercero);

  if (row.tipoTercero === '04') {
    cols[2] = safeStr(row.rfc).toUpperCase();
  } else if (row.tipoTercero === '15') {
    cols[2] = DIOT_GLOBAL_RFC;
  } else if (row.tipoTercero === '05') {
    const cleanRfc = safeStr(row.rfc).toUpperCase();
    const idFiscal =
      safeStr(row.idFiscal) ||
      (cleanRfc && cleanRfc !== 'XEXX010101000' && cleanRfc !== 'XAXX010101000' ? cleanRfc : '');
    const pais = safeStr(row.pais).toUpperCase();
    cols[3] = idFiscal;
    cols[4] = safeStr(row.nombre);
    cols[5] = pais;
    cols[6] = pais === 'ZZZ' ? safeStr(row.jurisdiccionFiscal || row.nacionalidad) : '';
  }

  // Campos de IVA acreditable: íntegro (par) y proporcional (impar siguiente).
  const splitAcred = (total: number | undefined, prop: number | undefined): [string, string] => {
    const t = Math.max(0, total || 0);
    const p = Math.min(t, Math.max(0, prop || 0));
    return [roundAmt(t - p), roundAmt(p)];
  };

  if (row.regionFronteriza === 'SUR') {
    cols[9] = roundAmt(row.actosPagados8);
    cols[10] = roundAmt(row.devoluciones8);
    [cols[19], cols[20]] = splitAcred(row.ivaAcreditable8, row.ivaAcreditable8Proporcional);
    writeNonCreditableCols(cols, 31, {
      prorrata: row.ivaNoAcreditable8Prorrata,
      noRequisitos: row.ivaNoAcreditable8NoRequisitos ?? row.ivaNoAcreditable8,
      exento: row.ivaNoAcreditable8Exento,
      noObjeto: row.ivaNoAcreditable8NoObjeto
    }, roundAmt);
  } else {
    cols[7] = roundAmt(row.actosPagados8);
    cols[8] = roundAmt(row.devoluciones8);
    [cols[17], cols[18]] = splitAcred(row.ivaAcreditable8, row.ivaAcreditable8Proporcional);
    writeNonCreditableCols(cols, 27, {
      prorrata: row.ivaNoAcreditable8Prorrata,
      noRequisitos: row.ivaNoAcreditable8NoRequisitos ?? row.ivaNoAcreditable8,
      exento: row.ivaNoAcreditable8Exento,
      noObjeto: row.ivaNoAcreditable8NoObjeto
    }, roundAmt);
  }

  const op = cols[1] as DiotTipoOperacion;
  cols[11] = roundAmt(row.actosPagados16);
  cols[12] = op === '07' || op === '08' ? '' : roundAmt(row.devolucionesMxn);
  cols[13] = roundAmt(row.importacionesTangibles16);
  cols[14] = roundAmt(row.devolucionesImportacionesTangibles ?? (op === '07' ? row.devolucionesMxn : 0));
  cols[15] = roundAmt(row.importacionesIntangibles16);
  cols[16] = roundAmt(row.devolucionesImportacionesIntangibles ?? (op === '08' ? row.devolucionesMxn : 0));
  [cols[21], cols[22]] = splitAcred(row.ivaAcreditable16, row.ivaAcreditable16Proporcional);
  [cols[23], cols[24]] = splitAcred(
    row.ivaAcreditableImportacionesTangibles, row.ivaAcreditableImportacionesTangiblesProporcional
  );
  [cols[25], cols[26]] = splitAcred(
    row.ivaAcreditableImportacionesIntangibles, row.ivaAcreditableImportacionesIntangiblesProporcional
  );
  writeNonCreditableCols(cols, 35, {
    prorrata: row.ivaNoAcreditable16Prorrata,
    noRequisitos: row.ivaNoAcreditable16NoRequisitos ?? row.ivaNoAcreditable16,
    exento: row.ivaNoAcreditable16Exento,
    noObjeto: row.ivaNoAcreditable16NoObjeto
  }, roundAmt);
  writeNonCreditableCols(cols, 39, {
    prorrata: row.ivaNoAcreditableImportacionesTangiblesProrrata,
    noRequisitos: row.ivaNoAcreditableImportacionesTangiblesNoRequisitos ?? row.ivaNoAcreditableImportacionesTangibles,
    exento: row.ivaNoAcreditableImportacionesTangiblesExento,
    noObjeto: row.ivaNoAcreditableImportacionesTangiblesNoObjeto
  }, roundAmt);
  writeNonCreditableCols(cols, 43, {
    prorrata: row.ivaNoAcreditableImportacionesIntangiblesProrrata,
    noRequisitos: row.ivaNoAcreditableImportacionesIntangiblesNoRequisitos ?? row.ivaNoAcreditableImportacionesIntangibles,
    exento: row.ivaNoAcreditableImportacionesIntangiblesExento,
    noObjeto: row.ivaNoAcreditableImportacionesIntangiblesNoObjeto
  }, roundAmt);
  cols[47] = roundAmt(row.ivaRetenido);
  cols[48] = roundAmt(row.importacionesExentas);
  cols[49] = roundAmt(row.actosExentos);
  cols[50] = roundAmt(row.actosPagados0);
  cols[51] = roundAmt(row.actosNoObjeto);
  cols[52] = roundAmt(row.actosNoObjetoExtranjero);
  cols[53] = row.manifestacionEfectos || '01';
  return cols.join('|');
}

/** Genera el contenido TXT completo del layout DIOT SAT 2025/2026 (54 campos delimitados por `|`). */
export function generateDiotTxt(rows: readonly DiotTxtRowInput[]): string {
  return rows.map((r) => buildDiot54BatchLine(r)).join('\n');
}
