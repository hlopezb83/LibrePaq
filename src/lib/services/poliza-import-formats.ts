import { apiClient } from '../../lib/api-client';
import { downloadCsvFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { Account } from '../../shared/types';
import type { ParsedPolizaImportItem } from './poliza-import-parser';
import { parseStrictImportAmount, type RawImportGroup, isContpaqiClosingToken, normalizePolizaImportTipo, normalizePolizaImportDate } from './poliza-import-celdas';
export { parseStrictImportAmount, type RawImportGroup, parsePolizaImportPeriodo, normalizePolizaImportTipo, excelSerialToIsoDate, isValidCalendarIsoDate, normalizePolizaImportDate, parseDelimitedLine } from './poliza-import-celdas';
export { parseXlsxToRows } from './poliza-import-xlsx';

export async function executePolizaImportBatch(params: {
  companyId: string;
  polizas: readonly ParsedPolizaImportItem[];
  onImported: (key: string) => void;
}): Promise<{ createdCount: number; failedMessages: string[] }> {
  let createdCount = 0;
  const failedMessages: string[] = [];
  for (const pol of params.polizas) {
    try {
      await apiClient.createPoliza({
        companyId: params.companyId,
        tipo: pol.tipo,
        fecha: pol.fecha,
        periodo: pol.periodo,
        concepto: pol.concepto,
        origin: 'MANUAL',
        movements: pol.movements.map((m) => ({
          accountId: m.accountId,
          referencia: m.referencia,
          concepto: m.concepto,
          cargo: m.cargo,
          abono: m.abono,
          cfdiUuid: m.cfdiUuid
        }))
      });
      createdCount += 1;
      params.onImported(pol.key);
    } catch (err) {
      failedMessages.push(
        `${pol.fecha} ${pol.concepto}: ${toFriendlyErrorMessage(err, 'No se pudo registrar la póliza importada.')}`
      );
    }
  }
  return { createdCount, failedMessages };
}

export function downloadPolizaImportTemplateCsv(
  currentYear: number,
  affectableAccounts: readonly Account[]
): void {
  downloadCsvFile(
    'plantilla_importar_polizas.csv',
    ['Fecha', 'Periodo', 'Tipo', 'Folio', 'Concepto Poliza', 'Cuenta', 'Referencia', 'Concepto Partida', 'Cargo', 'Abono', 'UUID'],
    [
      [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[0]?.code || '601-01-003', 'FAC-101', 'Honorarios', 1000, 0, ''],
      [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[1]?.code || '102-01-001', 'FAC-101', 'Salida banco', 0, 1000, '']
    ]
  );
}

export function parseContpaqiTxtGroups(lines: string[]): RawImportGroup[] {
  const groups: RawImportGroup[] = [];
  const folioSeen = new Map<string, RawImportGroup>();
  let current: RawImportGroup | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    const parts = trimmed.includes('\t')
      ? trimmed.split('\t').map((s) => s.trim())
      : trimmed.split(/\s{2,}/).map((s) => s.trim());
    if (/^P\b/i.test(parts[0] || '')) {
      const fecha = normalizePolizaImportDate(parts[1] || '');
      const tipo = normalizePolizaImportTipo(parts[2] || 'DIARIO');
      const folio = parts[3] || String(groups.length + 1);
      const tail = parts.slice(4);
      const isClosing = tail.some((t) => isContpaqiClosingToken(t));
      const concepto =
        tail.filter((t) => !isContpaqiClosingToken(t)).join(' ').trim() || `Póliza importada ${folio}`;
      const warnings: string[] = [];
      const folioKey = `${fecha.slice(0, 7)}${isClosing ? '#13' : ''}__${tipo}__${folio}`;
      const prevFolio = folioSeen.get(folioKey);
      if (prevFolio) {
        const msg = `Folio duplicado "${folio}" (${tipo}) en el archivo; revisa antes de importar.`;
        warnings.push(msg);
        if (!prevFolio.warnings.includes(msg)) prevFolio.warnings.push(msg);
      }
      current = {
        key: `${fecha}_${tipo}_${folio}_${i}`,
        fecha,
        tipo,
        folio,
        concepto,
        periodo: isClosing ? 13 : undefined,
        warnings,
        rows: []
      };
      if (!prevFolio) folioSeen.set(folioKey, current);
      groups.push(current);
    } else if (/^M\b/i.test(parts[0] || '') && current) {
      const code = (parts[1] || '').trim();
      const ref = (parts[2] || '').trim();
      const tipoMov = (parts[3] || '0').trim();
      const amount = parseStrictImportAmount(parts[4]);
      const movConcepto = (parts[5] || current.concepto).trim();
      const isAbono = tipoMov === '1' || tipoMov.toUpperCase() === 'A' || tipoMov.toUpperCase() === 'ABONO';
      current.rows.push({
        code,
        ref,
        concepto: movConcepto,
        cargo: isAbono ? 0 : amount,
        abono: isAbono ? amount : 0,
        uuid: parts[6]?.trim() || null
      });
    } else if (/^(?:AD|UUID|CFDI)\b/i.test(parts[0] || '') && current && current.rows.length > 0) {
      const uuidMatch = parts
        .slice(1)
        .join(' ')
        .match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i);
      if (uuidMatch) {
        const foundUuid = uuidMatch[0].toUpperCase();
        const targetRow = current.rows.find((r) => !r.uuid) ?? current.rows[current.rows.length - 1]!;
        if (!targetRow.uuid) targetRow.uuid = foundUuid;
      }
    }
  }
  return groups;
}
