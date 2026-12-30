import { expect, mock, spyOn, test } from 'bun:test';
import { act } from 'react';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { DEFAULT_DELIVERABLE_CONFIG } from '../src/lib/deliverable-branding';
import { useFlujosCapital } from '../src/views/reportes/FlujosCapitalTab';
import { useBalanza } from '../src/views/reportes/BalanzaTab';
import { useBalanceGeneral } from '../src/views/reportes/BalanceGeneralTab';
import { useResultadosComparativos } from '../src/views/reportes/EstadoResultadosTab';
import { conPantalla } from './piloto-dom';
import { common, current, prev, operador } from './operador-reportes-datos';

const segment = { id: 'seg', companyId: common.company.id, code: 'N', name: 'Norte', isActive: true };
const views = {
  Balanza: (props: typeof common) => {
    const s = useBalanza({ ...props, trialBalance: current.trialBalance });
    return { ...s, value: s.activeTrialBalance, selected: prev.trialBalance };
  },
  Balance: (props: typeof common) => {
    const s = useBalanceGeneral({ ...props, balanceSheet: current.balanceSheet, branding: {} });
    return { ...s, value: s.bs, selected: prev.balanceSheet };
  },
  Resultados: (props: typeof common) => {
    const s = useResultadosComparativos({ ...props, incomeStatement: current.incomeStatement, branding: {} });
    return { ...s, value: s.er, selected: prev.incomeStatement };
  }
};

for (const [title, useReport] of Object.entries(views)) {
  test(title + ' carga solo el segmento seleccionado y limpia el filtro al cambiar de empresa', () =>
    operador(async () => conPantalla(async p => {
      const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
      const list = mock<typeof localApiClient.listBusinessSegments>().mockResolvedValue([segment]);
      const read = mock<typeof localApiClient.getSegmentFinancialStatements>().mockResolvedValue(prev);
      const spies = [localApiClient, supabaseCloudApi].flatMap(api => [
        spyOn(api, 'listBusinessSegments').mockImplementation(list),
        spyOn(api, 'getSegmentFinancialStatements').mockImplementation(read)
      ]);
      let report!: ReturnType<typeof useReport>;
      function Observe({ id }: { id: string }) {
        report = useReport({ ...common, company: { ...common.company, id } });
        return null;
      }
      const show = (id: string) => p.render(<RouterContextProvider router={router}><Observe id={id}/></RouterContextProvider>);
      try {
        await show(segment.companyId);
        await p.esperar(() => report.segments.length === 1);
        expect(list.mock.calls).toEqual([[segment.companyId]]);
        expect(read).not.toHaveBeenCalled();
        const initial = report.value;
        await act(() => report.setSelectedSegmentId(segment.id));
        const key = ['reports', segment.companyId, 2026, 10, segment.id];
        await p.esperar(() => p.client.getQueryData(key) !== undefined && report.value !== initial);
        expect(report.value).toEqual(report.selected);
        expect(read.mock.calls).toEqual(title === 'Resultados'
          ? [[segment.companyId, 2026, 10, segment.id], [segment.companyId, 2026, 9, segment.id]]
          : [[segment.companyId, 2026, 10, segment.id]]);
        await show('otro-rfc');
        expect(report.selectedSegmentId).toBe('');
        expect(report.value).toEqual(initial);
        expect(list).toHaveBeenCalledWith('otro-rfc');
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }))
  );
}

test('Balance, resultados y flujos comparten membrete por empresa y periodo y respetan una firma explícita', () =>
  operador(async () => conPantalla(async p => {
    const loaded = { ...DEFAULT_DELIVERABLE_CONFIG, firmName: 'Despacho Norte', auditorName: 'López' };
    const load = mock<typeof localApiClient.loadDeliverableBranding>().mockResolvedValue(loaded);
    const spies = [localApiClient, supabaseCloudApi].flatMap(api => [
      spyOn(api, 'loadDeliverableBranding').mockImplementation(load),
      spyOn(api, 'listBusinessSegments').mockResolvedValue([])
    ]);
    let signatures: typeof loaded[] = [];
    function Observe({ periodo, branding }: { periodo: number; branding?: { auditorName: string } }) {
      const props = { ...common, periodo, branding };
      const balance = useBalanceGeneral({ ...props, balanceSheet: current.balanceSheet });
      const resultados = useResultadosComparativos({ ...props, incomeStatement: current.incomeStatement });
      useFlujosCapital({ ...props, trialBalance: current.trialBalance });
      signatures = [balance.sig, resultados.sig];
      return null;
    }
    try {
      await p.render(<Observe periodo={10} />);
      await p.esperar(() => signatures.every(s => s.auditorName === 'López'));
      expect(signatures).toEqual([loaded, loaded]);
      const manual = { auditorName: 'García' };
      await p.render(<Observe periodo={10} branding={manual} />);
      for (const sig of signatures) expect(sig).toEqual({ ...loaded, ...manual });
      await p.render(<Observe periodo={11} branding={manual} />);
      for (const sig of signatures) expect(sig).toEqual({ ...DEFAULT_DELIVERABLE_CONFIG, ...manual });
      expect(load.mock.calls).toEqual([[common.company.id, {
        organizationId: common.company.organizationId, year: 2026, period: 10
      }]]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }))
);
