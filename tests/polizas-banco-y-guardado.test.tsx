import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import * as session from '../src/context/CompanyContext';
import * as auth from '../src/context/AuthContext';
import * as backend from '../src/lib/supabase';
import * as catalog from '../src/lib/librecarga/bancos';
import * as pagination from '../src/lib/supabase/supabase-pagination';
import * as impact from '../src/lib/aviso-cruces';
import { etiquetasBancarias, useBancosVinculados } from '../src/views/polizas/useBancosVinculados';
import { AccountPickerCombobox, EtiquetasBancarias } from '../src/components/account-picker/AccountPickerCombobox';
import { useAvisoCruces } from '../src/views/polizas/AvisoCruces';
import { CuadrePoliza, RevisionPoliza } from '../src/views/polizas/EstadoDePoliza';
import { conPantalla } from './piloto-dom';
import { screenState } from './fiscal-bancos-render';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, receipt, scope } from './conciliacion-contexto-datos';

const { company, actor } = scope;
const linked = data.account;
const manual = { ...linked, id: 'manual', code: '102-01-099' };
const accounts = [manual, linked];
const bank = { bank: 'BBVA' as const, last4: '1234', currency: linked.currency, bankId: receipt.bankId };
const status: catalog.SourceStatus = {
  connected: true, authorized: true, pilot: true, paused: true, suspended: false, accounts: [bank],
  receivedAt: receipt.receivedAt, lastContactAt: null, queued: null, failed: null,
};
const mapping = { company_id: company, key: 'bank:' + bank.bankId, account_id: linked.id, segment_id: null };
const expected = 'Vinculada a LibreCarga · BBVA •1234';
const ctx = () => {
  const model = screenState(() => session.useCompany());
  return { ...model, activeCompanyId: company, actorId: actor, effectiveCompanyRole: 'CONTADOR' as const,
    activeCompany: { ...model.activeCompany!, id: company, libreCargaEnabled: true } };
};

test('Las cuentas homónimas se distinguen por identidad, moneda y equivalencia vigente', () => {
  const labels = etiquetasBancarias(company, accounts, { mappings: [mapping], status });
  expect(labels.get(linked.id)).toBe(expected);
  expect(labels.get(manual.id)).toBe('Sin vínculo confirmado');
  for (const account of accounts) {
    const html = renderToStaticMarkup(<EtiquetasBancarias value={labels}>
      <AccountPickerCombobox accounts={accounts} value={account.id} onChange={() => {}}/>
    </EtiquetasBancarias>);
    expect(html).toContain('aria-describedby');
    expect(html).toContain(account.code);
    expect(html).toContain(account.name);
    expect(html).toContain(account.currency);
    expect(html.includes(expected)).toBe(account.id === linked.id);
  }
  for (const mappings of [[], [mapping, { ...mapping, account_id: manual.id }], [{ ...mapping, company_id: 'otra' }],
    [mapping, { ...mapping, key: 'bank:otro' }]]) {
    expect(etiquetasBancarias(company, accounts, { status, mappings }).get(linked.id)).not.toBe(expected);
  }
  for (const altered of [{ ...linked, currency: 'USD' as const }, { ...linked, bankEligibility: 'suspended' as const },
    { ...linked, bankEligibility: 'verified' as const, bankSourceId: 'otro' }]) {
    expect(etiquetasBancarias(company, [altered], { status, mappings: [mapping] }).get(linked.id)).not.toBe(expected);
  }
});

test('Una consulta por editor y empresa. Al perder permiso no se conserva la marca de LibreCarga', async () => {
  const state = ctx();
  const identity = screenState(() => auth.useAuth());
  const read = spyOn(catalog, 'bankCatalog').mockResolvedValue(status);
  const maps = spyOn(pagination, 'fetchAllRows').mockResolvedValue([mapping]);
  const spies = [read, maps, spyOn(session, 'useOptionalCompany').mockReturnValue(state),
    spyOn(backend, 'isCloudBackendActive').mockReturnValue(true),
    spyOn(auth, 'useOptionalAuth').mockReturnValue({ ...identity, user: { ...identity.user!, id: actor },
      loading: false, hasAdminAccess: false })];
  function Editor({ open }: { open: boolean }) {
    const labels = useBancosVinculados(company, accounts, open);
    return <output>{labels.get(linked.id)}</output>;
  }
  try {
    await conPantalla(async p => {
      await p.render(<Editor open={false}/>);
      expect(read).not.toHaveBeenCalled();
      await p.render(<Editor open/>);
      await visible(p, expected);
      expect(read).toHaveBeenCalledTimes(1);
      expect(maps).toHaveBeenCalledTimes(1);
      state.isReadOnlySupportMode = true;
      await p.render(<Editor open/>);
      expect(p.root.textContent).toBe('Vínculo sin verificar');
      expect(read).toHaveBeenCalledTimes(1);
    });
  } finally { spies.forEach(s => s.mockRestore()); }
});

test('Alta manual con banco. El enlace abre el folio real y el cruce solo se consulta a petición', async () => {
  const state = ctx();
  const pol = { ...entry, origin: 'MANUAL' as const, movements: entry.movements.map((m, i) =>
    i ? { ...m, accountId: linked.id, accountCode: linked.code, accountName: linked.name } :
      { ...m, accountCode: '201-01-001' }) };
  const read = spyOn(impact, 'consultarCruces').mockResolvedValue({ status: 'denied' });
  const spies = [read, spyOn(session, 'useOptionalCompany').mockReturnValue(state)];
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']}) });
  function Form() {
    const panel = useAvisoCruces({ activeCompanyId: company, currentYear: 2026, currentPeriod: 10, editorSessionId: 1,
      isEditorOpen: false, editingPolizaId: null, isEditorPeriodLocked: false, editingFolio: undefined,
      tipo: pol.tipo, fecha: pol.fecha, concepto: pol.concepto, movements: [], initialSnapshot: null, cfdiUuids: [] });
    return <>{panel.result}<button onClick={() => void panel.save(async () => pol)}>Guardar</button></>;
  }
  try {
    await conPantalla(async p => {
      const render = () => p.render(<RouterContextProvider router={router}><Form /></RouterContextProvider>);
      await render();
      await p.click(button(p, 'Guardar'));
      await visible(p, 'Sin consultar');
      expect(read).not.toHaveBeenCalled();
      expect(p.root.textContent).toContain('Cuadrada');
      expect(p.root.textContent).toContain('Aprobada');
      expect(p.root.textContent).not.toMatch(/ratifica/i);
      const link = p.root.querySelector('a')!;
      expect(link.textContent).toBe('Ver póliza');
      const query = router.options.parseSearch!(new URL(link.href).search);
      expect(query).toMatchObject({ companyId: company, polizaId: pol.id, periodo: '10', ejercicio: '2026' });
      await p.click(button(p, 'Consultar cruce'));
      await visible(p, 'Sin acceso');
      expect(p.root.textContent).not.toContain('Por conciliar');
      state.actorId = 'otro';
      await render();
      expect(p.root.querySelector('a')).toBeNull();
    });
  } finally { spies.forEach(s => s.mockRestore()); }
});

test('Un borrador con partidas por clasificar conserva sus dos advertencias', () => {
  const pol = { ...entry, reviewStatus: 'BORRADOR' as const };
  const html = renderToStaticMarkup(<><RevisionPoliza pol={pol}/><CuadrePoliza pol={pol}/></>);
  expect(html).toContain('Borrador');
  expect(html).toContain('partidas por clasificar');
  expect(html).not.toMatch(/Cuadrada|Aprobada|ratifica/i);
});
