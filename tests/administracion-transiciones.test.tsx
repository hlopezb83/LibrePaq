import {AdminErrorBanner} from '../src/components/ui';
import {controls} from './fiscal-bancos-elementos';
import { test,expect } from 'bun:test';
import {exercise} from './fiscal-bancos-transiciones';
import {render} from './fiscal-bancos-render';
import {adminClient,companies,listing,logs,noop,users} from './administracion-escenarios';
import {useComunicado} from '../src/views/admin/SuperAdminBroadcastTab';
import {ComunicadoGlobal} from '../src/views/admin/ComunicadoGlobal';
import {useCuotaDespacho} from '../src/views/admin/SuperAdminQuotaCard';
import {CuotaDespacho} from '../src/views/admin/CuotaDespacho';
import {useDetalleEmpresa} from '../src/views/admin/SuperAdminCompanyDrawer';
import {useHistorialAdmin} from '../src/views/admin/SuperAdminAuditTab';
import {HistorialAdmin} from '../src/views/admin/HistorialAdmin';
import {useDirectorioEmpresas} from '../src/views/admin/SuperAdminCompaniesTab';

test('El comunicado tiene vista previa y requiere una confirmación explícita',()=>{
  const [before,editing,pending]=exercise(()=>useComunicado({canManage:true}),[
    state=>{state.setTitle('Aviso');state.setMessage('Mensaje');state.setExpiresAtInput('2030-08-20T18:30');},
    state=>state.setPendingPayload({title:'Aviso',message:'Mensaje',type:'info',expiresAt:null}),
  ],adminClient());
  expect(before?.pendingPayload).toBeNull();
  const html=render(<ComunicadoGlobal {...editing!}/>);
  expect(html).toContain('Vista previa en vivo');
  expect(html).toContain('Vigente hasta');
  expect(html).not.toContain('Confirmar y Publicar');
  expect(render(<ComunicadoGlobal {...pending!}/>)).toContain('Confirmar y Publicar');
});

test('La cuota inválida bloquea el guardado y Descartar recupera el límite del despacho',()=>{
  const [initial,dirty,restored]=exercise(()=>useCuotaDespacho({workspaceId:'ws',canEdit:true}),[
    state=>state.setMaxCompaniesInput('0'), state=>state.handleDiscard(),
  ],adminClient());
  expect(initial?.maxCompaniesInput).toBe('9');
  expect(dirty?.isValid).toBe(false);
  expect(dirty?.isDirty).toBe(true);
  const html=render(<CuotaDespacho {...dirty!}/>);
  expect(html).toContain('Descartar');
  expect(html).toContain('Máx. empresas debe');
  expect(restored?.isDirty).toBe(false);
  expect(restored?.maxCompaniesInput).toBe('9');
});

test('El detalle confirma cambios pendientes antes de cerrar y espera a que termine el guardado',()=>{
  let closed=0;
  const steps=exercise(()=>useDetalleEmpresa({companyId:'e0',platformRole:'BILLING_OPS',onClose:()=>closed++}),[
    s=>s.handleQuotaState({isDirty:true,isSaving:false}),
    s=>s.handleSafeClose(),
    s=>s.handleQuotaState({isDirty:true,isSaving:true}),
    s=>s.handleSafeClose(),
    s=>s.handleQuotaState({isDirty:false,isSaving:false}),
    s=>s.handleSafeClose(),
  ],adminClient());
  expect(steps[0]?.canUseSupportImpersonation).toBe(false);
  expect(steps[2]?.confirmDiscardQuota).toBe(true);
  expect(steps[3]?.busy).toBe(true);
  expect(steps[4]?.confirmDiscardQuota).toBe(false);
  expect(closed).toBe(1);
});

test('El orden reinicia la página y conserva la búsqueda de la empresa y el filtro de e.firma',()=>{
  const calls:unknown[]=[];
  const query={page:2,sortBy:'createdAt' as const,sortDir:'desc' as const,search:'negocio',fielFilter:'WITH_FIEL' as const};
  exercise(()=>useDirectorioEmpresas({...listing,companies,users,query,onQueryChange:next=>calls.push(next)}),[
    state=>state.toggleHeaderSort('createdAt'), state=>state.toggleHeaderSort('cfdisCount'),
  ],adminClient());
  expect(calls).toEqual([{...query,page:1,sortDir:'asc'},{...query,page:1,sortBy:'cfdisCount'}]);
});

test('La bitácora despliega el detalle del evento seleccionado',()=>{
  const [before,expanded]=exercise(()=>useHistorialAdmin({...listing,logs,query:{},onQueryChange:noop}),[
    s=>s.setExpandedId('audit0'),
  ],adminClient());
  expect(before?.expandedId).toBeNull();
  const html=render(<HistorialAdmin {...expanded!}/>);
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('AAA010101AA0');
});
test('La cuota que falló al refrescarse conserva la información y sólo reintenta con el expediente desbloqueado', async()=>{
  const q=adminClient();
  const queryKey=['admin-workspace-quota','ws'];
  await expect(q.fetchQuery({queryKey,queryFn:async()=>{throw new Error('sin conexión');},staleTime:0,retry:false})).rejects.toThrow('sin conexión');
  const [state]=exercise(()=>useCuotaDespacho({workspaceId:'ws',canEdit:true}),[],q);
  expect(state!.quotaQuery.isError).toBe(true);
  expect(state!.disabled).toBe(true);
  let calls=0;
  const query={...state!.quotaQuery,isFetching:false as const,refetch:async()=>{
    calls++;
    return state!.quotaQuery;
  }};
  const panel=CuotaDespacho({...state!,quotaQuery:query});
  const buttons=controls(panel,AdminErrorBanner);
  expect(buttons.length).toBe(1);
  buttons[0]?.onRetry?.();
  expect(calls).toBe(1);
  const busy=CuotaDespacho({...state!,quotaQuery:query,locked:true});
  expect(controls(busy,AdminErrorBanner)[0]?.onRetry).toBeUndefined();
});
