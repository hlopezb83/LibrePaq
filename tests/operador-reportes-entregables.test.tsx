import { expect, spyOn, test } from 'bun:test';
import { exercise } from './fiscal-bancos-transiciones';
import { client, company, current, prev, operador, simulation, agingData } from './operador-reportes-datos';
import { useExecutiveDeliverables } from '../src/views/reportes/deliverables/useExecutiveDeliverables';
import * as packages from '../src/views/reportes/deliverables/deliverableDossierExport';
import * as summary from '../src/views/reportes/deliverables/deliverableSummaryText';

const params = { company, year: 2026, period: 10, isOpen: true, onClose() {} };
const ledger = { ...current, trialBalance: [] };
const closing = { ...prev, ejercicio: 2025, periodo: 13 };
function cache() {
  const q = client();
  q.setQueryData(['reports',company.id,2026,10],ledger);
  q.setQueryData(['reports',company.id,2025,13],closing);
  q.setQueryData(['cxc-cxp',company.id,'2026-10-31'],agingData);
  return q;
}
for (const data of [ledger,prev,closing]) {
  test('Expediente rechaza el corte simulado ' + data.ejercicio + '-' + data.periodo + ' y recupera sólo ese corte', () =>
    operador(async ({ reports, xlsx, exportCsv, save }) => {
      const q = cache();
      const key = ['reports',company.id,data.ejercicio,data.periodo];
      q.setQueryData(key,{ ...data, simulation });
      const retain = spyOn(q,'clear').mockImplementation(() => {});
      const resume = spyOn(summary,'generateDeliverableSummaryText').mockReturnValue('');
      const zip = spyOn(packages,'downloadDossierClosingZip').mockResolvedValue('test.zip');
      try {
        const dossier = () => exercise(() => useExecutiveDeliverables(params),[],q)[0]!;
        const d = dossier();
        expect(d.exportBlocked).toBe(true);
        expect(d.isErrorData).toBe(true);
        expect(d.dataError?.message).toContain('simulación');
        expect(d.reportsData).toBeUndefined();
        expect(d.prevMonthReportsData).toBeUndefined();
        expect(d.extendedStatements).toBeNull();
        await d.handlePrint();
        await d.handleExportAllXlsx();
        await d.handleExportAllCsv();
        await d.handleClosingZip();
        await d.handleCopyExecutiveSummary();
        for (const action of [save, xlsx, exportCsv, zip, resume]) expect(action).not.toHaveBeenCalled();

        reports.mockResolvedValue(data);
        d.refetchData();
        await new Promise(resolve => setTimeout(resolve,0));
        expect(reports.mock.calls).toEqual([[company.id,data.ejercicio,data.periodo]]);
        const recovered = dossier();
        expect(recovered.isErrorData).toBe(false);
        expect(recovered.exportBlocked).toBe(false);
        expect(recovered.extendedStatements).not.toBeNull();
        await recovered.handleClosingZip();
        expect(zip).toHaveBeenCalledTimes(1);
      } finally {
        resume.mockRestore();
        zip.mockRestore();
        retain.mockRestore();
        q.clear();
      }
    }));
}

test('El respaldo en CSV exige una segunda verificación del ejercicio después del fallo de Excel', () =>
  operador(async ({ guard, messages, xlsx, exportCsv }) => {
    const warn = spyOn(console,'warn').mockImplementation(() => {});
    try {
      const d = exercise(() => useExecutiveDeliverables(params),[],cache())[0]!;
      expect(d.exportBlocked).toBe(false);
      xlsx.mockRejectedValue(Error('XLSX no disponible'));
      guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Ejercicio reemplazado'));
      await d.handleExportAllXlsx();
      expect(guard.mock.calls).toEqual([[company.id,2026],[company.id,2026]]);
      expect(messages.warning).toHaveBeenCalledTimes(1);
      expect(messages.error.mock.calls[0]![0]).toContain('diario operativo');
      expect(exportCsv).not.toHaveBeenCalled();
      await d.handleExportAllXlsx();
      expect(exportCsv).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  }));

test('Excel y CSV exportan las mismas cifras, selección y firmas del expediente', () =>
  operador(async ({ xlsx, exportCsv }) => {
    const [, d] = exercise(() => useExecutiveDeliverables(params), [s => {
      s.setFirmName('Firma de octubre');
      s.setAuditorCedula('C-123');
      s.setHideZeroAccounts(true);
      s.setIncludeNifAging(false);
      s.setIncludeBalance(false);
    }], cache());
    await d!.handleExportAllCsv();
    await d!.handleExportAllXlsx();
    const [csv] = exportCsv.mock.calls[0]!;
    const [{ mesNombre, ...book }] = xlsx.mock.calls[0]!;
    expect(mesNombre).toMatch(/octubre/i);
    expect(book).toEqual(csv);
    expect(csv).toMatchObject({
      reportsData: ledger, prevMonthIncomeStatement: prev.incomeStatement, company, year:2026, period:10,
      hideZeroAccounts: true, includeBalance: false, includeNifAging: false, includeResultados: true,
      includeBalanza: true, includeCoverRatios: true, includeDia17: true,
      branding: { firmName: 'Firma de octubre', auditorCedula: 'C-123' }
    });
  }));
