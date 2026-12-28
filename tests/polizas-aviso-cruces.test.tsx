import { expect, mock, spyOn, test } from 'bun:test';
import { act, useState } from 'react';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { useAvisoCruces } from '../src/views/polizas/AvisoCruces';
import * as lookup from '../src/lib/aviso-cruces';
import * as session from '../src/context/CompanyContext';
import { screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';

const empty = { status: 'verified' as const, company: 'qa', journal: 'income', individual: 0,
  grouped: 0, otherJournals: 0, revision: '0'.repeat(64) };
const group = { ...empty, individual: 1, grouped: 2, otherJournals: 1, revision: '1'.repeat(64) };
const draft = { activeCompanyId: 'qa', currentYear: 2026, currentPeriod: 8, editingFolio: 5,
  isEditorPeriodLocked: false, editorSessionId: 1, tipo: 'INGRESO' as const, fecha: '2026-08-14',
  concepto: 'Prueba', cfdiUuids: [], movements: [], initialSnapshot: null };

function Form({ commit, period = 8 }: { commit: () => Promise<void>; period?: number }) {
  const [open, setOpen] = useState(true);
  const panel = useAvisoCruces({ ...draft, currentPeriod: period, isEditorOpen: open,
    editingPolizaId: open ? 'income' : null });
  return <>{panel.warning}{panel.result}
    {open && <button id="save" onClick={() => void panel.save(async () => {
      await commit();
      setOpen(false);
    }).catch(() => {})}>Guardar cambios</button>}
  </>;
}

const base = () => ({ ...screenState(() => session.useCompany()), actorId: 'actor', activeCompanyId: 'qa',
  isRoleResolving: false, isReadOnlyClient: false, isReadOnlySupportMode: false });

test('El aviso distingue líneas directas y agrupadas, pide confirmación y muestra la lectura posterior', async () => {
  const ctx = spyOn(session, 'useOptionalCompany').mockReturnValue(base());
  const rpc = spyOn(lookup, 'consultarCruces').mockResolvedValueOnce(group).mockResolvedValueOnce(group).mockResolvedValue(empty);
  const commit = mock(async () => {});
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={router}><Form commit={commit}/></RouterContextProvider>);
      expect(p.root.textContent).toContain('1 línea individual · 2 líneas agrupadas · 1 póliza adicional vinculada');
      await p.click(p.root.querySelector('#save')!);
      expect(commit).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(p.root.querySelector('input'));
      await p.click(p.root.querySelector('input')!);
      await p.click(p.root.querySelector('#save')!);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledTimes(3);
      expect(p.root.textContent).toContain('Antes de guardar');
      expect(p.root.textContent).toContain('No se encontraron cruces');
      expect(p.root.querySelector('a')?.href).toContain('/fiscal-bancos?tab=CONCILIACION');
    });
  } finally { ctx.mockRestore(); rpc.mockRestore(); }
});

for (const status of ['denied', 'unavailable', 'stale'] as const) {
  test('Un resultado ' + status + ' no equivale a ausencia de cruces ni permite guardar directamente', async () => {
    const ctx = spyOn(session, 'useOptionalCompany').mockReturnValue(base());
    const rpc = spyOn(lookup, 'consultarCruces').mockResolvedValue({ status });
    const commit = mock(async () => {});
    try {
      await conPantalla(async p => {
        await p.render(<Form commit={commit}/>);
        expect(p.root.textContent).not.toContain('No se encontraron');
        await p.click(p.root.querySelector('#save')!);
        expect(commit).not.toHaveBeenCalled();
        if (status === 'stale') { expect(p.root.querySelector('input')).toBeNull(); return; }
        await p.click(p.root.querySelector('input')!);
        await p.click(p.root.querySelector('#save')!);
        expect(commit).toHaveBeenCalledTimes(1);
        expect(p.root.textContent).toContain('Revisa la conciliación');
        expect(p.root.querySelector('a')).toBeNull();
      });
    } finally { ctx.mockRestore(); rpc.mockRestore(); }
  });
}

test('Releer detecta un cruce nuevo y un reemplazo con el mismo número de partidas', async () => {
  const ctx = spyOn(session, 'useOptionalCompany').mockReturnValue(base());
  const rpc = spyOn(lookup, 'consultarCruces').mockResolvedValueOnce(empty).mockResolvedValueOnce(group)
    .mockResolvedValue({ ...group, revision: '2'.repeat(64) });
  const commit = mock(async () => {});
  try {
    await conPantalla(async p => {
      await p.render(<Form commit={commit}/>);
      expect(p.root.querySelector('input')).toBeNull();
      await p.click(p.root.querySelector('#save')!);
      expect(p.root.textContent).toContain('Cambió la verificación');
      await p.click(p.root.querySelector('input')!);
      await p.click(p.root.querySelector('#save')!);
      expect(commit).not.toHaveBeenCalled();
      expect(p.root.querySelector('input')?.checked).toBeFalse();
    });
  } finally { ctx.mockRestore(); rpc.mockRestore(); }
});

test('El cambio de periodo descarta la verificación en vuelo y el fallo de guardado no muestra éxito', async () => {
  const ctx = spyOn(session, 'useOptionalCompany').mockReturnValue(base());
  let finish!: (v: lookup.Impact) => void;
  const delayed = new Promise<lookup.Impact>(resolve => { finish = resolve; });
  const rpc = spyOn(lookup, 'consultarCruces').mockResolvedValueOnce(empty).mockReturnValueOnce(delayed)
    .mockResolvedValue(empty);
  const commit = mock(async () => { throw Error('Periodo cerrado'); });
  try {
    await conPantalla(async p => {
      await p.render(<Form commit={commit}/>);
      await p.click(p.root.querySelector('#save')!);
      await p.render(<Form commit={commit} period={9}/>);
      await act(async () => { finish(empty); });
      expect(commit).not.toHaveBeenCalled();
      await p.click(p.root.querySelector('#save')!);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(p.root.textContent).not.toContain('Cambios guardados');
    });
  } finally { ctx.mockRestore(); rpc.mockRestore(); }
});

test('No se muestran datos de un usuario anterior al cambiar de rol, empresa o identidad', async () => {
  const actor = base();
  const ctx = spyOn(session, 'useOptionalCompany').mockReturnValue(actor);
  const rpc = spyOn(lookup, 'consultarCruces').mockResolvedValueOnce(group).mockResolvedValue({ status: 'denied' });
  const commit = mock(async () => {});
  try {
    await conPantalla(async p => {
      await p.render(<Form commit={commit}/>);
      await p.click(p.root.querySelector('input')!);
      ctx.mockReturnValue({ ...actor, isReadOnlySupportMode: true });
      await p.render(<Form commit={commit}/>);
      expect(p.root.querySelector('input')).toBeNull();
      expect(p.root.textContent).not.toContain('agrupadas');
      ctx.mockReturnValue({ ...actor, activeCompanyId: 'otra' });
      await p.render(<Form commit={commit}/>);
      await p.click(p.root.querySelector('#save')!);
      expect(rpc).toHaveBeenCalledTimes(1);
      ctx.mockReturnValue({ ...actor, actorId: 'otro' });
      await p.render(<Form commit={commit}/>);
      expect(p.root.querySelector('input')?.checked).toBeFalse();
      await p.click(p.root.querySelector('#save')!);
      expect(commit).not.toHaveBeenCalled();
    });
  } finally { ctx.mockRestore(); rpc.mockRestore(); }
});
