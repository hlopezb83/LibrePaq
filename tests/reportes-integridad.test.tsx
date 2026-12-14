import { render } from './fiscal-bancos-render';
import { ExecutiveDeliverablePackageModal } from '../src/views/reportes/deliverables/ExecutiveDeliverablePackageModal';
import { expect, mock, spyOn, test } from 'bun:test';
import { exercise } from './fiscal-bancos-transiciones';
import { reportData } from './reportes-escenarios';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
import * as excel from '../src/lib/excel-export';
import * as csv from '../src/views/reportes/deliverables/deliverableCsvExport';
import { useExecutiveDeliverables } from '../src/views/reportes/deliverables/useExecutiveDeliverables';

const { common: { company }, client, agingData, prev, current, reconciliation } = reportData();
const opts = { company, year: 2026, period: 10, isOpen: true, onClose() {} };

function dossier() {
  const q = client();
  q.setDefaultOptions({ queries: { gcTime: Infinity, retry: false, retryOnMount: false, refetchOnMount: false } });
  const banks = current.trialBalance.filter(a => a.isAffectable && a.code.startsWith('102'));
  if (!banks.length) throw Error('Se requiere banco de prueba');
  const first = banks[0]!;
  const second = { ...first, id: 'banco-2', code: '102-TEST-2' };
  q.setQueryData(['reports', company.id, 2026, 10], { ...current, trialBalance: [first, second] });
  q.setQueryData(['reports', company.id, 2025, 13], prev);
  q.setQueryData(['cxc-cxp', company.id, '2026-10-31'], agingData);
  const snapshot = () => {
    const retain = spyOn(q, 'clear').mockImplementation(() => {});
    try { return exercise(() => useExecutiveDeliverables(opts), [], q)[0]!; }
    finally { retain.mockRestore(); }
  };
  snapshot();
  const query = q.getQueryCache().find({ queryKey: ['deliverables-bank-recon', company.id], exact: false });
  if (!query) throw Error('Sin consulta bancaria');
  return { query, snapshot, first, second, q };
}

test('Un error bancario parcial bloquea Excel y CSV hasta recuperar la segunda cuenta', async () => {
  const { query, snapshot, first, second, q } = dossier();
  if (!reconciliation) throw Error('Sin conciliación de prueba');
  const empty = {
    ...reconciliation, account: second, statementLines: [], bookMovements: [],
    summary: { ...reconciliation.summary, movimientosPendientesLibros: 0 },
  };
  const bank = mock<typeof localApiClient.getBankReconciliation>()
    .mockResolvedValueOnce(reconciliation).mockRejectedValueOnce(Error('Banco no disponible'));
  const mocks = [spyOn(supabaseCloudApi,'getBankReconciliation').mockImplementation(bank),
    spyOn(localApiClient,'getBankReconciliation').mockImplementation(bank)];
  const xlsx = spyOn(excel, 'exportDeliverablesXlsx').mockResolvedValue(true);
  const zip = spyOn(csv, 'exportAllDeliverablesCsv').mockReturnValue(true);
  try {
    await query.fetch().catch(() => undefined);
    expect(bank.mock.calls.map(call => call[1])).toEqual([first.id,second.id]);
    const failed = snapshot();
    expect(failed.isLoadingSecondary).toBe(false);
    await failed.handleExportAllXlsx();
    failed.handleExportAllCsv();
    expect(xlsx).toHaveBeenCalledTimes(0);
    expect(zip).toHaveBeenCalledTimes(0);
    expect(failed.exportBlocked).toBe(true);
    expect(failed.isErrorData).toBe(true);
    const retain = spyOn(q,'clear').mockImplementation(() => {});
    try {
      const html = render(<ExecutiveDeliverablePackageModal {...opts}/>, false, q);
      expect(html).toContain('No se pudieron calcular los entregables');
      expect(html).not.toContain('Conciliación Bancaria Bilateral');
      expect(html).toContain('quick-nif');
    } finally { retain.mockRestore(); }
    for (const invalid of [reconciliation, { ...empty, periodo: 9 }, { ...empty, ejercicio: 2025 }]) {
      bank.mockResolvedValueOnce(reconciliation).mockResolvedValueOnce(invalid);
      await query.fetch().catch(() => undefined);
      expect(snapshot().exportBlocked).toBe(true);
    }
    bank.mockResolvedValueOnce(reconciliation).mockResolvedValueOnce(empty);
    failed.refetchData();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(bank).toHaveBeenCalledTimes(10);
    const restored = snapshot();
    expect(restored.isErrorData).toBe(false);
    expect(restored.exportBlocked).toBe(false);
    expect(restored.bankReconciliations).toEqual([reconciliation,empty]);
    await restored.handleExportAllXlsx();
    restored.handleExportAllCsv();
    expect(xlsx).toHaveBeenCalledTimes(1);
    expect(zip).toHaveBeenCalledTimes(1);
  } finally {
    for (const method of mocks) method.mockRestore();
    xlsx.mockRestore();
    zip.mockRestore();
    q.clear();
  }
});

test('El resumen del libro conserva ventas del periodo y utilidad neta acumulada', () => {
  const sheet = excel.buildResumenEjecutivoSheetData({
    ...opts, reportsData: current, fiscalData: null, mesLabel: 'Octubre', selectedSegmentLabel: 'Logística',
  });
  const text = JSON.stringify(sheet);
  expect(text).toContain('Logística');
  expect(text).toContain('1840.23');
  expect(text).toContain('1721.24');
});
