import type { CfdiDocument, Company } from './types';
import { sanitizeSpreadsheetText } from './date-utils';

export type SatMetadataEstatus = 'VIGENTE' | 'CANCELADO';
export type SatMetadataDirection = 'EMITIDO' | 'RECIBIDO' | 'OTRO';
export type SatReconciliationStatus =
  | 'MISSING_IN_VAULT'
  | 'CANCELLED_IN_SAT_LIVE_IN_VAULT'
  | 'CANCELLED_ABSENT_IN_VAULT'
  | 'AMOUNT_MISMATCH'
  | 'MATCHED';

export interface SatMetadataRow {
  uuid: string; rfcEmisor: string; nombreEmisor: string; rfcReceptor: string; nombreReceptor: string;
  rfcPac: string; fechaEmision: string; fechaCertificacionSat: string; monto: number;
  efectoComprobante: string; estatusSat: SatMetadataEstatus; fechaCancelacion: string | null; lineNumber: number;
}
export interface SatMetadataInvalidLine { lineNumber: number; raw: string; reason: string; }
export interface SatMetadataParseResult {
  rows: SatMetadataRow[]; invalidLines: SatMetadataInvalidLine[]; totalLinesRead: number;
}
export interface SatReconciliationFinding {
  uuid: string; status: SatReconciliationStatus; direction: SatMetadataDirection; efectoComprobante: string;
  fechaEmision: string; rfcEmisor: string; nombreEmisor: string; rfcReceptor: string; nombreReceptor: string;
  estatusSat: SatMetadataEstatus; estatusVault: 'VIGENTE' | 'CANCELADO' | 'AUSENTE';
  montoSat: number; totalVault: number | null; amountDiff: number; fechaCancelacionSat: string | null;
  hasPoliza: boolean; polizaId: string | null; polizaFolio: string | null; cfdiId: string | null;
}
export interface SatReconciliationSummary {
  totalMetadata: number; missingInVault: number; cancelledInSatLiveInVault: number; cancelledWithPoliza: number;
  amountMismatch: number; matched: number; vaultOnlyVigentes: number; totalMontoSat: number; totalMontoMissing: number;
}
export interface SatReconciliationResult {
  findings: SatReconciliationFinding[]; vaultOnlyVigentes: number;
  vaultOnlyCfdis: CfdiDocument[]; summary: SatReconciliationSummary;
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

const STATUS_PRIORITY: Record<SatReconciliationStatus, number> = {
  CANCELLED_IN_SAT_LIVE_IN_VAULT: 0,
  MISSING_IN_VAULT: 1,
  AMOUNT_MISMATCH: 2,
  CANCELLED_ABSENT_IN_VAULT: 3,
  MATCHED: 4
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Concilia registros de Metadata SAT contra los CFDIs en la Bóveda ADD. */
export function reconcileSatMetadataWithVault(
  rows: SatMetadataRow[], vaultCfdis: CfdiDocument[], companyRfc?: string
): SatReconciliationResult {
  const normCompanyRfc = (companyRfc ?? '').trim().toUpperCase();
  const uniqueRows = new Map<string, SatMetadataRow>();
  for (const row of rows) {
    const key = row.uuid.trim().toUpperCase();
    if (!key) continue;
    const prev = uniqueRows.get(key);
    if (!prev || (prev.estatusSat === 'VIGENTE' && row.estatusSat === 'CANCELADO')) {
      uniqueRows.set(key, { ...row, uuid: key });
    }
  }

  const vaultByUuid = new Map<string, CfdiDocument>();
  for (const c of vaultCfdis) {
    if (c.isForeignNoCfdi) continue;
    const key = (c.uuid ?? '').trim().toUpperCase();
    if (key) vaultByUuid.set(key, c);
  }

  const findings: SatReconciliationFinding[] = [];
  let missingInVault = 0, cancelledInSatLiveInVault = 0, cancelledWithPoliza = 0;
  let amountMismatch = 0, matched = 0, totalMontoSat = 0, totalMontoMissing = 0;

  for (const row of uniqueRows.values()) {
    const vault = vaultByUuid.get(row.uuid);
    const direction: SatMetadataDirection = !normCompanyRfc ? 'OTRO'
      : row.rfcEmisor === normCompanyRfc ? 'EMITIDO'
      : row.rfcReceptor === normCompanyRfc ? 'RECIBIDO' : 'OTRO';
    const estatusVault: 'VIGENTE' | 'CANCELADO' | 'AUSENTE' = vault
      ? (vault.statusSat === 'CANCELADO' ? 'CANCELADO' : 'VIGENTE') : 'AUSENTE';
    const totalVault = vault ? Number(vault.total ?? 0) : null;
    let amountDiff = totalVault !== null ? round2(row.monto - totalVault) : row.monto;
    const hasPoliza = Boolean(vault?.polizaId);

    let status: SatReconciliationStatus;
    if (!vault) {
      status = row.estatusSat === 'VIGENTE' ? 'MISSING_IN_VAULT' : 'CANCELLED_ABSENT_IN_VAULT';
    } else if (row.estatusSat === 'CANCELADO' && estatusVault === 'VIGENTE') {
      status = 'CANCELLED_IN_SAT_LIVE_IN_VAULT';
    } else if ((row.efectoComprobante === 'P' || vault.tipoComprobante === 'P') && Math.abs(row.monto) <= 0.01) {
      status = 'MATCHED';
      amountDiff = 0;
    } else if (Math.abs(row.monto - (totalVault ?? 0)) > 0.01) {
      status = 'AMOUNT_MISMATCH';
    } else {
      status = 'MATCHED';
    }

    totalMontoSat += row.monto;
    if (status === 'MISSING_IN_VAULT') { missingInVault++; totalMontoMissing += row.monto; }
    else if (status === 'CANCELLED_IN_SAT_LIVE_IN_VAULT') { cancelledInSatLiveInVault++; if (hasPoliza) cancelledWithPoliza++; }
    else if (status === 'AMOUNT_MISMATCH') amountMismatch++;
    else if (status === 'MATCHED') matched++;

    findings.push({
      uuid: row.uuid, status, direction, efectoComprobante: row.efectoComprobante,
      fechaEmision: row.fechaEmision, rfcEmisor: row.rfcEmisor, nombreEmisor: row.nombreEmisor,
      rfcReceptor: row.rfcReceptor, nombreReceptor: row.nombreReceptor, estatusSat: row.estatusSat,
      estatusVault, montoSat: row.monto, totalVault, amountDiff, fechaCancelacionSat: row.fechaCancelacion,
      hasPoliza, polizaId: vault?.polizaId ?? null, polizaFolio: vault?.polizaFolio ?? null, cfdiId: vault?.id ?? null
    });
  }

  findings.sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
  const vaultOnlyCfdis = vaultCfdis.filter(
    (c) => !c.isForeignNoCfdi && (c.statusSat ?? 'VIGENTE') === 'VIGENTE' && !uniqueRows.has((c.uuid ?? '').trim().toUpperCase())
  );

  return {
    findings, vaultOnlyVigentes: vaultOnlyCfdis.length, vaultOnlyCfdis,
    summary: {
      totalMetadata: uniqueRows.size, missingInVault, cancelledInSatLiveInVault, cancelledWithPoliza,
      amountMismatch, matched, vaultOnlyVigentes: vaultOnlyCfdis.length,
      totalMontoSat: round2(totalMontoSat), totalMontoMissing: round2(totalMontoMissing)
    }
  };
}

const FINDING_LABELS: Record<SatReconciliationStatus, string> = {
  MISSING_IN_VAULT: 'Faltante en Bóveda',
  CANCELLED_IN_SAT_LIVE_IN_VAULT: 'Cancelado en SAT (Vigente local)',
  CANCELLED_ABSENT_IN_VAULT: 'Cancelado en SAT (Ausente en Bóveda)',
  AMOUNT_MISMATCH: 'Diferencia de Monto',
  MATCHED: 'Cuadrado'
};

function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '""';
  const safe = typeof val === 'number' ? String(val) : sanitizeSpreadsheetText(String(val));
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Genera CSV UTF-8 con BOM y neutralización CWE-1236 de los hallazgos de conciliación SAT. */
export function buildSatMetadataReconciliationCsv(
  result: SatReconciliationResult, company?: Pick<Company, 'name' | 'rfc'> | null
): string {
  const headers = [
    'Empresa RFC', 'Empresa Nombre', 'Codigo Hallazgo', 'Hallazgo', 'UUID', 'Direccion',
    'Efecto', 'Fecha Emision', 'Estatus SAT', 'Estatus Boveda', 'RFC Emisor', 'Nombre Emisor',
    'RFC Receptor', 'Nombre Receptor', 'Monto SAT', 'Total Boveda', 'Diferencia',
    'Con Poliza', 'Poliza Folio', 'Poliza ID', 'Fecha Cancelacion SAT'
  ];
  const companyRfc = company?.rfc ?? '', companyName = company?.name ?? '';
  const rows = result.findings.map((f) => [
    escapeCsvCell(companyRfc), escapeCsvCell(companyName), escapeCsvCell(f.status),
    escapeCsvCell(FINDING_LABELS[f.status]), escapeCsvCell(f.uuid), escapeCsvCell(f.direction),
    escapeCsvCell(f.efectoComprobante), escapeCsvCell(f.fechaEmision), escapeCsvCell(f.estatusSat),
    escapeCsvCell(f.estatusVault), escapeCsvCell(f.rfcEmisor), escapeCsvCell(f.nombreEmisor),
    escapeCsvCell(f.rfcReceptor), escapeCsvCell(f.nombreReceptor),
    f.montoSat.toFixed(2), f.totalVault !== null ? f.totalVault.toFixed(2) : '""', f.amountDiff.toFixed(2),
    escapeCsvCell(f.hasPoliza ? 'SI' : 'NO'), escapeCsvCell(f.polizaFolio ?? ''),
    escapeCsvCell(f.polizaId ?? ''), escapeCsvCell(f.fechaCancelacionSat ?? '')
  ]);
  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}
