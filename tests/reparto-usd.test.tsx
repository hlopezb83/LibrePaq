import { expect, spyOn, test } from 'bun:test';
import { getRequiredSupabase } from '../src/lib/supabase';
import { previewUsdDistribution } from '../src/lib/librecarga/reparto-usd';
import { ConciliacionContenido } from '../src/views/fiscal-bancos/ConciliacionContenido';
import { usePanelConciliacion } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { BankStatementTable } from '../src/views/fiscal-bancos/BankStatementTable';
import { ToastProvider } from '../src/context/ToastContext';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { bankProps, screenState } from './fiscal-bancos-render';
import { conPantalla, type Pantalla } from './piloto-dom';

const [sample] = SAMPLE_RECON.statementLines;
const account = { ...SAMPLE_ACCOUNT, currency: 'USD' as const };
const newLine = { ...sample!, id: 'usd-original', cargoBanco: 191.80 };
const full = { ...sample!, id: 'usd-total', cargoBanco: 191.80, usdApplied: 191.80 };
const partial = { ...sample!, id: 'usd-parcial', cargoBanco: 191.80, usdApplied: 179.80 };
const reconData = { ...SAMPLE_RECON, account, statementLines: [newLine, full, partial] };
const base = {
  lineId: newLine.id, accountCode: account.code, statementId: crypto.randomUUID(), statementVersion: 3,
  date: '2026-10-05', currency: 'USD', amount: '191.80', applied: '0.00', remaining: '191.80',
  direction: 'withdrawal',
};
const movement = {
  movementId: 'partida-especifica', journalId: 'poliza-existente', folio: 11, date: '2026-10-05',
  nominal: '179.80', mxn: '3037.58', rate: '16.8942', reference: 'Flete',
};
const plan = { ...base, afterRemaining: '12.00', revision: 'snapshot', selected: [movement] };
const approvedAt = '2026-10-15T11:30:00-06:00';
const evidence = 'PDF y referencia comprobados';
const reverseReason = 'Partida revaluada en revisión';

function button(p: Pantalla, label: string) {
  const result = Array.from(p.root.querySelectorAll('button')).find(b => b.textContent?.trim() === label);
  if (!result) throw Error('Falta el botón ' + label + ' en ' + p.root.textContent);
  return result;
}

function input(p: Pantalla, label: string) {
  const result = Array.from(p.root.querySelectorAll('label')).find(l => l.textContent?.trim() === label)?.querySelector('input');
  if (!result) throw Error('Falta el campo ' + label);
  return result;
}

function visible(p: Pantalla, text: string) {
  return p.esperar(() => Boolean(p.root.textContent?.includes(text)));
}

test('Bancos abre el reparto desde la línea USD y conserva motivo y solicitud en el reintento y la reversión', async () => {
  const writes: Record<string, unknown>[] = [];
  let ack: Record<string, unknown> | undefined;
  const searches: unknown[] = [];
  const rpc = spyOn(getRequiredSupabase(), 'rpc').mockImplementation(((name: string, args: Record<string, unknown>) => {
    const ok = (data: unknown) => Promise.resolve({ data, error: null });
    if (name === 'erp27_usd_distribution_candidates') {
      expect(args.p_line).toBe(newLine.id);
      searches.push(args.p_search);
      if (args.p_search === 'ausente') return ok({ ...base, candidates: [] });
      if (ack?.status === 'approved') return ok({ ...base, applied: '179.80', remaining: '12.00', candidates: [] });
      return ok({ ...base, candidates: [movement] });
    }
    if (name === 'erp27_usd_distribution_preview') {
      expect(args.p_company).toBe(account.companyId);
      if (args.p_line === 'previa-obsoleta') return Promise.resolve({ data: null, error: { message: 'BANK_USD_VERSION' } });
      expect(args.p_movements).toEqual([movement.movementId]);
      return ok(plan);
    }
    if (name === 'erp27_usd_distribution_apply') {
      writes.push(args);
      if (writes.length === 1) return Promise.resolve({ data: null, error: { message: 'conexión interrumpida' } });
      expect(args.p_revision).toBe(plan.revision);
      expect(args.p_line).toBe(newLine.id);
      expect(args.p_movements).toEqual([movement.movementId]);
      expect(args.p_reason).toBe(evidence);
      ack = { ...plan, requestId: args.p_request, reason: args.p_reason, approvedAt,
        status: 'approved', reversedAt: null, reverseReason: null };
      return ok(ack);
    }
    if (name === 'erp27_usd_distribution_reverse') {
      expect(args.p_request).toBe(ack?.requestId);
      expect(args.p_reason).toBe(reverseReason);
      ack = { ...ack, status: 'reversed', reversedAt: approvedAt, reverseReason };
      return ok(ack);
    }
    expect(name).toBe('erp27_usd_distribution_list');
    return ok(ack ? [ack] : []);
  }) as never);
  try {
    const state = screenState(() => usePanelConciliacion(bankProps()));
    await conPantalla(async p => {
      await p.render(<ToastProvider><ConciliacionContenido {...state} requiresReview bankAccounts={[account]}
        companyId={account.companyId} reconData={reconData} reconFormula={null}/></ToastProvider>);
      await p.click(button(p, 'Repartir USD'));
      await visible(p, 'Estado v3');
      await visible(p, 'Pendiente USD $12.00');
      await visible(p, 'Conciliado en USD');
      expect(button(p, 'Previsualizar reparto').disabled).toBe(true);
      const search = input(p, 'Buscar póliza, referencia o partida');
      await p.cambiar(search, '  ausente  ');
      await p.click(button(p, 'Buscar'));
      await visible(p, 'Sin partidas aprobadas con tipo de cambio comprobado');
      expect(searches).toEqual(['', 'ausente']);
      await p.cambiar(input(p, 'Buscar póliza, referencia o partida'), 'Flete');
      await p.click(button(p, 'Buscar'));
      await visible(p, 'Póliza 11 · Flete');

      const toSelect = p.root.querySelector('input[type="checkbox"]')!;
      await p.click(toSelect);
      expect(button(p, 'Previsualizar reparto').disabled).toBe(false);
      await p.click(toSelect);
      expect(button(p, 'Previsualizar reparto').disabled).toBe(true);
      await p.click(toSelect);
      await p.click(button(p, 'Previsualizar reparto'));
      await visible(p, 'Después quedarán');
      expect(button(p, 'Confirmar y conciliar partidas').disabled).toBe(true);
      await p.cambiar(input(p, 'Motivo del reparto'), evidence);
      await p.click(button(p, 'Confirmar y conciliar partidas'));
      await visible(p, 'No se pudo comprobar el reparto');
      await p.click(button(p, 'Confirmar y conciliar partidas'));
      await visible(p, 'Reparto aplicado.');
      await visible(p, evidence);
      expect(writes).toHaveLength(2);
      expect(writes[1]?.p_request).toBe(writes[0]?.p_request);

      await p.click(button(p, 'Revisar reversión'));
      await visible(p, 'Las pólizas se conservan.');
      await p.click(button(p, 'Cancelar'));
      expect(p.root.textContent).not.toContain('Motivo de la reversión');
      await p.click(button(p, 'Revisar reversión'));
      expect(button(p, 'Confirmar reversión').disabled).toBe(true);
      await p.cambiar(input(p, 'Motivo de la reversión'), reverseReason);
      await p.click(button(p, 'Confirmar reversión'));
      await visible(p, 'Se devolvió el importe al saldo de la línea.');
      await visible(p, reverseReason);
      await p.click(button(p, 'Cerrar'));
      expect(p.root.textContent).not.toContain('Reparto bancario en USD');
    });
    await expect(previewUsdDistribution(account.companyId, 'previa-obsoleta', [movement.movementId]))
      .rejects.toThrow('Obtén una nueva vista previa.');
  } finally { rpc.mockRestore(); }
});

test('el filtro de pendientes conserva el remanente USD y el cruce anterior no ofrece una reversión genérica', async () => {
  const opens: string[] = [];
  const callbacks = { isPeriodLocked: false, isCreatePolizaPending: false, isUnmatchPending: false,
    onUnmatchBankLine: () => { throw Error('No corresponde deshacer un cruce completo.'); } };
  await conPantalla(async p => {
    await p.render(<BankStatementTable {...callbacks} reconData={reconData} showOnlyPending
      onDistributeUsd={id => opens.push(id)}/>);
    expect(p.root.textContent).not.toContain('Conciliado en USD');
    await p.click(button(p, 'Continuar reparto USD'));
    expect(opens).toEqual([partial.id]);
    await p.render(<BankStatementTable {...callbacks} reconData={reconData} />);
    await visible(p, 'Usa el acuse del reparto USD.');
    await p.render(<BankStatementTable {...callbacks} isPeriodLocked reconData={reconData}
      onDistributeUsd={id => opens.push(id)}/>);
    const details = Array.from(p.root.querySelectorAll('button')).filter(b => b.textContent === 'Ver reparto USD');
    expect(details).toHaveLength(3);
    expect(details.filter(b => !b.disabled)).toHaveLength(2);
  });
});
