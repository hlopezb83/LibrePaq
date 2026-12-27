import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as files from '../src/lib/librecarga/estados';
import { bankTargetSearch } from '../src/lib/consulta-bancaria';
import { VistaFiscal } from '../src/views/VistaFiscal';
import { useVistaFiscal } from '../src/views/DiotBancosView';
import { EstadoPartidas } from '../src/views/fiscal-bancos/EstadoPartidas';
import { render, screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, invoice, receipt, scope, source } from './conciliacion-contexto-datos';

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
      isPartnerPortal={false} reviewActor={scope.actor} isReadOnlyClient={false} />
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
      expect(list).not.toHaveBeenCalled();
      await p.render(view(true));
      await visible(p, 'Servicios Litoral');
      expect(list.mock.calls[0]?.[0]).toMatchObject({company:scope.company, actor:scope.actor, month:10, year:2026});
      const text = p.root.textContent;
      expect(p.root.querySelector('h2')?.textContent).toContain('octubre de 2026');
      expect(p.root.textContent).toContain('5 pendientes acumulados');
      expect(p.root.textContent).toContain('Incluye meses anteriores');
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
      expect(p.root.textContent).toContain('Este auxiliar aún no tiene partidas');
      expect(p.root.querySelector('details')?.open).toBe(false);
      expect(p.root.querySelector('a[href*="mesBanco"]')?.getAttribute('href')).toContain('2026-10');
      await p.click(button(p, 'Terminar comparación'));
      await visible(p, 'Por capturar');
      const search = p.root.querySelector('input[type=search]')!;
      await p.cambiar(search, 'F123');
      expect(p.root.textContent).toContain('00001234');
      await p.click(button(p, 'Revisar EGRESO-9'));
      await p.esperar(() => !!document.querySelector('#cfdi-prev-panel-POLIZA table.bank-cards'));
      expect(document.body.textContent).toContain('Aprobación sin constancia');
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
