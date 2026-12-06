import { XMLParser } from 'fast-xml-parser';
import { strFromU8, unzipSync } from 'fflate';

const xlsxParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: (name) => name === 'si' || name === 'r' || name === 'row' || name === 'c'
});

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function extractNodeText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('#text' in obj) return String(obj['#text'] ?? '');
    if ('t' in obj) return extractNodeText(obj.t);
    if ('r' in obj) return extractNodeText(obj.r);
  }
  return '';
}

/** Extrae filas tabulares desde un archivo bancario .xlsx en memoria. */
export function parseBankXlsxRows(buffer: ArrayBuffer): string[][] {
  const files = unzipSync(new Uint8Array(buffer));
  const sharedStrings: string[] = [];
  const ssBytes = files['xl/sharedStrings.xml'];
  if (ssBytes) {
    const parsedSs = xlsxParser.parse(strFromU8(ssBytes)) as { sst?: { si?: unknown[] } };
    for (const si of parsedSs.sst?.si ?? []) {
      sharedStrings.push(extractNodeText(si));
    }
  }
  const sheetPath =
    Object.keys(files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0] ?? '';
  if (!sheetPath || !files[sheetPath]) return [];

  const parsedSheet = xlsxParser.parse(strFromU8(files[sheetPath])) as {
    worksheet?: { sheetData?: { row?: Array<{ c?: Array<Record<string, unknown>> }> } };
  };
  const rows: string[][] = [];
  for (const row of parsedSheet.worksheet?.sheetData?.row ?? []) {
    const outRow: string[] = [];
    for (const cell of row.c ?? []) {
      const ref = typeof cell['@_r'] === 'string' ? cell['@_r'] : '';
      const idx = ref ? colRefToIndex(ref) : outRow.length;
      const type = typeof cell['@_t'] === 'string' ? cell['@_t'] : '';
      let val = '';
      if (type === 's') {
        const ssIdx = Number(cell.v ?? -1);
        val = ssIdx >= 0 && ssIdx < sharedStrings.length ? (sharedStrings[ssIdx] ?? '') : '';
      } else if (type === 'inlineStr') {
        val = extractNodeText(cell.is);
      } else if (cell.v !== undefined && cell.v !== null) {
        val = String(cell.v);
      }
      outRow[idx] = val;
    }
    if (outRow.some((v) => v !== undefined && v.trim() !== '')) {
      rows.push(Array.from({ length: outRow.length }, (_, i) => outRow[i] ?? ''));
    }
  }
  return rows;
}

/** Convierte un archivo bancario .xlsx a texto CSV RFC-4180 para el mapeador de columnas. */
export function parseBankXlsxToCsv(buffer: ArrayBuffer): string {
  const escape = (val: string) =>
    val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')
      ? `"${val.replace(/"/g, '""')}"`
      : val;
  return parseBankXlsxRows(buffer)
    .map((r) => r.map(escape).join(','))
    .join('\r\n');
}
