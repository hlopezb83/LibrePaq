import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { getFirstDateForPeriod, sanitizeSpreadsheetText } from '../shared/date-utils';

interface AccountLedgerEntry {
  fecha: string;
  tipoPoliza: string;
  folioPoliza: number;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cfdiUuid?: string | null;
  cargo: number;
  abono: number;
  runningBalance: number;
}

export interface AccountLedgerData {
  companyId?: string;
  ejercicio: number;
  periodo: number;
  initialBalance: number;
  account: { code: string; name: string };
  entries: AccountLedgerEntry[];
}

const sCell = (val: string | null | undefined) => ({
  type: String,
  value: sanitizeSpreadsheetText(val ?? '')
});

export function buildLedgerSheet(
  data: AccountLedgerData,
  mesNombre: string,
  companyRfc: string
){
  const safeRfc = sanitizeSpreadsheetText(companyRfc);
  const safeAccName = sanitizeSpreadsheetText(data.account.name);
  const rows: SheetData = [
    [{ value: 'LIBREPAQ PRO ERP — TARJETA AUXILIAR DE MAYOR', fontWeight: 'bold' }],
    [{ value: `Empresa RFC: ${safeRfc} | Periodo: ${mesNombre} ${data.ejercicio}`, fontWeight: 'bold' }],
    [{ value: `Cuenta: ${data.account.code} - ${safeAccName}`, fontWeight: 'bold' }],
    [],
    [
      { value: 'Fecha', fontWeight: 'bold', align: 'center' }, { value: 'Póliza', fontWeight: 'bold', align: 'center' },
      { value: 'Código Cuenta', fontWeight: 'bold' }, { value: 'Nombre Cuenta', fontWeight: 'bold' },
      { value: 'Referencia', fontWeight: 'bold' }, { value: 'Concepto', fontWeight: 'bold' },
      { value: 'UUID CFDI', fontWeight: 'bold' }, { value: 'Cargo (Debe)', fontWeight: 'bold', align: 'right' },
      { value: 'Abono (Haber)', fontWeight: 'bold', align: 'right' }, { value: 'Saldo Progresivo', fontWeight: 'bold', align: 'right' }
    ],
    [
      sCell(getFirstDateForPeriod(data.ejercicio, data.periodo)), sCell('SALDO INICIAL'),
      sCell(data.account.code), sCell(data.account.name), sCell('APERTURA'),
      sCell(`Saldo Inicial al inicio de ${mesNombre} ${data.ejercicio}`), sCell(''),
      { type: Number, value: 0, format: '$#,##0.00' }, { type: Number, value: 0, format: '$#,##0.00' },
      { type: Number, value: data.initialBalance, format: '$#,##0.00', fontWeight: 'bold' }
    ]
  ];

  let totalCargos = 0;
  let totalAbonos = 0;

  for (const e of data.entries) {
    totalCargos += e.cargo;
    totalAbonos += e.abono;
    rows.push([
      sCell(e.fecha),
      sCell(`${e.tipoPoliza} #${e.folioPoliza}`),
      sCell(e.accountCode),
      sCell(e.accountName),
      sCell(e.referencia),
      sCell(e.concepto),
      sCell(e.cfdiUuid || ''),
      { type: Number, value: e.cargo, format: '$#,##0.00' },
      { type: Number, value: e.abono, format: '$#,##0.00' },
      { type: Number, value: e.runningBalance, format: '$#,##0.00' }
    ]);
  }

  rows.push([
    { type: String, value: 'TOTALES DEL PERIODO', fontWeight: 'bold' },
    sCell(''), sCell(''), sCell(''), sCell(''), sCell(''), sCell(''),
    { type: Number, value: totalCargos, format: '$#,##0.00', fontWeight: 'bold' },
    { type: Number, value: totalAbonos, format: '$#,##0.00', fontWeight: 'bold' },
    { type: Number, value: data.entries.length > 0 ? (data.entries[data.entries.length - 1]?.runningBalance ?? 0) : data.initialBalance, format: '$#,##0.00', fontWeight: 'bold' }
  ]);

  const fileName = `Mayor_${data.account.code.replace(/[^a-zA-Z0-9-]/g, '_')}_${data.ejercicio}_P${String(data.periodo).padStart(2, '0')}.xlsx`;
  return { fileName, sheet: {
    sheet: 'Mayor',
    data: rows,
    columns: [14, 16, 16, 28, 16, 36, 38, 18, 18, 18].map((width) => ({ width }))
  } };
}

export async function exportAccountLedgerXlsx(data: AccountLedgerData, mesNombre: string, companyRfc: string) {
  const { fileName, sheet } = buildLedgerSheet(data, mesNombre, companyRfc);
  await writeXlsx([sheet]).toFile(fileName);
}
