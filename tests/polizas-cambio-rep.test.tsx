import { expect, mock, spyOn, test } from 'bun:test';
import { useRef, useState } from 'react';
import * as session from '../src/context/CompanyContext';
import * as alerts from '../src/context/ToastContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { changeSupport, journalSnapshot, locatePairs, pendingReason, verifySupport } from '../src/views/polizas/soporteRep';
import { useCambioRep } from '../src/views/polizas/CambioRep';
import type { DraftMovement } from '../src/views/polizas/poliza-editor.types';
import { makeCfdi } from './cfdi-escenarios';
import { entry, scope } from './conciliacion-contexto-datos';
import { screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';

const old = '11111111-1111-4111-8111-11111111111A';
const target = '22222222-2222-4222-8222-22222222222B';
const invoice = '33333333-3333-4333-8333-33333333333C';
const original = makeCfdi({ uuid: old, serie: 'P', folio: '21', fecha: '2026-08-19', fechaPago: '2026-08-14',
  tipoComprobante: 'P', direction: 'EMITIDO', companyId: scope.company, statusSat: 'CANCELADO', polizaId: entry.id,
  repSustituto: { uuid: target, folio: 'P187', polizaId: null } });
const next = makeCfdi({ ...original, id: 'new', uuid: target, folio: '187', fecha: '2026-12-28',
  statusSat: 'VIGENTE', total: 1158.11, repSustituto: null, polizaId: null });
const docs = [original, next];
const journal = { ...entry, tipo: 'INGRESO' as const, folio: 5, periodo: 8, fecha: '2026-08-14',
  cfdiUuid: invoice, cfdiUuids: [invoice, old],
  movements: entry.movements.map((m, i) => ({ ...m, cfdiUuid: i ? old.toLowerCase() : invoice })) };
const initial = journalSnapshot(journal);
const changed = changeSupport(initial, old, target)!;
const draft = { ...initial, ...changed };

test('La sustitución no mueve la factura principal ni recalcula las partidas. Deshacer restaura el soporte', () => {
  expect(changed.cfdiUuids).toEqual([invoice, target]);
  expect(changed.movements[0]).toBe(initial.movements[0]!);
  expect(changed.movements[1]).toEqual({ ...initial.movements[1]!, cfdiUuid: target });
  expect(changeSupport(draft, old, target)).toBeNull();
  expect(changeSupport(draft, target, old)).toEqual({ movements: initial.movements, cfdiUuids: initial.cfdiUuids });
  expect(changeSupport({ ...initial, cfdiUuids: [old, target] }, old, target)).toBeNull();
});

test('Revisión si la baja sigue pendiente, hay más de un sustituto o el pago corresponde a otro periodo', () => {
  expect(pendingReason({ original, next }, journal, 2026)).toBe('');
  expect(pendingReason({ original: { ...original, statusSat: 'VIGENTE' }, next }, journal, 2026)).toContain('baja');
  expect(pendingReason({ original, next: { ...next, fechaPago: '2026-07-14' } }, journal, 2026)).toContain('mes');
  expect(pendingReason({ original, next }, journal, 2025)).toContain('ejercicio');
  for (const n of [{ ...next, companyId: 'otra' }, { ...next, polizaId: 'otra' }, { ...next, repSustituto: original.repSustituto },
    { ...next, statusSat: 'CANCELADO' as const }, { ...next, emisorRfc: 'OTRO' }]) {
    expect(pendingReason({ original, next: n }, journal, 2026)).not.toBe('');
  }
  expect(locatePairs(docs, [...docs, next])[0]?.next).toBeUndefined();
  expect(locatePairs(docs, [original, { ...next, companyId: 'otra' }])[0]?.next).toBeUndefined();
});

test('Se verifica el vínculo al guardar. Ante respuesta incierta se reconoce la misma póliza ya actualizada', () => {
  const pairs = locatePairs(docs, docs);
  expect(verifySupport(journal, journal, pairs, docs, draft, 2026)).toBe('ready');
  for (const p of [{ ...journal, companyId: 'otra' }, { ...journal, periodo: 7 }, { ...journal, concepto: 'edición posterior' }]) {
    expect(() => verifySupport(journal, p, pairs, docs, draft, 2026)).toThrow();
  }
  const linked = { ...journal, cfdiUuids: changed.cfdiUuids, movements: journal.movements.map((m, i) =>
    i ? { ...m, cfdiUuid: target } : m) };
  const final = [{ ...original, polizaId: null }, { ...next, polizaId: journal.id }];
  expect(verifySupport(journal, linked, pairs, final, draft, 2026)).toBe('applied');
  expect(() => verifySupport(journal, linked, pairs, docs, draft, 2026)).toThrow();
  expect(() => verifySupport(journal, journal, pairs, [{ ...original, repSustituto: null }, next], draft, 2026)).toThrow();
});

function Editor({ save, locked = false }: { save: () => Promise<void>; locked?: boolean }) {
  const [movements, setMovements] = useState<DraftMovement[]>(initial.movements);
  const [cfdiUuids, setCfdiUuids] = useState(initial.cfdiUuids);
  const [error, setFormError] = useState<string | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(true);
  const rep = useCambioRep({ ...initial, movements, setMovements, cfdiUuids, setCfdiUuids, setFormError,
    dialogRef: useRef<HTMLDialogElement>(null), activeCompanyId: scope.company, currentYear: 2026, currentPeriod: 8,
    editingPolizaId: journal.id, editorSessionId: 1, initialSnapshot: initial, isEditorOpen, setIsEditorOpen,
    isEditorPeriodLocked: locked, polizas: [journal], cfdis: docs }, false);
  return <>{rep.panel}<output>{cfdiUuids.join()} / {movements[1]?.cfdiUuid}</output>{error}
    <button id="save" onClick={() => void rep.save(save)}>Guardar</button></>;
}

test('El editor sólo prepara el cambio, permite deshacer y detecta una baja que cambió antes de guardar', async () => {
  const ctx = { ...screenState(() => session.useCompany()), actorId: scope.actor, activeCompanyId: scope.company,
    isReadOnlySupportMode: false, isReadOnlyClient: false, isRoleResolving: false };
  const toast = screenState(() => alerts.useToast());
  const save = mock(async () => {});
  let cancelled = true;
  const spies = [spyOn(session, 'useOptionalCompany').mockReturnValue(ctx), spyOn(alerts, 'useToast').mockReturnValue(toast),
    ...[localApiClient, supabaseCloudApi].flatMap(api => [
      spyOn(api, 'getVaultRows').mockImplementation(async (_, ids) => docs.filter(d => ids.includes(d.id))
        .map(d => !cancelled && d === original ? { ...d, statusSat: 'VIGENTE' as const } : d)),
      spyOn(api, 'getJournalRows').mockResolvedValue([journal])
    ])];
  try {
    await conPantalla(async p => {
      await p.render(<Editor save={save} locked/>);
      await p.esperar(() => !!p.root.querySelector('section'));
      expect(p.root.textContent).toContain('Solo consulta');
      expect(p.root.querySelector('section button')).toBeNull();
      await p.render(<Editor save={save}/>);
      await p.esperar(() => !!p.root.querySelector('section button'));
      expect(p.root.textContent).toContain('INGRESO 5 · P21 → P187');
      expect(p.root.textContent).toContain('partida 2');
      const swap = () => p.click(p.root.querySelector('section button')!);
      await swap();
      expect(save).not.toHaveBeenCalled();
      expect(p.root.querySelector('output')?.textContent).toBe(invoice + ',' + target + ' / ' + target);
      await swap();
      expect(p.root.querySelector('output')?.textContent).toContain(old);
      await swap();
      cancelled = false;
      await p.click(p.root.querySelector('#save')!);
      expect(p.root.textContent).toContain('No fue posible confirmar');
      expect(save).not.toHaveBeenCalled();
      cancelled = true;
      await p.click(p.root.querySelector('#save')!);
      expect(save).toHaveBeenCalledTimes(1);
    });
  } finally { spies.forEach(s => s.mockRestore()); }
});
