import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as companyContext from '../src/context/CompanyContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as verificacion from '../src/lib/supabase/supabase-bank-validation';
import * as files from '../src/lib/librecarga/estados';
import { bankTargetSearch } from '../src/lib/consulta-bancaria';
import { VistaFiscal } from '../src/views/VistaFiscal';
import { useVistaFiscal } from '../src/views/DiotBancosView';
import { EstadoPartidas } from '../src/views/fiscal-bancos/EstadoPartidas';
import { render, screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, invoice, receipt, scope, source } from './conciliacion-contexto-datos';
import { SAMPLE_RECON } from './fiscal-bancos-datos';

test('La cédula distingue un estado totalmente conciliado de un estado sin movimientos', () => {
  const label = 'Movimientos vinculados (0 pendientes)';
  const summary = { ...data.summary, movimientosPendientesBanco:0, movimientosPendientesLibros:0,
    movimientosConciliados:data.statementLines.length };
  expect(render(<EstadoPartidas reconData={{...data,summary}} pendingTotal={0} allMatched/>)).toContain(label);
  expect(render(<EstadoPartidas reconData={{...data,statementLines:[]}} pendingTotal={0} allMatched={false}/>)).not.toContain(label);
});

test('Del acuse al auxiliar en consulta sin cambiar febrero, sin altas, con búsqueda por CFDI y comparación reversible', async () => {
  const model = screenState(useVistaFiscal);
  const raw = bankTargetSearch(scope, receipt).consultaBanco;
  const router = createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
  const view = (bank: boolean) => <RouterContextProvider router={router}>
    <VistaFiscal {...model} verifyMode activeCompanyId={scope.company} currentYear={2026} currentPeriod={2}
      localBank={raw} safeActiveTab="CONCILIACION" permissions={{bank,review:false,legacy:false}}
      isPartnerPortal={false} reviewActor={scope.actor} isReadOnlyClient={false} returnToReceipt />
  </RouterContextProvider>;
  const list = spyOn(inbox, 'receivedStatements').mockResolvedValue([[receipt]]);
  const lines = spyOn(files, 'statementLines').mockResolvedValue(source);
  const pdf = spyOn(files, 'statementPdf').mockResolvedValue(new Blob(['prueba'], {type:'application/pdf'}));
  const spies = [localApiClient, supabaseCloudApi].flatMap(api => [
    spyOn(api, 'getBankReconciliation').mockResolvedValue(data),
    spyOn(api, 'getCfdis').mockResolvedValue([invoice]),
    spyOn(api, 'getCfdiXml').mockResolvedValue(''),
    spyOn(api, 'getPolizas').mockResolvedValue([entry]),
  ]);
  try {
    await conPantalla(async p => {
      await p.render(view(false));
      await visible(p, 'No se pudo validar');
      expect(p.root.querySelector('a[href*="mesBanco"]')).toBeNull();
      expect(list).not.toHaveBeenCalled();
      await p.render(view(true));
      await visible(p, 'Servicios Litoral');
      expect(list.mock.calls[0]?.[0]).toMatchObject({company:scope.company, actor:scope.actor, month:10, year:2026});
      const text = p.root.textContent;
      expect(p.root.querySelector('h2')?.textContent).toContain('octubre de 2026');
      expect(p.root.textContent).toContain('Del mes · 3 pendientes');
      expect(p.root.textContent).toContain('De meses anteriores · 2');
      expect(p.root.querySelector('.bank-concept .select-all')?.textContent).toBeTruthy();
      for (const label of ['Solo lectura', 'Revisar EGRESO-9', '00001234', '3 del mes', '2 de meses anteriores']) {
        expect(text).toContain(label);
      }
      expect(text).not.toContain('Crear Póliza');
      expect(text).not.toContain('Desconciliar');
      await p.click(button(p, 'Usar saldo del PDF para comparar'));
      await visible(p, 'Comparación temporal activa');
      expect(p.root.textContent).not.toContain('Por capturar');
      expect(p.root.textContent).toContain('Saldos coinciden · 5 movimientos por conciliar');
      expect(p.root.textContent).toContain('Sin partidas en este periodo');
      expect(p.root.querySelector('details')?.open).toBe(false);
      expect(p.root.querySelector('a[href*="mesBanco"]')?.getAttribute('href')).toContain('2026-10');
      await p.click(button(p, 'Terminar comparación'));
      await visible(p, 'Por capturar');
      const search = p.root.querySelector('input[type=search]')!;
      await p.cambiar(search, 'F123');
      expect(p.root.textContent).toContain('00001234');
      await p.click(button(p, 'Revisar EGRESO-9'));
      await p.esperar(() => !!document.querySelector('#cfdi-prev-panel-POLIZA table.bank-cards'));
      expect(document.body.textContent).toContain('Constancia pendiente');
      expect(document.body.textContent).toContain('2 de 2 partidas en 999-99-999');
      expect(document.querySelector('a[href*="/polizas"]')).toBeNull();
      for (const label of ['Duplicar', 'Editar', 'Eliminar', 'Revertir', 'Devolver a borrador']) {
        expect(document.body.textContent).not.toContain(label);
      }
      await p.click(document.querySelector('[aria-label="Cerrar vista previa"]')!);
      expect((search as HTMLInputElement).value).toBe('F123');
      await p.click(button(p, 'CFDI F123'));
      await p.esperar(() => !!document.querySelector('#cfdi-prev-tab-POLIZA'));
      expect(document.body.textContent).toContain('Póliza vinculada');
      await p.click(document.querySelector('#cfdi-prev-tab-POLIZA')!);
      await p.esperar(() => !!document.body.textContent?.includes('Clasificación pendiente'));
      expect(document.body.textContent).toContain('999-99-999');
      const rows = document.querySelectorAll('#cfdi-prev-panel-POLIZA table.bank-cards tbody tr');
      expect(rows[0]?.textContent).toContain('Cargo $250.00');
      expect(rows[1]?.textContent).toContain('Abono $250.00');
      expect(document.body.textContent).not.toContain('Contabilizar comprobante');
      await p.click(document.querySelector('[aria-label="Cerrar vista previa"]')!);
      await p.esperar(() => !document.querySelector('#cfdi-prev-tab-POLIZA'));
      expect(p.root.textContent).toContain('00001234');
      await p.click(button(p, 'Ver detalle del banco · PDF pág. 3'));
      await visible(p, 'Abrir PDF en otra pestaña');
      expect(p.root.querySelector('a[target=_blank]')?.getAttribute('href')).toEndWith('#page=3');
      expect(pdf).toHaveBeenCalledTimes(1);
      await p.cambiar(search, 'No coincide');
      expect(p.root.textContent).not.toContain('00001234');
      await p.render(view(false));
      list.mockResolvedValue([[{...receipt, version:4}]]);
      await p.render(view(true));
      await visible(p,'No se pudo validar');
      expect(p.root.textContent).not.toContain('Servicios Litoral');
    });
  } finally {
    for (const spy of [...spies, pdf, lines, list]) spy.mockRestore();
  }
});

test('La lectura de soporte requiere una sesión resuelta de la empresa activa y excluye al cliente de lectura', () => {
  const session = spyOn(companyContext,'useOptionalCompany');
  try {
    const state = (patch: Partial<ReturnType<typeof companyContext.useCompany>>) => {
      session.mockImplementation(() => ({
        ...companyContext.useCompany(), isReadOnlySupportMode:true, actorId:'soporte',
        effectiveCompanyRole:'CLIENTE_LECTURA', ...patch,
      }));
      return screenState(useVistaFiscal);
    };
    expect(state({})).toMatchObject({supportBank:true,returnToReceipt:false});
    for (const patch of [{isReadOnlyClient:true},{isReadOnlySupportMode:false},{isLoading:true},
      {actorId:''},{isRoleResolving:true},{activeCompany:null}]) {
      expect(state(patch).supportBank).toBe(false);
    }
  } finally { session.mockRestore(); }
});

test('Modo Soporte consulta solo la línea del auxiliar, sin acuse, PDF ni acciones de escritura', async () => {
  const model = screenState(useVistaFiscal);
  const router = createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
  const base = bankTargetSearch(scope, receipt, receipt.bankId).consultaBanco;
  const raw = (extra: object) => 'v1:' + JSON.stringify({ ...JSON.parse(base.slice(3)), ...extra });
  const view = (target: string, actor = scope.actor, support = true) => <RouterContextProvider router={router}>
    <VistaFiscal {...model} verifyMode activeCompanyId={scope.company} currentYear={2026} currentPeriod={2}
      localBank={target} safeActiveTab="CONCILIACION" permissions={undefined}
      isPartnerPortal={false} reviewActor={actor} isReadOnlyClient supportBank={support} />
  </RouterContextProvider>;
  const line = data.statementLines[2]!;
  const link = raw({line:line.id});
  const account = {...data.account, bankSourceId:receipt.bankId, bankEligibility:'verified' as const};
  const statement = {...data, account};
  const ledger = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getBankReconciliation').mockResolvedValue(statement));
  const list = spyOn(inbox,'receivedStatements').mockResolvedValue([[receipt]]);
  const lines = spyOn(files,'statementLines').mockResolvedValue(source);
  const verify = spyOn(verificacion, 'fetchVerifiedMovementsForCompany').mockResolvedValue(new Map());
  const pdf = spyOn(files,'statementPdf').mockRejectedValue(Error('Nunca se solicita el PDF'));
  try {
    await conPantalla(async p => {
      await p.render(view(raw({company:'otra', line:line.id})));
      await visible(p,'empresa de origen');
      await p.render(view(base));
      await visible(p,'Modo Soporte');
      await p.render(view(link, ''));
      await p.render(view(link, scope.actor, false));
      await visible(p,'No se pudo validar');
      for (const api of ledger) expect(api).not.toHaveBeenCalled();
      await p.render(view(link));
      await visible(p,'Sin Conciliar');
      expect(ledger.flatMap(api => api.mock.calls)).toEqual([[scope.company, scope.account, scope.year, scope.month]]);
      expect(p.root.textContent).toContain('Periodo activo febrero de 2026');
      expect(p.root.textContent).toContain('Auxiliar 102-01-005 · MXN');
      expect(p.root.textContent).toContain('cuenta autorizada del despacho');
      expect(p.root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(p.root.querySelector('tbody .select-all')?.textContent).toBe(line.referencia);
      expect(p.root.querySelector('a[href*="mesBanco"], button, input')).toBeNull();
      expect(p.root.textContent).not.toContain('Volver al acuse');
      expect(p.root.textContent).toContain('Volver al periodo activo');
      for (const altered of [
        {...statement, account:{...account, bankSourceId:crypto.randomUUID()}},
        {...statement, account:{...data.account, bankSourceId:crypto.randomUUID()}},
        {...statement, account:{...account, bankSourceId:undefined}},
        {...statement, account:{...data.account, bankChoiceRequired:true}},
        {...statement, account:{...data.account, code:'102-01-001'}},
        {...statement, account:{...account, bankValidFrom:'2026-11-01'}},
        {...statement, account:{...account, companyId:'otra'}},
        {...statement, periodo:9},
        {...statement, statementLines:[line, line]},
        {...statement, statementLines:[{...line, accountId:'ajena'}]},
        {...statement, statementLines:[{...line, currency:'USD' as const}]},
        {...statement, statementLines:[{...line, fecha:'2026-09-30'}]},
      ]) {
        await p.render(view(base));
        for (const spy of ledger) spy.mockResolvedValue(altered);
        await p.render(view(link));
        await visible(p,'No se pudo confirmar el movimiento');
        expect(p.root.querySelector('table')).toBeNull();
      }
      for (const spy of ledger) spy.mockResolvedValue(statement);
      const cruce = raw({cruce:{line:line.id, movement:'mov1'}});
      await p.render(view(cruce));
      await visible(p,'No se pudo confirmar el movimiento');
      expect(p.root.querySelector('table')).toBeNull();
      await p.render(view(base));
      const movement = {...SAMPLE_RECON.bookMovements[0]!, movementId:'mov1', isMatched:true,
        polizaFolio:'INGRESO-5', cargoContable:line.abonoBanco, abonoContable:0};
      for (const spy of ledger) spy.mockResolvedValue({...statement,bookMovements:[movement],statementLines:[{...line,matchedMovementId:'mov1',matchedPolizaFolio:'INGRESO-5'}]});
      await p.render(view(cruce));
      await visible(p,'Conciliado (INGRESO-5)');
      expect(p.root.querySelector('button, input')).toBeNull();
      expect(p.root.textContent).not.toContain('padrón bancario está inactivo');
      await p.render(view(base));
      const linked = {...data, statementLines:[{...line, matchedMovementId:'mov1', matchedPolizaFolio:'INGRESO-5'}]};
      for (const spy of ledger) spy.mockResolvedValue(linked);
      await p.render(view(cruce));
      await visible(p,'No se pudo confirmar el movimiento');
      expect(p.root.querySelector('table')).toBeNull();
      await p.render(view(link));
      await visible(p,'No se verificó el origen en LibreCarga');
      expect(p.root.querySelectorAll('tbody tr')).toHaveLength(1);
      for (const spy of ledger) spy.mockResolvedValue({...linked, bookMovements:[movement]});
      await p.render(view(cruce));
      await visible(p,'Conciliado (INGRESO-5)');
      expect(p.root.textContent).toContain('padrón bancario está inactivo');
      expect(p.root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(p.root.querySelector('a[href*="mesBanco"], button, input')).toBeNull();
      await p.render(view(base));
      for (const spy of ledger) spy.mockRejectedValue(Error('Datos privados'));
      await p.render(view(link));
      await visible(p,'No se pudo confirmar el movimiento');
      expect(p.root.textContent).not.toContain('Datos privados');
      for (const spy of [list, lines, pdf]) expect(spy).not.toHaveBeenCalled();
    });
  } finally {
    for (const spy of [...ledger, list, lines, pdf, verify]) spy.mockRestore();
  }
});
