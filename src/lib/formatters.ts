import { buildCsvContent, type CsvRow } from '../shared/csv';

const mxnFormatter = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatCurrency(amount: number | undefined | null): string {
  return mxnFormatter.format(Number(amount || 0));
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-');
  if (!y || !m || !d) return dateStr;
  const meses = [
    'Ene',
    'Feb',
    'Mar',
    'Abr',
    'May',
    'Jun',
    'Jul',
    'Ago',
    'Sep',
    'Oct',
    'Nov',
    'Dic'
  ];
  const idx = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${d} ${meses[idx]} ${y}`;
}

export {
  getFirstDateForPeriod,
  getLastDateForPeriod,
  getDefaultDateForPeriod
} from '../shared/date-utils';

export {
  splitCsvLine,
  parseBankStatementCsv,
  type ParsedBankStatementRow
} from '../shared/csv-bank-parser';

export function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeHtml(value: string | number | null | undefined): string {
  return escapeHtmlText(String(value ?? '')).replace(/'/g, '&#39;');
}

export function reportSegmentSuffix(segmentLabel?: string | null): string {
  return segmentLabel?.trim()
    ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
    : '';
}

export function downloadCsvFile(filename: string, headers: string[], rows: CsvRow[]): void {
  downloadBlobFile(filename, buildCsvContent(headers, rows), 'text/csv;charset=utf-8;');
}

export function downloadBlobFile(
  filename: string,
  content: BlobPart,
  mimeType = 'application/octet-stream'
): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
