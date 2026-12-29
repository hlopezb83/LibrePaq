import { expect, spyOn, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { Virtualizer } from '@tanstack/react-virtual';
import { AccountPickerDropdown } from '../src/components/account-picker/AccountPickerDropdown';
import type { Database } from '../src/lib/database.types';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import * as session from '../src/context/CompanyContext';
import * as auth from '../src/context/AuthContext';
import * as backend from '../src/lib/supabase';
import * as catalog from '../src/lib/librecarga/bancos';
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

test('El selector presenta ambos auxiliares y permite elegir el manual aunque esté vinculado el homónimo', async () => {
  const labels = etiquetasBancarias(company, accounts, { mappings: [mapping], status });
  const selected: string[] = [];
  // El DOM de pruebas no calcula el alto disponible de la lista virtual.
  const rowVirtualizer = new Virtualizer<HTMLDivElement, Element>({
    count: accounts.length, initialRect: { width: 320, height: 240 }, estimateSize: () => 66,
    getScrollElement: () => null, observeElementOffset: () => {}, observeElementRect: () => {}, scrollToFn: () => {},
  });
  await conPantalla(async p => {
    await p.render(<AccountPickerDropdown floatingRef={() => {}} floatingStyles={{}} listRef={{current:null}}
      listboxId="cuentas" query="" value={linked.id} highlightedIndex={0} setHighlightedIndex={() => {}}
      filteredAccounts={accounts} bankLabels={labels} rowVirtualizer={rowVirtualizer}
      onSelect={account => selected.push(account.id)}/>);
    const rows = Array.from(p.root.querySelectorAll('[role="listbox"] [role="option"]'));
    expect(rows).toHaveLength(2);
    for (const account of accounts) {
      const row = rows.find(r => r.textContent?.includes(account.code))!;
      expect(row.textContent).toContain(account.name);
      expect(row.textContent).toContain(account.currency);
      expect(row.textContent).toContain(labels.get(account.id)!);
      expect(row.getAttribute('aria-selected')).toBe(String(account.id === linked.id));
    }
    await p.click(rows.find(r => r.textContent?.includes(manual.code))!);
    expect(selected).toEqual([manual.id]);
    await p.render(<EtiquetasBancarias value={labels}>
      <AccountPickerCombobox accounts={accounts} value={manual.id} onChange={id => selected.push(id)}/>
    </EtiquetasBancarias>);
    const input = p.root.querySelector('input')!;
    await p.click(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(input.getAttribute('aria-controls') + '-opt-' + manual.id);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('Sin vínculo confirmado');
    expect(selected).toEqual([manual.id]);
  });
});

test('Una consulta por editor y empresa. Al perder permiso no se conserva la marca de LibreCarga', async () => {
  const state = ctx();
  const identity = screenState(() => auth.useAuth());
  const read = spyOn(catalog, 'bankCatalog').mockResolvedValue(status);
  const requests: URL[] = [];
  const local = createClient<Database>('http://127.0.0.1:9', 'local', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (url: RequestInfo | URL) => {
      requests.push(new URL(String(url)));
      return Response.json([mapping]);
    }, { preconnect: () => {} }) },
  });
  const maps = spyOn(backend, 'getRequiredSupabase').mockReturnValue(local);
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
      expect(requests).toHaveLength(1);
      expect(requests[0]!.pathname).toBe('/rest/v1/lc_mappings');
      expect(requests[0]!.searchParams.get('company_id')).toBe('eq.' + company);
      expect(requests[0]!.searchParams.get('key')).toBe('like.bank:%');
      expect(requests[0]!.searchParams.get('order')).toBe('key.asc');
      state.isReadOnlySupportMode = true;
      await p.render(<Editor open/>);
      expect(p.root.textContent).toBe('Vínculo sin verificar');
      expect(read).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(1);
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

test('Una póliza revisada y descuadrada muestra la diferencia absoluta sin confundirla con la aprobación', () => {
  const pol = { ...entry, reviewStatus: 'REVISADA' as const, isBalanced: false, totalCargos: 12, totalAbonos: 43.75 };
  const html = renderToStaticMarkup(<><RevisionPoliza pol={pol}/><CuadrePoliza pol={pol}/></>);
  expect(html).toContain('Revisada');
  expect(html).toContain('Descuadrada ($31.75)');
  expect(html).not.toMatch(/Aprobada|ratifica/i);
});
