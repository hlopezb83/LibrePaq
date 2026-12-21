import { expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { createClient } from '@supabase/supabase-js';
import { Children, type ReactNode } from 'react';
import { Button } from '../src/components/ui';
import type { Database } from '../src/lib/database.types';
import { groupByCause, type Cause } from '../src/lib/librecarga/causas';
import { caseHistory, caseList, exceptionRows, filterCases, updateCase,
  type CaseList, type Entry, type Tracking } from '../src/lib/librecarga/excepciones';
import type { Pending } from '../src/lib/librecarga/pendientes';
import { Workspace } from '../src/views/LibreCargaView';
import { Excepciones } from '../src/views/librecarga/Excepciones';
import { Bitacora, Seguimiento } from '../src/views/librecarga/Seguimiento';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { company, context, day, event } from './librecarga-fixtures';

const firm = { id: company, name: 'Empresa', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day };
const item = event('accrual_cost');
const cost: Pending = { ...item, ...item.data };
const income: Pending = { ...cost, id:'income', kind:'accrual_income', reference:'F200', status:'blocked',
  state:'pending', issue:'Falta vincular factura del embarque' };
const track: Tracking = { eventId:cost.id, ownerId:'one', status:'working', version:3, updatedAt:day };
const team: CaseList = {
  userId:'one', members:[{id:'one',name:'Ana'},{id:'two',name:'Leo'}], rows:[track],
};
const history: Entry[] = [{ ...track, actor:'one', action:'take', note:'Prueba <script>', date:day,
  eventVersion:1, cause:'map' }];
function causes(missing=true) {
  const data = context();
  if (missing) data.mappings = data.mappings.filter(m => m.key !== 'role:accrual_cost');
  return groupByCause(company,[cost,income],data);
}
function client() {
  const q = new QueryClient({ defaultOptions:{ queries:{ enabled:false, retry:false } } });
  q.setQueryData(['lc',company,'causes'],causes());
  q.setQueryData(['lc',company,'exception-list'],team);
  return q;
}
function button(title: string) {
  return (tree: ReactNode) => {
    const b = controls(tree,Button).find(p => Children.toArray(p.children).join('') === title);
    expect(b?.onClick).toBeDefined();
    expect(b?.disabled).not.toBe(true);
    b!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  };
}

test('solo propuestas pendientes con causa vigente o seguimiento, sin arrastrar decisiones entre versiones', () => {
  const grouped = causes(false);
  expect(exceptionRows(company,grouped,{ ...team,rows:[] }).map(r => r.proposal.id)).toEqual(['income']);
  const next = grouped.map(g => ({ ...g, rows:g.rows.map(r => ({ ...r, id:r.id+'v2', version:2 })) }));
  const list = exceptionRows(company,next,{ ...team,rows:[track,
    { ...track,eventId:cost.id+'v2',version:0,ownerId:null,status:'open' }] });
  expect(list.find(r => r.proposal.id === cost.id+'v2')?.track).toMatchObject({ ownerId:null,status:'open',version:0 });
  expect(exceptionRows('otra',next,team)).toHaveLength(0);
  const resolved: Cause[] = [{code:'map:role:cost',title:'Equivalencia',rows:[
    {...cost,status:'approved'}, {...cost,status:'linked'}, {...cost,status:'superseded'}]}];
  expect(exceptionRows(company,resolved,team)).toHaveLength(0);
});
test('áreas y filtros combinan expediente, responsable, estado y motivo', () => {
  const list = exceptionRows(company,causes(),team);
  const filters = { area:'Contabilidad', owner:'mine', status:'working', search:'e1' };
  expect(filterCases(list,filters,'one')[0]).toMatchObject({ mapping:'role:accrual_cost',cause:'map' });
  expect(filterCases(list,filters,'two')).toHaveLength(0);
  expect(filterCases(list,{ area:'Facturación',owner:'none',status:'open',search:'factura' },'one')[0]?.proposal.id)
    .toBe(income.id);
  expect(filterCases(list,{ ...filters, owner:'one',search:'F100' },'two')).toHaveLength(1);
  const scope = (kind: Pending['kind'], cause: string) =>
    exceptionRows(company,[{code:cause,title:'Caso',rows:[{...cost,kind}]}],team)[0]?.area;
  expect(scope('accrual_cost','LC_ACCRUAL_SUPPORT')).toBe('Operaciones');
  expect(scope('commission','LC_COMMISSION_SOURCE')).toBe('Comisiones');
  expect(scope('purchase','foreign')).toBe('Cuentas por pagar');
  expect(scope('rep','rep')).toBe('Facturación');
  const pdf: Pending = { ...cost, kind:'purchase', reason:'Falta PDF del proveedor' };
  expect(exceptionRows(company,[{code:'origin',title:'PDF',rows:[pdf]}],team)[0]?.area).toBe('Operaciones');
  expect(scope('receipt','bank')).toBe('Tesorería');
});

test('RPC limitada a la empresa y versión revisadas, sin copiar la clave de equivalencia ni generar pólizas', async () => {
  const calls: {name:string;body:unknown}[] = [];
  let failure = '';
  const db = createClient<Database>('http://127.0.0.1:9','mock',{
    auth:{ persistSession:false,autoRefreshToken:false },
    global:{fetch:Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const name = new URL(String(input)).pathname.split('/').at(-1)!;
      calls.push({name,body:JSON.parse(String(init?.body))});
      if (failure) return Response.json({message:failure},{status:409});
      if (name === 'lc_exception_list') return Response.json(team);
      if (name === 'lc_exception_history') return Response.json(history);
      return Response.json({...track,version:4});
    },{ preconnect:()=>{} })},
  });
  const row = exceptionRows(company,causes(),team).find(r => r.proposal.id === cost.id)!;
  expect(await caseList(company,db)).toEqual(team);
  expect(await caseHistory(company,cost.id,db)).toEqual(history);
  expect((await updateCase(company,row,'assign','two',' Motivo ',db)).version).toBe(4);
  expect(calls).toEqual([
    {name:'lc_exception_list',body:{p_company:company}},
    {name:'lc_exception_history',body:{p_company:company,p_event:cost.id}},
    {name:'lc_exception_update',body:{p_company:company,p_event:cost.id,p_version:3,p_action:'assign',p_owner:'two',
      p_note:'Motivo',p_event_version:1,p_event_updated_at:day,p_cause:'map'}},
  ]);
  await expect(updateCase('otra',row,'assign','two','',db)).rejects.toThrow('permisos');
  await expect(updateCase(company,row,'assign','','',db)).rejects.toThrow('responsable');
  await expect(updateCase(company,row,'ready','two','a'.repeat(501),db)).rejects.toThrow('500');
  expect(calls).toHaveLength(3);
  failure = 'LC_EXCEPTION_STALE';
  await expect(updateCase(company,row,'ready','two','',db)).rejects.toThrow('cambió');
  expect(calls.at(-1)?.body).toMatchObject({p_owner:null,p_note:null});
  failure = 'LC_FORBIDDEN';
  await expect(caseHistory('otra',cost.id,db)).rejects.toThrow('permisos');
  failure = 'detalle privado del servidor';
  await expect(caseList(company,db)).rejects.toThrow('No se pudo confirmar');
});

test('acceso solo vinculado y atajos al caso, su bitácora y la corrección de equivalencia', () => {
  const q = client(), view = <Workspace company={firm} manage={false} />;
  expect(render(view,false,client())).not.toContain('Excepciones');
  q.setQueryData(['lc',company,'link'],{ active:true });
  expect(render(view,false,q)).toContain('Excepciones');
  const steps = exercise(() => Excepciones({ company:firm }),[button('Gestionar caso'),button('Cerrar caso')],client());
  const html = render(steps[1],false,client());
  for (const text of ['Mis pendientes','Sin asignar','Área','2 de 2 casos','Ver bitácora','Corregir equivalencia',
    'Revisar caso','Nota de seguimiento','Listo para comprobar','Falta vincular factura']) {
    expect(html).toContain(text);
  }
  expect(render(steps[2],false,client())).not.toContain('Nota de seguimiento');
});
test('sólo el titular avanza, la reapertura es explícita y tomar requiere un caso sin asignar', () => {
  const row = exceptionRows(company,causes(),team)[0]!;
  function screen(ownerId:string|null,status:Tracking['status']) {
    const data = { ...row, track:{ ...row.track,ownerId,status } };
    return render(<Seguimiento company={company} row={data} directory={team} saved={() => {}} />,false,client());
  }
  expect(screen(null,'open')).toContain('Tomar caso');
  expect(screen('one','open')).toContain('Iniciar');
  expect(screen('two','open')).not.toContain('Iniciar');
  expect(screen('one','working')).toContain('Listo para comprobar');
  expect(screen('two','working')).not.toContain('Listo para comprobar');
  expect(screen('two','ready')).toContain('Reabrir');
  expect(screen('two','ready')).not.toContain('Tomar caso');
});
test('historial por empresa y evento, incluso tras aprobar, con nota de una versión previa como texto', () => {
  const q = client();
  q.setQueryData(['lc','otra','exception-history',cost.id],[{...history[0],note:'Ajena'}]);
  const hook = () => Bitacora({company,event:cost.id});
  const before = exercise(hook,[button('Ver bitácora')],client());
  expect(render(before[1],false,q)).not.toContain('Ajena');
  const next = client();
  next.setQueryData(['lc',company,'exception-history',cost.id],history);
  const html = render(before[1],false,next);
  expect(html).toContain('Versión 1');
  expect(html).toContain('Prueba &lt;script&gt;');
  expect(html).toContain('Ana');
});
