import { splitBankRecords, splitCsvLine, detectCsvDelimiter, decodeBankCsvBytes } from './csv-bank-parser';
import { type ParsedRawBankCsv } from './bank-csv-layout';

export async function readBankCsv(file: Blob) {
  return parseRawBankCsv(decodeBankCsvBytes(new Uint8Array(await file.arrayBuffer())));
}

/**
 * Parsea texto CSV bancario en encabezados y filas crudas, manejando BOM,
 * delimitadores `,` o `;` y comas dentro de campos entrecomillados.
 */
export function parseRawBankCsv(csvText: string): ParsedRawBankCsv {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = splitBankRecords(cleanText)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { headers: [], rows: [], delimiter: ',' };
  }

  const delimiter = detectCsvDelimiter(lines[0] ?? '', 'csv');
  const headers = splitCsvLine(lines[0] ?? '', delimiter);
  const rows = lines.slice(1).map((line, i) => {
    const cells = splitCsvLine(line, delimiter);
    if (cells.slice(headers.length).some(Boolean)) {
      throw new Error('Columnas adicionales en el registro ' + (i + 2) + '. Revisa el separador y las comillas.');
    }
    return cells;
  });
  return { headers, rows, delimiter };
}
