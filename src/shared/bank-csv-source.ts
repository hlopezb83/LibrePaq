import { splitCsvLine, type BankCsvDelimiter } from './csv-bank-parser';
import { type ParsedRawBankCsv } from './bank-csv-layout';

function detectDelimiterFromText(sampleLine: string): BankCsvDelimiter {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

/**
 * Parsea texto CSV bancario en encabezados y filas crudas, manejando BOM,
 * delimitadores `,` o `;` y comas dentro de campos entrecomillados.
 */
export function parseRawBankCsv(csvText: string): ParsedRawBankCsv {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { headers: [], rows: [], delimiter: ',' };
  }

  const delimiter = detectDelimiterFromText(lines[0] ?? '');
  const headers = splitCsvLine(lines[0] ?? '', delimiter);
  const rows = lines.slice(1).map((line) => splitCsvLine(line, delimiter));
  return { headers, rows, delimiter };
}
