import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as auth from '../src/context/AuthContext';
import * as context from '../src/context/CompanyContext';
import * as service from '../src/lib/librecarga/consultas';
import * as config from '../src/lib/librecarga/configuracion';
import * as bank from '../src/lib/librecarga/bancos';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { LibreCargaView } from '../src/views/LibreCargaView';
import { libreCargaSearchSchema } from '../src/routerSearchSchemas';
import { DetalleMovimiento } from '../src/views/fiscal-bancos/DetalleMovimiento';
import { ConsultaEnLibros } from '../src/views/cfdi/preview/ConsultaEnLibros';
import { CfdiPolizaTab } from '../src/views/cfdi/preview/CfdiPolizaTab';
import { entry, invoice } from './conciliacion-contexto-datos';
import { company } from './fiscal-bancos-escenarios';
import { button, operate, original, scope, visible } from './recepcion-bancaria-datos';
import { conPantalla } from './piloto-dom';

function actor(id: string) {
  return {actorId:scope.actor,activeCompanyId:id,effectiveCompanyRole:'CONTADOR',
    activeCompany:{...company,id,currentYear:2026,currentPeriod:10}} as ReturnType<typeof context.useCompany>;
}

test('El enlace conserva empresa, cuenta y mes, no pide propuestas y rechaza otra empresa antes de leer', async () => {
  const root = createRootRoute();
  const path = '/integraciones/librecarga';
  const route = createRoute({ getParentRoute: () => root, path, validateSearch: libreCargaSearchSchema, component: LibreCargaView });
  const link = path + '?empresaBanco=' + scope.company + '&mesBanco=2026-09&cuentaOrigen=' + original.bankId;
  const router = createRouter({routeTree:root.addChildren([route]), history:createMemoryHistory({initialEntries:[link]})});
  await router.load();
  const navigation = spyOn(router,'navigate').mockResolvedValue(undefined);
  const user = actor(scope.company);
  const session = spyOn(context,'useCompany').mockReturnValue(actor('otra'));
  const connection = spyOn(service,'companyLink').mockResolvedValue({ active:true,company_id:scope.company,
    org_id:crypto.randomUUID(), rfc:company.rfc, cutoff:'2026-01-01', linked_at:'2026-02-01', revoked_at:null });
  const posts = spyOn(service,'inbox').mockResolvedValue({rows:[],count:0});
  const spies = [session, connection, posts,
    spyOn(auth,'useAuth').mockReturnValue({loading:false,hasAdminAccess:false} as ReturnType<typeof auth.useAuth>),
    spyOn(context,'useOptionalCompany').mockReturnValue(user),
    spyOn(config,'showBridge').mockReturnValue(true),
    spyOn(bank,'bankCatalog').mockResolvedValue({pilot:true,connected:true,authorized:true,paused:true,
      queued:0,failed:0,lastContactAt:null,receivedAt:null,suspended:false,accounts:[]})];
  try {
    await operate(async(p,f) => {
      await p.render(<RouterContextProvider router={router}><LibreCargaView/></RouterContextProvider>);
      await visible(p,'La empresa activa no corresponde');
      expect(connection).not.toHaveBeenCalled();
      expect(f.calls).toHaveLength(0);
      session.mockReturnValue(user);
      await p.render(<RouterContextProvider key="autorizada" router={router}><LibreCargaView/></RouterContextProvider>);
      await visible(p, 'Ver todas las cuentas');
      await p.esperar(() => f.calls.length === 1);
      expect(p.root.textContent).not.toContain('Bandeja');
      expect(posts).not.toHaveBeenCalled();
      await p.cambiar(p.root.querySelector('input[type=month]')!, '2026-08');
      expect(navigation).toHaveBeenCalledWith(expect.objectContaining({
        replace:true, search:expect.objectContaining({empresaBanco:scope.company,mesBanco:'2026-08',cuentaOrigen:original.bankId}),
      }));
      expect(p.root.querySelector('a')?.getAttribute('href')).not.toContain(original.bankId);
      expect(f.writes).toHaveLength(0);
      expect(user.activeCompany?.currentPeriod).toBe(10);
    });
  } finally { for (const s of spies) s.mockRestore(); }
});

test('Libros exige un periodo abierto y permite el acceso explícito desde el detalle operativo', async () => {
  const router = createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
  const navigation = spyOn(router,'navigate').mockResolvedValue(undefined);
  const session = spyOn(context,'useOptionalCompany').mockReturnValue(actor(entry.companyId));
  const apis = [localApiClient, supabaseCloudApi].flatMap(api => [
    spyOn(api, 'getPolizas').mockResolvedValue([entry]),
    spyOn(api, 'getPeriodLock').mockResolvedValue({companyId:entry.companyId,ejercicio:2026,periodo:10,isLocked:false,lockedAt:null,notes:''}),
  ]);
  const possible = {poliza:entry,cfdi:invoice,folio:'F123',name:'Servicios Litoral',temporary:true};
  let closed = false;
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={router}>
        <ConsultaEnLibros poliza={entry}/>
        <DetalleMovimiento id="item" evidence={{pages:new Map(),entries:new Map([['item',[possible]]])}} />
        <CfdiPolizaTab cfdi={invoice} autoPlan={null} onClose={() => {closed = true;}} />
      </RouterContextProvider>);
      await visible(p, 'Abrir en Libros para operar');
      expect(p.root.querySelector('a[target=_blank]')?.getAttribute('href')).toContain('/polizas');
      expect(p.root.textContent).toContain('Revisar EGRESO-9');
      await p.esperar(() => !button(p, 'Abrir póliza en Libros').hasAttribute('disabled'));
      await p.click(button(p, 'Abrir póliza en Libros'));
      expect(navigation).toHaveBeenCalledWith(expect.objectContaining({to:'/polizas'}));
      expect(closed).toBe(true);
    });
  } finally { for (const s of apis) s.mockRestore(); session.mockRestore(); }
});
