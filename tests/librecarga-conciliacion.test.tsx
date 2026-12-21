import { expect, test, spyOn } from 'bun:test';
import * as tq from '@tanstack/react-query';
import { createClient } from '@supabase/supabase-js';
import { Children, isValidElement, type ReactNode } from 'react';
import { Button } from '../src/components/ui';
import type { Database } from '../src/lib/database.types';
import { compareClose, closeDetail, monthlyClose, type CloseReport, type SharedCut, type DetailRow } from '../src/lib/librecarga/conciliacion';
import { Workspace } from '../src/views/LibreCargaView';
import { AuxiliarCierre, PartidaCierre } from '../src/views/librecarga/AuxiliarCierre';
import { Conciliacion, ResumenCierre } from '../src/views/librecarga/Conciliacion';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { company, day, uuid } from './librecarga-fixtures';

const firm = { id:company, name:'Empresa', rfc:'AAA010101AAA', regimenFiscal:'601', codigoPostal:'01000',
  maskFormat:'', currentYear:2024, currentPeriod:2, createdAt:day };
const cutoff = '2024-01-01', period = '2024-02-29', now = Date.now();
const actual = { cxc:10.10, cxp:0, banks:-15.09, revenue:100.01, costs:80 };
const origin: SharedCut = { period,cutoff,asOf:new Date(now).toISOString(),expected:actual,
  sources:4,covered:4,incomplete:0,unacknowledged:0,stale:false };
const report: CloseReport = { period,cutoff,closed:false,yearClosed:false,actual,origin,
  coverage:{pending:0,blocked:0,rejected:0,approved:3,linked:1,unmapped:[]},
  difference:{cxc:0,cxp:0,banks:0,revenue:0,costs:0} };
const line: DetailRow = { day,reference:'Factura 23',uuid,amount:58,shipment:'EXP-01',poliza_id:'pol',code:'501',event_id:'evt' };
const issue: DetailRow = { day,reference:'Factura 24',uuid,reason:'Verificar pago',kind:'rep',status:'blocked',
  poliza_id:null,event_id:'rep' };
const client = () => new tq.QueryClient({ defaultOptions:{ queries:{ enabled:false,retry:false } } });
const noop = () => {};
const html = (node: ReactNode) => render(node,false,client());
function native(node: ReactNode,type: string): React.HTMLProps<HTMLInputElement>[] {
  const found: React.HTMLProps<HTMLInputElement>[] = [];
  Children.forEach(node, n => {
    if (!isValidElement<React.HTMLProps<HTMLInputElement>>(n)) return;
    if (n.type === type) found.push(n.props);
    else found.push(...native(n.props.children,type));
  });
  return found;
}
function click(title: string) {
  return (tree: ReactNode) => {
    const button = controls(tree,Button).find(b => Children.toArray(b.children).join('') === title);
    expect(button?.onClick).toBeDefined();
    expect(button?.disabled).not.toBe(true);
    button!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  };
}

test('comparación en centavos sin compensar diferencias ni equiparar falta de datos con cero', () => {
  expect(compareClose(report,now).verdict).toBe('Saldos coincidentes al fin de mes');
  expect(compareClose({...report,period:'2024-02-28'},now).partial).toBe(true);
  const balances = {...actual, cxc:10.11,banks:-15.10};
  const discrepancy = compareClose({...report, origin:{ ...origin,expected:balances },
    difference:{...report.difference,cxc:0.01,banks:-0.01}},now);
  expect(discrepancy.different).toBe(2);
  expect(discrepancy.missing).toBe(0);
  expect(discrepancy.verdict).toBe('Hay diferencias');
  expect(compareClose({...report,difference:null},now).missing).toBe(5);
  expect(compareClose({...report,origin:null},now).verdict).toBe('Sin corte compartido');
  const partial = compareClose({ ...report, origin:{ ...origin, expected:{ ...actual,cxc:1.234,banks:null,costs:20 } },
    coverage:{ ...report.coverage,unmapped:['cxp'] } },now);
  expect(partial.rows[1]).toMatchObject({ key:'cxp', left:0, right:null,difference:null });
  expect(partial.missing).toBe(4);
});
test('una vinculación a mitad del mes conserva el alcance parcial aunque se comparta el último día', () => {
  const start = '2024-02-15';
  const sample = { ...report,cutoff:start,origin:{...origin,cutoff:start} };
  expect(compareClose(sample,now)).toMatchObject({partial:true,partialStart:true,verdict:'Saldos coincidentes al día indicado'});
  const markup = html(<ResumenCierre company={company} report={sample} navigate={noop} />);
  expect(markup).toContain('Corte parcial');
  expect(markup).toContain('días anteriores al 2024-02-15');
  expect(markup).not.toContain('elige su último día');
  expect(compareClose({...report,cutoff:'2024-02-01'},now).partial).toBe(false);
});
test('no da conformidad con pendientes, cobertura parcial o corte desactualizado aunque coincidan los importes', () => {
  for (const missing of [{ covered:2 },{ sources:0,covered:0 },{ incomplete:1 },{ unacknowledged:1 }]) {
    expect(compareClose({ ...report,origin:{...origin,...missing} },now).verdict).toBe('Cobertura incompleta');
  }
  for (const stale of [{stale:true},{asOf:'invalida'},{asOf:new Date(now-86_500_000).toISOString()}]) {
    expect(compareClose({...report,origin:{...origin,...stale}},now).verdict).toBe('Corte desactualizado');
  }
  expect(compareClose({...report,coverage:{...report.coverage,rejected:1}},now).verdict).toBe('Hay pendientes de cierre');
});

test('lectura RPC por empresa y fecha, desglose paginado y errores sin revelar contenido del servidor', async () => {
  const calls: unknown[] = [];
  let fixture: CloseReport = report, error = '';
  const db = createClient<Database>('http://127.0.0.1:9','mock',{
    auth:{ persistSession:false,autoRefreshToken:false },
    global:{fetch:Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const name = new URL(String(input)).pathname.split('/').at(-1);
      calls.push([name,JSON.parse(String(init?.body))]);
      if (error) return Response.json({message:error},{status:403});
      return Response.json(name === 'lc_monthly_close' ? fixture : {rows:[line],more:true});
    },{ preconnect:()=>{} })},
  });
  expect(await monthlyClose(company,period,db)).toEqual(report);
  expect(await closeDetail(company,period,'costs',1,db)).toEqual({rows:[line],more:true});
  expect(calls).toEqual([['lc_monthly_close',{p_company:company,p_period:period}],
    ['lc_monthly_detail',{p_company:company,p_period:period,p_metric:'costs',p_page:1}]]);
  fixture = {...report,origin:{...origin,cutoff:day}};
  await expect(monthlyClose(company,period,db)).rejects.toThrow('fechas');
  error = 'LC_FORBIDDEN';
  await expect(monthlyClose('otra',period,db)).rejects.toThrow('permisos');
  error = 'detalle interno';
  await expect(closeDetail(company,period,'exceptions',0,db)).rejects.toThrow('No se pudo consultar');
});

test('panel sólo en empresa conectada, ejercicio activo y navegación a una bandeja limpia', () => {
  expect(html(<Workspace company={firm} manage={false} />)).not.toContain('Conciliación');
  const q = client();
  q.setQueryData(['lc',company,'link'],{active:true,cutoff,company_id:company});
  const steps = exercise(() => Workspace({company:firm,manage:false}),[click('Conciliación'),tree =>
    controls(tree,Conciliacion)[0]!.navigate('Bandeja')],q);
  expect(controls(steps[1],Conciliacion)).toHaveLength(1);
  expect(controls(steps[2],Conciliacion)).toHaveLength(0);
});
test('fecha seleccionada no reutiliza informes de otra empresa ni acepta fechas anteriores a la vinculación', () => {
  const q = client();
  q.setQueryData(['lc','otra','monthly-close',period,cutoff],report);
  const view = <Conciliacion company={firm} cutoff={cutoff} navigate={noop} />;
  expect(render(view,false,q)).not.toContain('Saldos coincidentes');
  const original = tq.useQuery;
  const spy = spyOn(tq,'useQuery').mockImplementation(((opts: tq.UseQueryOptions) =>
    original({ ...opts, enabled:false })) as typeof tq.useQuery);
  try {
    const active = client();
    active.setQueryData(['lc',company,'monthly-close',period,cutoff],report);
    const steps = exercise(() => Conciliacion({ company:firm,cutoff,navigate:noop }),[tree => {
      const field = native(tree,'input')[0]!;
      expect(field.value).toBe(period);
      field.onChange!({ target:{value:'2023-12-31'} } as React.ChangeEvent<HTMLInputElement>);
    }],active);
    expect(html(steps[0])).toContain('Comparación de saldos');
    expect(html(steps[1])).toContain('Elige una fecha');
  } finally { spy.mockRestore(); }
});

test('cobertura, periodo cerrado, pendientes, enlaces de tareas y navegación de cada rubro', () => {
  const destinations: string[] = [];
  const sample: CloseReport = { ...report,closed:true,yearClosed:true,origin:{...origin,unacknowledged:1},
    coverage:{...report.coverage,blocked:2,unmapped:['banks']} };
  const states = exercise(() => ResumenCierre({company,report:sample,navigate:to=>destinations.push(to)}),[
    tree => native(tree,'button')[4]!.onClick!({} as React.MouseEvent<HTMLInputElement>),
    click('Ver pendientes de cierre'),click('Ir a bandeja'),click('Ir a excepciones'),
    click('Revisar equivalencias'),click('Cotejar documentos'),
  ]);
  expect(controls(states[1],AuxiliarCierre)[0]?.metric).toBe('costs');
  expect(controls(states[2],AuxiliarCierre)[0]?.metric).toBe('exceptions');
  expect(destinations).toEqual(['Bandeja','Excepciones','Configuración','Histórico']);
  const content = html(states[0]);
  for (const label of ['Periodo cerrado','Ejercicio cerrado','Cuentas por pagar','1 sin acuse','2 bloqueadas',
    'N/D','Revisa las cuentas de Bancos','no genera pólizas']) expect(content).toContain(label);
  const absent = html(<ResumenCierre company={company} report={{...report,origin:null}} navigate={noop} />);
  expect(absent).toContain('Sin corte compartido');
  expect(absent).toContain('Pide compartir');
});

test('auxiliar paginado, consulta de póliza con empresa filtrada y desglose de pendientes', () => {
  const q = client();
  q.setQueryData(['lc',company,'monthly-detail',period,'costs',0],{rows:[line],more:true});
  q.setQueryData(['lc',company,'monthly-detail',period,'costs',1],{rows:[],more:false});
  const pages = exercise(() => AuxiliarCierre({company,period,metric:'costs'}),[click('Siguiente'),click('Anterior')],q);
  for (const text of ['Auxiliar de LibrePaq · Costos','Factura 23','EXP-01','Cuenta 501',uuid]) expect(html(pages[0])).toContain(text);
  expect(html(pages[1])).toContain('Sin registros');
  const detail = exercise(() => PartidaCierre({company,line}),[click('Ver póliza')]);
  const journal = client();
  journal.setQueryData(['lc',company,'original','pol'],{pol:{tipo:'DIARIO',folio:17,fecha:day},rows:[]});
  expect(render(detail[1],false,journal)).toContain('folio 17');
  const issueHtml = html(<PartidaCierre company={company} line={issue} />);
  expect(issueHtml).toContain('Verificar pago');
  expect(issueHtml).not.toContain('Ver póliza');
});
