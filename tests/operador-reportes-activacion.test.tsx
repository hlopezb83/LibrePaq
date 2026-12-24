import { expect, mock, spyOn, test } from 'bun:test';
import { act } from 'react';
import { conPantalla } from './piloto-dom';
import { exercise } from './fiscal-bancos-transiciones';
import { client, company, common, current, prev, operador, simulation } from './operador-reportes-datos';
import { useDatosReportes } from '../src/views/reportes/useDatosReportes';
import * as options from '../src/views/reportes/useOpcionesReportes';
import { useReportesManager } from '../src/views/reportes/useReportesManager';
import { EstadoResultadosTab } from '../src/views/reportes/EstadoResultadosTab';
import * as csv from '../src/views/reportes/reportesCsvExport';

function parametros(tab: ReturnType<typeof options.useOpcionesReportes>['activeTab']) {
  return { ...exercise(() => options.useOpcionesReportes(),[])[0]!, activeCompanyId: company.id,
    currentYear: 2026, currentPeriod: 10, activeTab: tab };
}

test('La activación de otro libro afecta sólo al ejercicio y la empresa de su ámbito', () =>
  operador(async ({ reports }) => {
    const params = parametros('BALANCE');
    await conPantalla(async p => {
      const id = company.id;
      const reset = [['sat-xml',id,'catalogo',2026],['diot',id,2026,10],['annual-tax',id,2026],
        ['fiscal-workpaper',id,2026,10]];
      const keep = [['sat-xml',id,'balanza',2025],['sat-xml','otra','catalogo',2026],['diot',id,2025,3],
        ['annual-tax','otra',2026],['reports',id,2026,10]];
      p.client.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
      for (const key of [...reset,...keep]) p.client.setQueryData(key,'vigente');
      reports.mockResolvedValueOnce({ ...current, simulation })
        .mockResolvedValueOnce({ ...current, simulation: { ...simulation, generation: 2 } });
      function Vista() {
        const state = useDatosReportes(params);
        return <span>{state.isLoading ? 'cargando' : state.data?.simulation?.generation}</span>;
      }
      await p.render(<Vista />);
      await p.esperar(() => p.root.textContent === '1');
      expect(reports).toHaveBeenCalledWith(id,2026,10,{ activeExercise: true });
      const activar = async (company: string, year: number) => act(async () => {
        window.dispatchEvent(new CustomEvent('lp:exercise-activated',{ detail: { company, year } }));
      });
      await activar('otra',2026);
      await activar(id,2026.5);
      expect(reports).toHaveBeenCalledTimes(1);
      for (const key of reset) expect(p.client.getQueryData(key)).toBe('vigente');
      await activar(id,2026);
      await p.esperar(() => p.root.textContent === '2');
      expect(reports).toHaveBeenCalledTimes(2);
      for (const key of reset) expect(p.client.getQueryData(key)).toBeUndefined();
      for (const key of keep) expect(p.client.getQueryData(key)).toBe('vigente');
      await p.render(null);
      await activar(id,2026);
      expect(reports).toHaveBeenCalledTimes(2);
    });
  }));

test('Flujos de capital rechaza un cierre simulado y reintenta el año anterior', () =>
  operador(async ({ reports }) => {
    const params = parametros('FLUJOS_CAPITAL');
    await conPantalla(async p => {
      const id = company.id;
      p.client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
      p.client.setQueryData(['reports',id,2026,10],current);
      p.client.setQueryData(['period-lock',id,2026,10],{ isLocked: true });
      const closing = { ...prev, ejercicio: 2025, periodo: 13 };
      p.client.setQueryData(['reports',id,2025,13],{ ...closing, simulation });
      reports.mockResolvedValue(closing);
      function Vista() {
        const state = useDatosReportes(params);
        return <button onClick={() => void state.refetch()}>{state.prevReports?.ejercicio}
          {state.isError && state.error?.message}</button>;
      }
      await p.render(<Vista/>);
      expect(p.root.textContent).toContain('cierre operativo');
      expect(p.root.textContent).not.toContain('2025');
      await p.click(p.root.querySelector('button')!);
      await p.esperar(() => p.root.textContent?.trim() === '2025');
      expect(reports.mock.calls).toEqual([[id,2025,13]]);
    });
  }));

test('Resultados bloquea el comparativo simulado en pantalla y en el CSV, sin bloquear al recuperarse', () =>
  operador(async () => {
    const params = parametros('RESULTADOS');
    await conPantalla(async p => {
      const id = company.id;
      p.client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
      p.client.setQueryData(['business-segments',id],[]);
      p.client.setQueryData(['reports',id,2026,9,''],{ ...prev, simulation });
      const context = mock((ctx: typeof params.resultadosExportContext) => { params.resultadosExportContext = ctx; });
      await p.render(<EstadoResultadosTab {...common} branding={{}} onExportContextChange={context}
        incomeStatement={current.incomeStatement}/>);
      expect(p.root.querySelector('[role="alert"]')?.textContent).toContain('datos operativos');
      expect(context.mock.calls[0]![0]).toMatchObject({ comparisonBlocked: true, data: null, prevMonthIncomeStatement: null });
      const opts = spyOn(options,'useOpcionesReportes').mockReturnValue(params);
      const csvFile = spyOn(csv,'exportActiveReportCsv').mockReturnValue('exportado');
      try {
        const manager = () => {
          const q = client();
          q.setQueryData(['reports',id,2026,10,'exercise-ledger'],current);
          return exercise(() => useReportesManager(),[],q)[0]!;
        };
        await manager().handleExportBalanzaCsv();
        expect(csvFile).not.toHaveBeenCalled();
        await act(async () => { p.client.setQueryData(['reports',id,2026,9,''],prev); });
        await p.esperar(() => !params.resultadosExportContext.comparisonBlocked);
        expect(p.root.querySelector('[role="alert"]')).toBeNull();
        await manager().handleExportBalanzaCsv();
        expect(csvFile).toHaveBeenCalledTimes(1);
        expect(csvFile.mock.calls[0]![0].prevMonthIncomeStatement).toEqual(prev.incomeStatement);
      } finally {
        opts.mockRestore();
        csvFile.mockRestore();
      }
    });
  }));
