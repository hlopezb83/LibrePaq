export type SatMetadataEstatus = 'VIGENTE' | 'CANCELADO';

export interface SatMetadataRow {
  uuid: string; rfcEmisor: string; nombreEmisor: string; rfcReceptor: string; nombreReceptor: string;
  rfcPac: string; fechaEmision: string; fechaCertificacionSat: string; monto: number;
  efectoComprobante: string; estatusSat: SatMetadataEstatus; fechaCancelacion: string | null; lineNumber: number;
}

export interface SatMetadataInvalidLine { lineNumber: number; raw: string; reason: string; }

export interface SatMetadataParseResult {
  rows: SatMetadataRow[]; invalidLines: SatMetadataInvalidLine[]; totalLinesRead: number;
}

interface HeaderIndexMap {
  uuid: number; rfcEmisor: number; nombreEmisor: number; rfcReceptor: number; nombreReceptor: number;
  rfcPac: number; fechaEmision: number; fechaCertificacionSat: number; monto: number;
  efectoComprobante: number; estatus: number; fechaCancelacion: number;
}

const DEFAULT_COLS: HeaderIndexMap = {
  uuid: 0, rfcEmisor: 1, nombreEmisor: 2, rfcReceptor: 3, nombreReceptor: 4, rfcPac: 5,
  fechaEmision: 6, fechaCertificacionSat: 7, monto: 8, efectoComprobante: 9, estatus: 10, fechaCancelacion: 11
};

function cleanCell(raw: string | undefined): string {
  const s = (raw ?? '').replace(/^\uFEFF/, '').trim();
  return s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).trim() : s;
}

function buildHeaderMap(cols: string[]): HeaderIndexMap | null {
  const norm = cols.map((c) => cleanCell(c).toLowerCase().replace(/\s+/g, ''));
  const uuidIdx = norm.indexOf('uuid');
  if (uuidIdx === -1 || (!norm.includes('rfcemisor') && !norm.includes('estatus'))) return null;
  const pick = (name: string, fb: number) => (norm.indexOf(name) >= 0 ? norm.indexOf(name) : fb);
  return {
    uuid: uuidIdx, rfcEmisor: pick('rfcemisor', 1), nombreEmisor: pick('nombreemisor', 2),
    rfcReceptor: pick('rfcreceptor', 3), nombreReceptor: pick('nombrereceptor', 4), rfcPac: pick('rfcpac', 5),
    fechaEmision: pick('fechaemision', 6), fechaCertificacionSat: pick('fechacertificacionsat', 7),
    monto: pick('monto', 8), efectoComprobante: pick('efectocomprobante', 9),
    estatus: pick('estatus', 10), fechaCancelacion: pick('fechacancelacion', 11)
  };
}

function parseSatMonto(raw: string): number | null {
  const normalized = raw.replace(/[$,\s]/g, '');
  if (!normalized || !/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function parseSatEstatus(raw: string): SatMetadataEstatus | null {
  const upper = raw.toUpperCase();
  if (upper === '1' || upper === 'VIGENTE') return 'VIGENTE';
  if (upper === '0' || upper === 'CANCELADO') return 'CANCELADO';
  return null;
}

/** Parsea archivos oficiales de Metadata SAT (.txt delimitados por `~`). */
export function parseSatMetadataTxt(content: string): SatMetadataParseResult {
  const lines = (content ?? '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const rows: SatMetadataRow[] = [];
  const invalidLines: SatMetadataInvalidLine[] = [];
  let colMap: HeaderIndexMap = DEFAULT_COLS;
  let totalLinesRead = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? '';
    if (!rawLine.trim()) continue;
    totalLinesRead++;
    const lineNumber = i + 1;
    const cols = rawLine.split('~');
    const detectedHeader = buildHeaderMap(cols);
    if (detectedHeader) { colMap = detectedHeader; continue; }

    if (cols.length < Math.max(colMap.uuid, colMap.monto, colMap.estatus) + 1) {
      invalidLines.push({ lineNumber, raw: rawLine, reason: 'Columnas insuficientes delimitadas por ~' });
      continue;
    }
    const uuid = cleanCell(cols[colMap.uuid]).toUpperCase();
    if (!uuid) { invalidLines.push({ lineNumber, raw: rawLine, reason: 'UUID vacío' }); continue; }
    const monto = parseSatMonto(cleanCell(cols[colMap.monto]));
    if (monto === null) { invalidLines.push({ lineNumber, raw: rawLine, reason: 'Monto inválido' }); continue; }
    const estatusSat = parseSatEstatus(cleanCell(cols[colMap.estatus]));
    if (!estatusSat) { invalidLines.push({ lineNumber, raw: rawLine, reason: 'Estatus SAT inválido (1/0)' }); continue; }

    rows.push({
      uuid, rfcEmisor: cleanCell(cols[colMap.rfcEmisor]).toUpperCase(),
      nombreEmisor: cleanCell(cols[colMap.nombreEmisor]),
      rfcReceptor: cleanCell(cols[colMap.rfcReceptor]).toUpperCase(),
      nombreReceptor: cleanCell(cols[colMap.nombreReceptor]),
      rfcPac: cleanCell(cols[colMap.rfcPac]).toUpperCase(),
      fechaEmision: cleanCell(cols[colMap.fechaEmision]),
      fechaCertificacionSat: cleanCell(cols[colMap.fechaCertificacionSat]),
      monto, efectoComprobante: cleanCell(cols[colMap.efectoComprobante]).toUpperCase() || 'I',
      estatusSat, fechaCancelacion: cleanCell(cols[colMap.fechaCancelacion]) || null, lineNumber
    });
  }
  return { rows, invalidLines, totalLinesRead };
}
