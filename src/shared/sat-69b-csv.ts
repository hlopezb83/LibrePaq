/**
 * Decodifica bytes del CSV oficial del SAT Art. 69-B preservando caracteres Ñ/acentos
 * cuando el archivo viene codificado en Windows-1252 / ISO-8859-1.
 */
export function decodeSat69BCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function detectCsvDelimiter(content: string): ';' | ',' {
  let inQuotes = false;
  let semiCount = 0;
  let commaCount = 0;
  const limit = Math.min(content.length, 4096);
  for (let i = 0; i < limit; i += 1) {
    const ch = content[i];
    if (ch === '"') {
      if (inQuotes && content[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '\n' && (semiCount > 0 || commaCount > 0)) break;
      if (ch === ';') semiCount += 1;
      else if (ch === ',') commaCount += 1;
    }
  }
  return semiCount > commaCount ? ';' : ',';
}

/**
 * Parsea registros CSV RFC-4180 completos (soportando saltos de línea dentro de campos entrecomillados)
 * ANTES de dividir en filas lógicas.
 */
export function parseCsvRecords(csvContent: string): string[][] {
  const clean = csvContent.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      row.push(current.trim());
      current = '';
    } else if (!inQuotes && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(current.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      current = '';
    } else if (inQuotes && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      current += ' ';
    } else {
      current += ch;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}
