import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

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
      let val: string;
      if (t === 's') val = sharedStrings[Number(cell.v ?? 0)] ?? '';
      else if (t === 'inlineStr') val = extractXmlTextNode(cell.is);
      else val = cell.v !== undefined ? String(cell.v) : '';
      cells[colIdx] = val.trim();
    }
    return cells;
  });
}
