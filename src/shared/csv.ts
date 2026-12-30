import { sanitizeSpreadsheetText } from './date-utils';

export type CsvRow = Array<string | number | null | undefined>;

export function buildCsvContent(headers: string[], rows: CsvRow[]): string {
  const escapeCell = (val: CsvRow[number]): string => {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'number' ? String(val) : sanitizeSpreadsheetText(String(val));
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}

// Bancos y 69-B usan Windows-1252 solo ante bytes UTF-8 inválidos.
export function decodeCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// La migración desde CONTPAQi también cambia de codificación ante un U+FFFD literal.
export function decodeMigrationTextFile(buffer: ArrayBuffer): string {
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer);
  return text;
}
