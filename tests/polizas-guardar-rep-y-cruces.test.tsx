import { expect, mock, spyOn, test } from 'bun:test';
import { useState } from 'react';
import * as session from '../src/context/CompanyContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import * as alerts from '../src/context/ToastContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as bank from '../src/lib/aviso-cruces';
import { PolizasView } from '../src/views/PolizasView';
import * as manager from '../src/views/polizas/usePolizasManager';
import { journalSnapshot } from '../src/views/polizas/soporteRep';
import { PolizaEditorModal, type DraftMovement } from '../src/views/polizas/PolizaEditorModal';
import { controls } from './fiscal-bancos-elementos';
import { screenState } from './fiscal-bancos-render';
import { entry, scope } from './conciliacion-contexto-datos';
import { makeCfdi } from './cfdi-escenarios';
import { conPantalla } from './piloto-dom';

// Montar el aviso y el mismo onSave que la vista pasa al editor, con lecturas y persistencia simuladas.
function Editor() {
  const modal = controls(PolizasView(), PolizaEditorModal)[0]!;
  return <>{modal.avisoCruces}
    <button id="guardar" onClick={modal.actions.onSave} disabled={modal.context.isPendingSave}>Guardar</button>
  </>;
}

test('El guardado del editor exige validar el REP y aceptar el cruce antes de persistir una sola vez', async () => {
  const seed = screenState(manager.usePolizasManager);
  const ctx = { ...screenState(() => session.useCompany()), activeCompanyId: scope.company, actorId: scope.actor };
  const journal = { ...entry, tipo: 'INGRESO' as const, folio: 5, periodo: 8, fecha: '2026-08-14' };
  const initial = journalSnapshot(journal);
  const replacement = '22222222-2222-4222-8222-222222222222';
  const old = makeCfdi({ companyId: scope.company, id: 'p21', uuid: journal.cfdiUuid!, serie: 'P', folio: '21',
    tipoComprobante: 'P', direction: 'EMITIDO', fechaPago: journal.fecha, fecha: '2026-08-19',
    polizaId: journal.id, statusSat: 'CANCELADO', repSustituto: { uuid: replacement, folio: 'P187', polizaId: null } });
  const next = makeCfdi({ ...old, id: 'p187', uuid: replacement, folio: '187', fecha: '2026-12-28',
    polizaId: null, statusSat: 'VIGENTE', repSustituto: null });
  const docs = [old, next];
  const trace: string[] = [];
  const commit = mock(async (_uuids: string[], _lines: DraftMovement[]) => {
    trace.push('guardar');
    return { updated: true };
  });
  const toast = screenState(() => alerts.useToast());
  const spies = [
    spyOn(alerts, 'useToast').mockReturnValue(toast),
    spyOn(session, 'useOptionalCompany').mockReturnValue(ctx),
    spyOn(bank, 'consultarCruces').mockImplementation(async () => {
      trace.push('cruces');
      return { status: 'verified', company: scope.company, journal: journal.id, individual: 0, grouped: 1,
        otherJournals: 0, revision: '0'.repeat(64) };
    }),
    ...[localApiClient, supabaseCloudApi].flatMap(api => [
      spyOn(api, 'getVaultRows').mockImplementation(async (_, ids) => {
        if (ids.includes(next.id)) trace.push('rep');
        return docs.filter(doc => ids.includes(doc.id));
      }),
      spyOn(api, 'getJournalRows').mockResolvedValue([journal])
    ]),
    spyOn(manager, 'usePolizasManager').mockImplementation(() => {
      const [movements, setMovements] = useState<DraftMovement[]>(initial.movements);
      const [cfdiUuids, setCfdiUuids] = useState(initial.cfdiUuids);
      return { ...seed, ...initial, currentYear: 2026, currentPeriod: 8, activeCompanyId: scope.company,
        initialSnapshot: initial, editingPolizaId: journal.id, isEditorOpen: true, isEditorPeriodLocked: false,
        isBalanced: true, cfdis: docs, polizas: [journal], movements, setMovements, cfdiUuids, setCfdiUuids,
        savePolizaMutation: { ...seed.savePolizaMutation, mutateAsync: () => commit(cfdiUuids, movements) } };
    })
  ];
  try {
    await conPantalla(async p => {
      await p.render(<UIModalProvider><Editor /></UIModalProvider>);
      await p.esperar(() => !!p.root.querySelector('section button'));
      await p.click(p.root.querySelector('section button')!);
      expect(p.root.textContent).toContain('Cambio preparado');
      trace.length = 0;
      await p.click(p.root.querySelector('#guardar')!);
      expect(trace).toEqual(['rep']);
      expect(p.root.textContent).toContain('Confirma que revisaste el riesgo');
      await p.click(p.root.querySelector('input')!);
      await p.click(p.root.querySelector('#guardar')!);
      expect(trace).toEqual(['rep', 'rep', 'cruces', 'guardar', 'cruces']);
      expect(commit).toHaveBeenCalledTimes(1);
      const [keys, lines] = commit.mock.calls[0]!;
      expect(keys).toEqual([replacement]);
      expect(lines.map(line => line.cfdiUuid)).toEqual([replacement, replacement]);
    });
  } finally { spies.forEach(spy => spy.mockRestore()); }
});
