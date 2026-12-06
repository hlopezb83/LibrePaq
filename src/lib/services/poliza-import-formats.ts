import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { apiClient } from '../../lib/api-client';
import { downloadCsvFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { Account, PolizaType } from '../../shared/types';
import type { ParsedPolizaImportItem } from './poliza-import-parser';

export function parseStrictImportAmount(raw: unknown): number {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const isParenNeg = /^\(([^()]+)\)$/.test(s);
  const inner = isParenNeg ? s.slice(1, -1).trim() : s;
  const cleaned = inner.replace(/[\s$,]/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? (isParenNeg ? -Math.abs(num) : num) : Number.NaN;
}

export async function executePolizaImportBatch(params: {
  companyId: string;
  polizas: readonly ParsedPolizaImportItem[];
  onImported: (key: string) => void;
}): Promise<{ createdCount: number; failedMessages: string[] }> {
  let createdCount = 0;
  const failedMessages: string[] = [];
  for (const pol of params.polizas) {
    try {
      await apiClient.createPoliza({
        companyId: params.companyId,
        tipo: pol.tipo,
        fecha: pol.fecha,
        periodo: pol.periodo,
        concepto: pol.concepto,
        origin: 'MANUAL',
        movements: pol.movements.map((m) => ({
          accountId: m.accountId,
          referencia: m.referencia,
          concepto: m.concepto,
          cargo: m.cargo,
          abono: m.abono,
          cfdiUuid: m.cfdiUuid
        }))
      });
      createdCount += 1;
      params.onImported(pol.key);
    } catch (err) {
      failedMessages.push(
        `${pol.fecha} ${pol.concepto}: ${toFriendlyErrorMessage(err, 'No se pudo registrar la póliza importada.')}`
      );
    }
  }
  return { createdCount, failedMessages };
}

export function downloadPolizaImportTemplateCsv(
  currentYear: number,
  affectableAccounts: readonly Account[]
): void {
  downloadCsvFile(
    'plantilla_importar_polizas.csv',
    ['Fecha', 'Periodo', 'Tipo', 'Folio', 'Concepto Poliza', 'Cuenta', 'Referencia', 'Concepto Partida', 'Cargo', 'Abono', 'UUID'],
    [
      [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[0]?.code || '601-01-003', 'FAC-101', 'Honorarios', 1000, 0, ''],
      [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[1]?.code || '102-01-001', 'FAC-101', 'Salida banco', 0, 1000, '']
    ]
  );
}

export interface RawImportGroup {
  key: string;
  fecha: string;
  tipo: PolizaType;
  folio?: string;
  concepto: string;
  /** Ronda 16 (P2-10): periodo contable explícito 1..13 (13 = Ajuste/Cierre Anual). */
  periodo?: number | null;
  /** Valor crudo no válido capturado en la columna/indicador de periodo. */
  periodoInvalido?: string;
  warnings: string[];
  rows: Array<{
    code: string;
    ref: string;
    concepto: string;
    cargo: number;
    abono: number;
    uuid: string | null;
  }>;
}

/**
 * Ronda 16 (P2-10): interpreta la columna opcional "Periodo" (1..13).
 * Acepta `13`, `P13`, `M13`, `Periodo 13`, `Cierre`, `Ajuste`. Devuelve `undefined` si está vacía
 * y `null` si el valor no es interpretable.
 */
export function parsePolizaImportPeriodo(raw: string | null | undefined): number | null | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return undefined;
  if (/^(CIERRE|AJUSTE|CIERRE ANUAL|AJUSTE ANUAL)$/.test(s)) return 13;
  const m = /^(?:P|M|PERIODO|MES)?\s*[-_ ]?\s*(\d{1,2})$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 13 ? n : null;
}

/** Indicador de periodo 13 / póliza de cierre en el registro P de CONTPAQi TXT. */
function isContpaqiClosingToken(token: string): boolean {
  return /^(P13|M13|PERIODO[-_ ]?13|MES[-_ ]?13|CIERRE|CIERRE[-_ ]?ANUAL|AJUSTE[-_ ]?13)$/i.test(token.trim());
}

export function normalizePolizaImportTipo(raw: string): PolizaType {
  const u = raw.trim().toUpperCase();
  if (u === '1' || u.startsWith('ING')) return 'INGRESO';
  if (u === '2' || u.startsWith('EGR')) return 'EGRESO';
  return 'DIARIO';
}

export function excelSerialToIsoDate(serial: number): string {
  const wholeDays = Math.floor(serial);
  const baseMs = wholeDays >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
  const dt = new Date(baseMs + wholeDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidCalendarIsoDate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

export function normalizePolizaImportDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
  }
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num >= 20_000 && num <= 80_000) return excelSerialToIsoDate(num);
  }
  return s;
}

export function parseDelimitedLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function extractXmlTextNode(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return String(node);
  }
  if (typeof node === 'object') {
    const rec = node as { '#text'?: unknown; t?: unknown; r?: Array<{ t?: unknown }> };
    if (rec['#text'] !== undefined) return String(rec['#text']);
    if (rec.t !== undefined) return extractXmlTextNode(rec.t);
    if (Array.isArray(rec.r)) return rec.r.map((x) => extractXmlTextNode(x)).join('');
  }
  return '';
}

export function parseXlsxToRows(buffer: ArrayBuffer): string[][] {
  const files = unzipSync(new Uint8Array(buffer));
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
  const sharedStrings: string[] = [];
  const ssBytes = files['xl/sharedStrings.xml'];
  if (ssBytes) {
    const ssDoc = parser.parse(strFromU8(ssBytes)) as { sst?: { si?: unknown } };
    const siList = Array.isArray(ssDoc?.sst?.si) ? ssDoc.sst.si : ssDoc?.sst?.si ? [ssDoc.sst.si] : [];
    for (const si of siList) {
      sharedStrings.push(extractXmlTextNode(si));
    }
  }
  const sheetKey =
    Object.keys(files).find((k) => /^xl\/worksheets\/sheet1\.xml$/i.test(k)) ||
    Object.keys(files).find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
  if (!sheetKey || !files[sheetKey]) return [];
  const wsDoc = parser.parse(strFromU8(files[sheetKey]!)) as { worksheet?: { sheetData?: { row?: unknown } } };
  const rowList = Array.isArray(wsDoc?.worksheet?.sheetData?.row)
    ? wsDoc.worksheet.sheetData.row
    : wsDoc?.worksheet?.sheetData?.row
      ? [wsDoc.worksheet.sheetData.row]
      : [];

  return rowList.map((rowObj) => {
    const cList = Array.isArray((rowObj as { c?: unknown })?.c)
      ? (rowObj as { c: Array<Record<string, unknown>> }).c
      : (rowObj as { c?: Record<string, unknown> })?.c
        ? [(rowObj as { c: Record<string, unknown> }).c]
        : [];
    const cells: string[] = [];
    for (const cell of cList) {
      const ref = String(cell['@_r'] || '');
      const colLetters = ref.replace(/\d+/g, '');
      let colIdx = cells.length;
      if (colLetters) {
        colIdx = 0;
        for (let i = 0; i < colLetters.length; i += 1) {
          colIdx = colIdx * 26 + (colLetters.charCodeAt(i) - 64);
        }
        colIdx -= 1;
      }
      while (cells.length < colIdx) cells.push('');
      const t = String(cell['@_t'] || '');
      let val = '';
      if (t === 's') val = sharedStrings[Number(cell.v ?? 0)] ?? '';
      else if (t === 'inlineStr') val = extractXmlTextNode(cell.is);
      else if (t === 'str' || t === 'd' || t === 'b') val = cell.v !== undefined ? String(cell.v) : '';
      else val = cell.v !== undefined ? String(cell.v) : '';
      cells[colIdx] = val.trim();
    }
    return cells;
  });
}

export function parseContpaqiTxtGroups(lines: string[]): RawImportGroup[] {
  const groups: RawImportGroup[] = [];
  const folioSeen = new Map<string, RawImportGroup>();
  let current: RawImportGroup | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    const parts = trimmed.includes('\t')
      ? trimmed.split('\t').map((s) => s.trim())
      : trimmed.split(/\s{2,}/).map((s) => s.trim());
    if (/^P\b/i.test(parts[0] || '')) {
      const fecha = normalizePolizaImportDate(parts[1] || '');
      const tipo = normalizePolizaImportTipo(parts[2] || 'DIARIO');
      const folio = parts[3] || String(groups.length + 1);
      const tail = parts.slice(4);
      const isClosing = tail.some((t) => isContpaqiClosingToken(t));
      const concepto =
        tail.filter((t) => !isContpaqiClosingToken(t)).join(' ').trim() || `Póliza importada ${folio}`;
      const warnings: string[] = [];
      const folioKey = `${fecha.slice(0, 7)}${isClosing ? '#13' : ''}__${tipo}__${folio}`;
      const prevFolio = folioSeen.get(folioKey);
      if (prevFolio) {
        const msg = `Folio duplicado "${folio}" (${tipo}) en el archivo; revisa antes de importar.`;
        warnings.push(msg);
        if (!prevFolio.warnings.includes(msg)) prevFolio.warnings.push(msg);
      }
      current = {
        key: `${fecha}_${tipo}_${folio}_${i}`,
        fecha,
        tipo,
        folio,
        concepto,
        periodo: isClosing ? 13 : undefined,
        warnings,
        rows: []
      };
      if (!prevFolio) folioSeen.set(folioKey, current);
      groups.push(current);
    } else if (/^M\b/i.test(parts[0] || '') && current) {
      const code = (parts[1] || '').trim();
      const ref = (parts[2] || '').trim();
      const tipoMov = (parts[3] || '0').trim();
      const amount = parseStrictImportAmount(parts[4]);
      const movConcepto = (parts[5] || current.concepto).trim();
      const isAbono = tipoMov === '1' || tipoMov.toUpperCase() === 'A' || tipoMov.toUpperCase() === 'ABONO';
      current.rows.push({
        code,
        ref,
        concepto: movConcepto,
        cargo: isAbono ? 0 : amount,
        abono: isAbono ? amount : 0,
        uuid: parts[6]?.trim() || null
      });
    } else if (/^(?:AD|UUID|CFDI)\b/i.test(parts[0] || '') && current && current.rows.length > 0) {
      const uuidMatch = parts
        .slice(1)
        .join(' ')
        .match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i);
      if (uuidMatch) {
        const foundUuid = uuidMatch[0].toUpperCase();
        const targetRow = current.rows.find((r) => !r.uuid) ?? current.rows[current.rows.length - 1]!;
        if (!targetRow.uuid) targetRow.uuid = foundUuid;
      }
    }
  }
  return groups;
}
