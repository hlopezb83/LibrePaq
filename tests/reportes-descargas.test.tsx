import { expect, spyOn, test } from 'bun:test';
import * as router from '@tanstack/react-router';
import { buildEstadoResultadosCsvRows } from '../src/shared/engine/deliverables-summary.helper';
import { buildEstadoResultadosSheetData } from '../src/lib/excel-deliverable-sheets';
import { exercise } from './fiscal-bancos-transiciones';
import { company } from './fiscal-bancos-escenarios';
import { reportData } from './reportes-escenarios';
import { buildAuxiliarAccountBlocks, printReportHtmlDocument, printDiarioOrAuxiliarReport } from '../src/views/reportes/auxiliaresDiarioExport';
import { exportActiveReportCsv, exportBalanzaCsvOnly } from '../src/views/reportes/reportesCsvExport';
import { exportarResultadosCsv } from '../src/views/reportes/exportarResultadosCsv';
import { exportarDeclaracionCsv } from '../src/views/reportes/exportarDeclaracionCsv';
import { exportBalanzaXlsx } from '../src/views/reportes/balanzaExcelExport';
import { useReportesManager } from '../src/views/reportes/useReportesManager';
import * as format from '../src/lib/formatters';

const { common, current, polizas, annual, client } = reportData();

test('Los exportadores operativos rechazan el libro del laboratorio antes de separar los datos', async () => {
  const data = {...current, simulation:{book:crypto.randomUUID(),generation:0}};
  for (const activeTab of ['BALANZA','RESULTADOS','BALANCE','ANUAL'] as const) {
    expect(()=>exportActiveReportCsv({activeTab,data,annualTaxData:annual})).toThrow('laboratorio');
  }
  expect(()=>exportBalanzaCsvOnly(data)).toThrow('laboratorio');
  expect(()=>exportarResultadosCsv(data,'P10')).toThrow('laboratorio');
  expect(()=>exportarDeclaracionCsv(data,annual)).toThrow('laboratorio');
  await expect(exportBalanzaXlsx({...data,mesNombre:'Octubre'})).rejects.toThrow('laboratorio');
});

test('Resultados conserva la pérdida, los rótulos de cada formato y el ISR aun sin desglose de cuentas', () => {
  const incomeStatement = {
    ...current.incomeStatement, ingresos: [], costos: [], gastos: [], rifProductos: [], rifGastos: [],
    isrEjercicio: [], totalIsr: 13, totalIngresos: 0.009, utilidadNeta: -53
  };
  const data = { ...current, incomeStatement };
  const rows = buildEstadoResultadosCsvRows({ reportsData: data, period: 13 });
  expect(rows.at(-2)).toMatchObject({ 0: 'PROVISION ISR', 7: 13 });
  expect(rows.at(-1)).toMatchObject({ 0: 'UTILIDAD NETA', 2: 'Utilidad Neta del Ejercicio (NIF B-3)', 6: 'N/A — Cierre', 7: -53, 8: '0.0%' });

  const sheet = buildEstadoResultadosSheetData(data, data.company, 2026, 10, 'Octubre', () => 'vertical', false);
  const [isr, net] = sheet.slice(12, 14);
  expect(isr?.[0]).toMatchObject({ value: 'PROVISIÓN ISR', fontWeight: 'bold' });
  expect(net?.[0]).toMatchObject({ value: 'PÉRDIDA NETA DEL EJERCICIO', fontWeight: 'bold' });
  expect(net?.[4]).toMatchObject({ value: 'vertical' });
  expect(net?.[7]).toMatchObject({ value: -53, fontWeight: 'bold' });
  expect(net?.[8]).toMatchObject({ value: '0.0%' });

  const download = spyOn(format, 'downloadCsvFile').mockImplementation(() => {});
  try {
    exportarResultadosCsv(data, 'P10', null, ' Norte / Sur ');
    const [file, , csv] = download.mock.calls[0]!;
    expect(file).toEndWith('_P10_Norte_Sur.csv');
    expect(csv.at(-1)).toMatchObject({ 0: 'UTILIDAD NETA', 1: 'Norte / Sur', 3: 'Utilidad Neta del Periodo (NIF B-3)', 8: -53, 9: '0.0%' });
  } finally { download.mockRestore(); }
});

test('El gestor operativo bloquea la simulación desde la vista, el segmento y el XML', () => {
  const download = spyOn(format, 'downloadCsvFile').mockImplementation(() => {});
  const blob = spyOn(format, 'downloadBlobFile').mockImplementation(() => {});
  const nav = spyOn(router,'useNavigate').mockReturnValue(async () => {});
  const data = {...current,simulation:{book:crypto.randomUUID(),generation:1}};
  const id = company.id;
  try {
    for (const lab of [true,false]) {
      const q = client();
      q.setQueryData(['reports',id,2025,10], lab ? data : current);
      q.setQueryData(['sat-xml',id,'balanza',2025,10,'N','2026-01-05',undefined,undefined,'AF',undefined,undefined],
        {filename:'anexo.xml',xml:'<xml />'});
      const [initial, segment, xml] = exercise(useReportesManager, [
        s => {
          s.setActiveTab('RESULTADOS');
          s.setResultadosExportContext({selectedSegmentId:'segmento',data});
        },
        s => {
          s.setAnexo24Options({...s.anexo24Options,fechaModBal:'2026-01-05'});
          s.setActiveTab('ANEXO24');
        }
      ], q, deps => deps.length === 1 && deps[0] === id || deps.length === 3 && deps[1] === false);
      expect(xml?.satXmlData?.filename).toBe('anexo.xml');
      if (lab) initial!.handleExportBalanzaCsv();
      segment!.handleExportBalanzaCsv();
      xml!.handleDownloadXml();
      expect(download).not.toHaveBeenCalled();
      expect(blob).toHaveBeenCalledTimes(lab ? 0 : 1);
    }
  } finally { nav.mockRestore(); download.mockRestore(); blob.mockRestore(); }
});

test('La declaración en CSV separa la base de cada régimen', () => {
  const download = spyOn(format, 'downloadCsvFile').mockImplementation(() => {});
  try {
    for (const tipoRegimenAnual of ['PF_ART152','PF_RESICO','PM_RESICO','PM_GENERAL'] as const) {
      const annualTaxData = { ...annual, determination: { ...annual.determination, tipoRegimenAnual } };
      const result = exportActiveReportCsv({ activeTab: 'ANUAL', data: current, annualTaxData });
      expect(result).toContain('Declaración Anual');
      const rows = download.mock.calls.at(-1)![2];
      expect(rows.length).toBeGreaterThan(5);
      expect(JSON.stringify(rows).includes('Deducciones Personales Aplicadas')).toBe(tipoRegimenAnual === 'PF_ART152');
    }
    expect(download).toHaveBeenCalledTimes(4);
  } finally { download.mockRestore(); }
});

test('El auxiliar conserva sus movimientos y avisa si no puede abrir la impresión', () => {
  const blocks = buildAuxiliarAccountBlocks({ accountsStart: current.trialBalance, polizas,
    codeFrom: '102', codeTo: '103', onlyWithActivity: true });
  expect(blocks.length).toBeGreaterThan(0);
  const original = Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{ configurable:true,value:{open:()=>null} });
  try {
    expect(printReportHtmlDocument('Auxiliar','Octubre','')).toBe(false);
    expect(printDiarioOrAuxiliarReport({
    ...common, mode:'AUXILIAR', effectiveFrom:9, effectiveTo:10, codeFrom:'102', codeTo:'103',
    polizas, diarioTotals:{cargos:0,abonos:0}, auxiliarBlocks:blocks,
    })).toBe(false);
  } finally {
    if (original) Object.defineProperty(globalThis,'window',original);
    else Reflect.deleteProperty(globalThis,'window');
  }
});

test('El gestor respeta el segmento, la disponibilidad de datos y la vista de 12 columnas', () => {
  const download = spyOn(format, 'downloadCsvFile').mockImplementation(() => {});
  const blob = spyOn(format, 'downloadBlobFile').mockImplementation(() => {});
  const routes: unknown[] = [];
  const nav = spyOn(router,'useNavigate').mockReturnValue(async options => { routes.push(options.to); });
  const q = client();
  const id = company.id;
  q.setQueryData(['reports', id, 2025, 10], current);
  q.setQueryData(['accounts', id, current.ejercicio, 12], current.trialBalance);
  q.setQueryData(['polizas', id, current.ejercicio, 'ALL'], polizas);
  try {
    const [initial, waiting, segment, year, tax] = exercise(useReportesManager, [
      s => {
        s.setActiveTab('RESULTADOS');
        s.setResultadosExportContext({ selectedSegmentId: 'log' });
      },
      s => s.setResultadosExportContext({ selectedSegmentId: 'log', data:current, segmentLabel:'LOG' }),
      s => s.setResultadosExportContext({ viewMode:'12COL' }),
      s => s.setActiveTab('ANUAL'),
    ], q, deps => deps.length === 1 && deps[0] === id || deps.length === 3 && deps[1] === false);
    expect(initial?.activeTab).toBe('BALANZA');
    expect(segment?.activeTab).toBe('RESULTADOS');
    waiting!.handleExportBalanzaCsv();
    tax!.handleExportBalanzaCsv();
    expect(download).not.toHaveBeenCalled();
    initial!.handleExportBalanzaCsv();
    segment!.handleExportBalanzaCsv();
    expect(download.mock.calls[1]?.[0]).toContain('LOG');
    year!.handleExportBalanzaCsv();
    expect(download).toHaveBeenCalledTimes(2);
    expect(blob.mock.calls[0]?.[0]).toContain('Estado_Resultados_12M_');
    expect(routes).toEqual(['/reportes','/reportes']);
  } finally { nav.mockRestore(); blob.mockRestore(); download.mockRestore(); }
});
