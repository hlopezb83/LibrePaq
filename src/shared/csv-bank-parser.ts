import { SAFETY_BOUNDS } from './sat-constants';
import { buildHeaderColumnMap, netCargoAbono, type BankCsvColumnMap } from './csv-bank-columns';
import { isBankSummaryRow, parseBankCsvDate, type ParsedBankStatementRow, parseCleanMoney, parseCargoAbonoFlag, buildIndicatorOrSignedRow, buildSignedAmountRow } from './bank-csv-values';
export { decodeCsvBytes as decodeBankCsvBytes } from './csv';
export { parseBankCsvDate, type ParsedBankStatementRow } from './bank-csv-values';

export type BankCsvDelimiter = ',' | ';' | '\t' | '|';

/** Separa registros lógicos sin cortar las descripciones entrecomilladas. */
export function splitBankRecords(text: string): string[] {
  const records: string[] = [];
  let start = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && text[i] === '\n') {
      records.push(text.slice(start, i).trimEnd());
      start = i + 1;
    }
  }
  if (quoted) throw new Error('Hay comillas sin cerrar en el CSV bancario.');
  records.push(text.slice(start));
  return records;
}

export function splitCsvLine(line: string, delimiter: BankCsvDelimiter = ','): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  const maxLen = line.length;
  if (maxLen > SAFETY_BOUNDS.MAX_CSV_LINE_LENGTH) throw new Error('Registro bancario demasiado largo.');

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
  const rawLines = splitBankRecords(csvText.replace(/^\uFEFF/, ''))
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

  if (rawLines.length - startIdx > maxRows) throw new Error('El archivo excede el límite de ' + maxRows + ' movimientos.');
  const upperBound = rawLines.length;
  const parsed: ParsedBankStatementRow[] = [];

  for (let i = startIdx; i < upperBound; i += 1) {
    const row = rawLines[i];
    if (!row) continue;
    const money = (cell: string | undefined) => {
      const amount = parseCleanMoney(cell);
      if (!Number.isFinite(amount)) throw new Error('Importe bancario inválido en el registro ' + (i + 1));
      return amount;
    };
    const cols = splitCsvLine(row, delimiter);
    if (isBankSummaryRow(cols[colMap?.fechaIdx ?? 0])) continue;
    if (cols.length < 3 && !colMap) continue;

    if (colMap) {
      const fecha = parseBankCsvDate(cols[colMap.fechaIdx], '');
      if (!fecha) throw new Error('Fecha bancaria inválida en el registro ' + (i + 1));
      if (![colMap.montoIdx, colMap.cargoIdx, colMap.abonoIdx].some(idx => idx >= 0 && cols[idx]?.trim())) {
        throw new Error('Falta el importe bancario en el registro ' + (i + 1));
      }
      const descripcion = (colMap.descIdx >= 0 ? cols[colMap.descIdx] : '') || `Movimiento importado CSV #${i}`;
      const referencia = (colMap.refIdx >= 0 ? cols[colMap.refIdx] : '') || 'MOV-BANCO';

      if (colMap.cargoIdx >= 0 || colMap.abonoIdx >= 0) {
        const netted = netCargoAbono(
          colMap.cargoIdx >= 0 ? money(cols[colMap.cargoIdx]) : 0,
          colMap.abonoIdx >= 0 ? money(cols[colMap.abonoIdx]) : 0
        );
        if (netted) parsed.push({ fecha, referencia, descripcion, ...netted });
      } else if (colMap.montoIdx >= 0) {
        const ind = colMap.tipoIdx >= 0 ? cols[colMap.tipoIdx] : undefined;
        const amount = money(cols[colMap.montoIdx]);
        const flag = parseCargoAbonoFlag(ind);
        if ((flag === 'ABONO' && amount < 0) || (ind?.trim() && !flag)) {
          throw new Error('Tipo e importe bancario incompatibles en el registro ' + (i + 1));
        }
        const item = buildIndicatorOrSignedRow(fecha, referencia, descripcion, amount, ind);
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
        cols[1] || 'MOV-BANCO',
        cols[2] || `Movimiento importado CSV #${i}`,
        money(cols[3]),
        cols[cols.length - 1]
      );
      if (item) parsed.push(item);
    } else if (cols.length >= 5) {
      const netted = netCargoAbono(money(cols[3]), money(cols[4]));
      if (netted) {
        parsed.push({
          fecha,
          referencia: cols[1] || 'MOV-BANCO',
          descripcion: cols[2] || `Movimiento importado CSV #${i}`,
          ...netted
        });
      }
    } else if (cols.length === 4 && lastFlag) {
      const item = buildIndicatorOrSignedRow(fecha, 'MOV-BANCO', cols[1] || `Movimiento importado CSV #${i}`, money(cols[2]), cols[3]);
      if (item) parsed.push(item);
    } else if (cols.length === 4) {
      const item = buildSignedAmountRow(fecha, cols[1] || 'MOV-BANCO', cols[2] || `Movimiento importado CSV #${i}`, money(cols[3]));
      if (item) parsed.push(item);
    } else {
      const item = buildSignedAmountRow(fecha, 'MOV-BANCO', cols[1] || `Movimiento importado CSV #${i}`, money(cols[2]));
      if (item) parsed.push(item);
    }
  }

  return parsed;
}
