import { pickMostConclusive69B } from './sat-69b-precedence';
import { parseCsvRecords } from './sat-69b-csv';
export { decodeCsvBytes as decodeSat69BCsvBytes } from './csv';
import { type Sat69BRecord, resolveSituacionAndStatus, type Sat69BHeaderColumns, detectHeaderColumns, extractDofAndOficio } from './sat-69b-columns';
export { type Sat69BRecord } from './sat-69b-columns';

export interface Sat69BParseResult {
  records: Map<string, Sat69BRecord>;
  total: number;
  presuntos: number;
  definitivos: number;
  desvirtuados: number;
  favorables: number;
}

const RFC_REGEX = /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/;

/**
 * Parsea el archivo CSV oficial del SAT (Listado_Completo_69-B.csv).
 * Soporta delimitadores coma o punto y coma, comillas RFC-4180 multi-línea y precedencia oficial.
 */
export function parseSat69BCsv(csvContent: string): Sat69BParseResult {
  const records = new Map<string, Sat69BRecord>();
  const rows = parseCsvRecords(csvContent);
  let headerCols: Sat69BHeaderColumns | null = null;

  for (const tokens of rows) {
    if (!headerCols) {
      const detected = detectHeaderColumns(tokens);
      if (detected) {
        headerCols = detected;
        continue;
      }
    }
    if (tokens.length < 3) continue;

    let rfcIdx = -1;
    let rfcCandidate = '';
    for (let i = 0; i < Math.min(tokens.length, 5); i += 1) {
      const rawToken = tokens[i];
      if (!rawToken) continue;
      const val = rawToken.trim().toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
      if (RFC_REGEX.test(val)) {
        rfcIdx = i;
        rfcCandidate = val;
        break;
      }
    }
    if (!rfcCandidate || rfcIdx < 0) continue;

    const nombreCandidate = tokens[rfcIdx + 1]?.trim() || '';
    const resolvedStatus = resolveSituacionAndStatus(tokens[rfcIdx + 2] ?? '');
    if (!resolvedStatus) continue;

    const prev = records.get(rfcCandidate);

    const { publicacionDof, fechaOficio } = extractDofAndOficio(
      tokens,
      rfcIdx,
      resolvedStatus.situacion,
      headerCols
    );

    const candidate: Sat69BRecord = {
      rfc: rfcCandidate,
      nombre: nombreCandidate,
      situacion: resolvedStatus.situacion,
      status: resolvedStatus.status,
      ...(fechaOficio ? { fechaOficio } : {}),
      publicacionDof
    };
    // P0-7: precedencia conclusiva (DEFINITIVO/DESVIRTUADO/FAVORABLE sobre PRESUNTO; fecha más reciente).
    const winner = pickMostConclusive69B(prev, candidate);
    records.set(
      rfcCandidate,
      winner.nombre || !prev?.nombre ? winner : { ...winner, nombre: prev.nombre }
    );
  }

  let presuntos = 0;
  let definitivos = 0;
  let desvirtuados = 0;
  let favorables = 0;
  for (const rec of records.values()) {
    if (rec.situacion === 'DEFINITIVO') definitivos += 1;
    else if (rec.situacion === 'DESVIRTUADO') desvirtuados += 1;
    else if (rec.situacion === 'FAVORABLE') favorables += 1;
    else presuntos += 1;
  }

  return {
    records,
    total: records.size,
    presuntos,
    definitivos,
    desvirtuados,
    favorables
  };
}
