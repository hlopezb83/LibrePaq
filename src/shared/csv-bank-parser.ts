import { SAFETY_BOUNDS } from './sat-constants';
import { buildHeaderColumnMap, netCargoAbono, type BankCsvColumnMap } from './csv-bank-columns';
import { parseBankCsvDate, type ParsedBankStatementRow, parseCleanMoney, parseCargoAbonoFlag, buildIndicatorOrSignedRow, buildSignedAmountRow } from './bank-csv-values';
export { parseBankCsvDate, decodeBankCsvBytes, type ParsedBankStatementRow } from './bank-csv-values';

export type BankCsvDelimiter = ',' | ';' | '\t' | '|';

/**
 * Divide una fila CSV respetando campos entrecomillados RFC-4180 (ej. `"SPEI, S.A.", "$1,250.00"`).
 * NASA Power of 10 - Regla 2 (H-07, H-10): Bucle acotado por longitud máxima de línea.
 */
export function splitCsvLine(line: string, delimiter: BankCsvDelimiter = ','): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  const maxLen = Math.min(line.length, SAFETY_BOUNDS.MAX_CSV_LINE_LENGTH);

  for (let i = 0; i < maxLen; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectCsvDelimiter(sampleLine: string): BankCsvDelimiter {
  let commas = 0; let semicolons = 0; let tabs = 0; let pipes = 0; let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
      else if (ch === '\t') tabs += 1;
      else if (ch === '|') pipes += 1;
    }
  }
  if (pipes >= tabs && pipes >= commas && pipes >= semicolons && pipes > 0) return '|';
  if (tabs >= commas && tabs >= semicolons && tabs > 0) return '\t';
  return semicolons > commas ? ';' : ',';
}

/**
 * H-10 (Power of 10 Regla 2):
 * Parsea un estado de cuenta bancario CSV/TXT respetando comillas RFC-4180, punto y coma, tab o pipe,
 * signos negativos `(1,250.00)`, columna importe + `C`/`A` y encabezados bancarios mexicanos.
 */
export function parseBankStatementCsv(
  csvText: string,
  _fallbackDate: string,
  maxRows: number = SAFETY_BOUNDS.MAX_CSV_ROWS
): ParsedBankStatementRow[] {
  const rawLines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return [];

  const scanLimit = Math.min(rawLines.length, 25);
  let delimiter: BankCsvDelimiter = detectCsvDelimiter(rawLines[0] ?? '');
  let colMap: BankCsvColumnMap | null = null;
  let startIdx = 0;

  for (let idx = 0; idx < scanLimit; idx += 1) {
    const line = rawLines[idx]!;
    const candDelim = detectCsvDelimiter(line);
    const cols = splitCsvLine(line, candDelim);
    const candMap = buildHeaderColumnMap(cols);
    if (candMap) {
      delimiter = candDelim;
      colMap = candMap;
      startIdx = idx + 1;
      break;
    }
  }

  if (!colMap) {
    for (let idx = 0; idx < scanLimit; idx += 1) {
      const line = rawLines[idx]!;
      const candDelim = detectCsvDelimiter(line);
      const cols = splitCsvLine(line, candDelim);
      if (cols.length >= 3 && parseBankCsvDate(cols[0], '') !== '') {
        delimiter = candDelim;
        startIdx = idx;
        break;
      }
    }
  }

  const upperBound = Math.min(rawLines.length, startIdx + maxRows);
  const parsed: ParsedBankStatementRow[] = [];

  for (let i = startIdx; i < upperBound; i += 1) {
    const row = rawLines[i];
    if (!row) continue;
    const cols = splitCsvLine(row, delimiter);
    if (cols.length < 3) continue;

    if (colMap) {
      const fecha = parseBankCsvDate(cols[colMap.fechaIdx], '');
      if (!fecha) continue;
      const descripcion = (colMap.descIdx >= 0 ? cols[colMap.descIdx] : '') || `Movimiento importado CSV #${i}`;
      const referencia = (colMap.refIdx >= 0 ? cols[colMap.refIdx] : '') || `CSV-${100 + i}`;

      if (colMap.cargoIdx >= 0 || colMap.abonoIdx >= 0) {
        const netted = netCargoAbono(
          colMap.cargoIdx >= 0 ? parseCleanMoney(cols[colMap.cargoIdx]) : 0,
          colMap.abonoIdx >= 0 ? parseCleanMoney(cols[colMap.abonoIdx]) : 0
        );
        if (netted) parsed.push({ fecha, referencia, descripcion, ...netted });
      } else if (colMap.montoIdx >= 0) {
        const ind = colMap.tipoIdx >= 0 ? cols[colMap.tipoIdx] : undefined;
        const item = buildIndicatorOrSignedRow(fecha, referencia, descripcion, parseCleanMoney(cols[colMap.montoIdx]), ind);
        if (item) parsed.push(item);
      }
      continue;
    }

    const fecha = parseBankCsvDate(cols[0], '');
    if (!fecha) continue;
    const lastFlag = parseCargoAbonoFlag(cols[cols.length - 1]);
    if (cols.length >= 5 && lastFlag) {
      const item = buildIndicatorOrSignedRow(
        fecha,
        cols[1] || `CSV-${100 + i}`,
        cols[2] || `Movimiento importado CSV #${i}`,
        parseCleanMoney(cols[3]),
        cols[cols.length - 1]
      );
      if (item) parsed.push(item);
    } else if (cols.length >= 5) {
      const netted = netCargoAbono(parseCleanMoney(cols[3]), parseCleanMoney(cols[4]));
      if (netted) {
        parsed.push({
          fecha,
          referencia: cols[1] || `CSV-${100 + i}`,
          descripcion: cols[2] || `Movimiento importado CSV #${i}`,
          ...netted
        });
      }
    } else if (cols.length === 4 && lastFlag) {
      const item = buildIndicatorOrSignedRow(fecha, `CSV-${100 + i}`, cols[1] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[2]), cols[3]);
      if (item) parsed.push(item);
    } else if (cols.length === 4) {
      const item = buildSignedAmountRow(fecha, cols[1] || `CSV-${100 + i}`, cols[2] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[3]));
      if (item) parsed.push(item);
    } else {
      const item = buildSignedAmountRow(fecha, `CSV-${100 + i}`, cols[1] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[2]));
      if (item) parsed.push(item);
    }
  }

  return parsed;
}
