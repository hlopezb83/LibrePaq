import { test, expect } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { Children, isValidElement, type ReactNode } from 'react';
import { controls } from './fiscal-bancos-elementos';
import { exercise } from './fiscal-bancos-transiciones';
import { replace } from './recorrido-archivos';
import { Bandeja } from '../src/views/librecarga/Bandeja';
import { Revision } from '../src/views/librecarga/Revision';
import { Button } from '../src/components/ui';
import { selectProposal } from '../src/views/librecarga/seleccionPropuesta';
import { Workspace } from '../src/views/LibreCargaView';
import { Rentabilidad } from '../src/views/librecarga/Rentabilidad';
import { DetallePropuesta, Relaciones } from '../src/views/librecarga/DetallePropuesta';
import { ConfirmarPropuesta } from '../src/views/librecarga/ConfirmarPropuesta';
import { SaldoApertura } from '../src/views/librecarga/SaldoApertura';
import { company, context, day, event, uuid } from './librecarga-fixtures';
import type { Company } from '../src/shared/types';
import type { Link } from '../src/lib/librecarga/types';
import { Partidas } from '../src/views/librecarga/Partidas';
import { buildLibreCargaProposal } from '../src/lib/librecarga/propuesta';

const firm: Company = {
  id: company, name: 'Empresa B', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day,
};

function render(node: ReactNode, key: (string|number)[], data?: unknown, link?: Link | null) {
  const client = new QueryClient({ defaultOptions:{ queries:{ retry:false, gcTime:Infinity } } });
  if (data) client.setQueryData(key, data);
  if (link !== undefined) client.setQueryData(['lc', company, 'link'], link);
  try { return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>); }
  finally { client.clear(); }
}

test('bandeja por empresa, accesibilidad de versiones y estados vacíos',()=>{
  const view = <Workspace company={firm} manage={false} />;
  const key = ['lc', company, 'inbox', 0, 'all'];
  expect(render(view, key)).toContain('Cargando propuestas');
  expect(render(view, key,{rows:[],count:0})).toContain('No hay propuestas');
  const sale = event('sale',{state:'cancelled',cancelledOn:day});
  const rep = { ...event('rep',{reference:'REP-1'}),id:'rep',version:2 };
  const html = render(view,key,{rows:[sale,rep],count:27});
  for(const label of ['Empresa B','Baja · '+day,'Alta · '+day,'Revisar REP-1 · Pendiente · versión 2','Siguiente']) {
    expect(html).toContain(label);
  }
  expect(render(view,['lc','otra','inbox',0,'all'],{ rows:[rep],count:1 })).not.toContain('REP-1');
});

test('la bandeja distingue la conexión pendiente, activa, ausente y revocada según el rol', () => {
  const key = ['lc', company, 'inbox', 0, 'all'];
  const owner = <Workspace company={firm} manage />;
  const empty = { rows: [], count: 0 };
  const link = { company_id: company, org_id: 'org', rfc: firm.rfc, cutoff: day, active: true, linked_at: day, revoked_at: null };
  const loading = render(owner, key, empty);
  expect(loading).toContain('Verificando conexión');
  expect(loading).not.toContain('Ir a Configuración');
  const connected = render(owner, key, empty, link);
  expect(connected).toContain('Conectada');
  expect(connected).toContain('Movimientos desde el ' + day);
  expect(connected).toContain('Aún no hay propuestas.');
  const detached = render(owner, key, empty, null);
  expect(detached).toContain('Sin conexión con LibreCarga');
  expect(detached).toContain('Ir a Configuración');
  expect(detached).not.toContain('Aún no hay propuestas.');
  const accountant = render(<Workspace company={firm} manage={false} />, key,
    { rows: [event('advance')], count: 1 }, { ...link, active: false, revoked_at: day });
  expect(accountant).toContain('Conexión revocada.');
  expect(accountant).toContain('Pide al propietario');
  expect(accountant).toContain('Revisar F100');
  expect(accountant).not.toContain('Ir a Configuración');
});

test('las partidas conservan importes, referencia y tipo de cambio en tarjetas y tabla', () => {
  const shown = buildLibreCargaProposal(event('advance'), context());
  shown.movements[0] = { ...shown.movements[0]!, tipoCambio: 20, monedaOrigen: 'USD', cargoMe: 5.8 };
  const html = renderToStaticMarkup(<Partidas shown={shown} currency='MXN' reversal={false} />);
  const cards = html.match(/<ol\b[\s\S]*?<\/ol>/)?.[0] ?? '';
  const table = html.match(/<table\b[\s\S]*?<\/table>/)?.[0] ?? '';
  for (const layout of [cards, table]) {
    for (const label of ['Cuenta', 'Referencia', 'Cargo MXN', 'Abono MXN', 'Divisa / TC', 'F100', '5.8 USD / 20']) {
      expect(layout).toContain(label);
    }
    expect(layout.match(/116\.00/g)).toHaveLength(2);
    expect(layout.match(/MXN\s0\.00/g)).toHaveLength(2);
  }
});

test('rentabilidad sólo con el segmento del embarque activo en tabla y tarjetas',()=>{
  const view = <Rentabilidad company={company}/>, key = ['lc',company,'profit',0];
  expect(render(view,key)).toContain('Cargando rentabilidad');
  expect(render(view,key,{rows:[],count:0})).toContain('Sin partidas aprobadas');
  const row = {reference:'EMB-482',mode:'AIR',segment:'Aéreo',ejercicio:2026,periodo:12,revenue:100,costs:60,profit:40};
  const html = render(view,key,{rows:[row],count:1});
  expect(html.match(/EMB-482/g)).toHaveLength(2);
  expect(html.match(/Aéreo/g)).toHaveLength(2);
  expect(html).toContain('40.00');
  const loss = render(view, key, { rows: [{ ...row, costs: 140, profit: -40 }], count: 1 });
  expect(loss.match(/-MXN\s40\.00/g)).toHaveLength(2);
});

test('la compra conserva fecha efectiva y la aplicación bancaria muestra moneda y línea', () => {
  const purchase = event('purchase', { foreign:true, invoiceReview:{
    serviceEnd:'2026-10-19', capturedOn:'2026-11-03', documentState:'supported', version:'4',
  } });
  const payment = event('payment', { bankEvidence:[
    {line:'bank-07', allocation:'app-2', date:'2026-11-05', currency:'USD', amount:120},
  ] });
  const html = renderToStaticMarkup(<>
    <DetallePropuesta p={purchase} company={firm}/>
    <DetallePropuesta p={payment} company={firm}/>
  </>);
  for(const label of ['2026-10-19 · 2026-11-03', 'PDF registrado en origen', '120.00 USD · bank-07']) {
    expect(html).toContain(label);
  }
});

test('trazabilidad de baja, soporte, partidas de terceros y REP agrupado',()=>{
  const applications = [{id:'invoice-1',uuid,amount:116,applied:116,currency:'MXN' as const,rate:1}];
  const p = { ...event('rep',{ state:'cancelled', cancelledOn:day, reclassifiedOn:day, paymentOn:day,
    rfc:'BBB010101BBB', uuid, relatedUuid:uuid, support:'comprobante', applications,
    allocations:[{shipmentId:'ship',reference:'EMB',mode:'AIR',amount:116,thirdParty:true}],
    supplierBatch:{id:'lote',applications},
  }), poliza_id:'reversa',previous_poliza_id:'origen',status:'approved' as const };
  const html = renderToStaticMarkup(<><DetallePropuesta p={p} company={firm}/><Relaciones p={p}/></>);
  for (const label of ['Reversión registrada','Póliza revertida','por cuenta de terceros',uuid,'comprobante','Aplicaciones']) {
    expect(html).toContain(label);
  }
  const plan = buildLibreCargaProposal(event('advance'),context());
  plan.poliza.supplierBatchId = 'lote';
  const preview = renderToStaticMarkup(<ConfirmarPropuesta data={p.data} shown={plan} disabled approve={()=>{}}/>);
  expect(preview).toContain('Aprobar reversión');
  expect(preview).toContain('lote completo');
  expect(preview).toContain('disabled');
});

test('apertura permite capturar sólo el saldo documental y muestra errores de cotejo',()=>{
  const p = event('sale',{opening:true,cutoff:day,openAmount:70,existingBalance:10});
  const form = renderToStaticMarkup(<SaldoApertura p={p} options={{...context().options,openingAmount:60}}
    error={new Error('Falta catálogo')} accountLabel="Clientes" change={()=>{}}/>);
  for (const label of ['Saldo documental','70.00','10.00','60','Falta catálogo']) expect(form).toContain(label);
});

test('reabrir una propuesta enfoca su detalle y cambiarla elimina el borrador anterior',()=>{
  const calls: string[] = [];
  const select = (next: string) => selectProposal('actual', next, () => calls.push('foco'),
    value => { expect(value).toBeUndefined(); calls.push('limpiar'); }, id=>calls.push(id));
  select('actual');
  expect(calls).toEqual(['foco']);
  select('otra');
  expect(calls).toEqual(['foco','limpiar','otra']);
});

function visit(tree: ReactNode, tag: string, visitProps: (props: Record<string, unknown>) => void) {
  Children.forEach(tree, node => {
    if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(node)) return;
    if (node.type === tag) visitProps(node.props);
    visit(node.props.children, tag, visitProps);
  });
}

test('reabrir la misma fila respeta la altura actual de la cabecera y conserva el foco en el panel', () => {
  const client = new QueryClient();
  const item = event('advance');
  client.setQueryData(['lc', company, 'inbox', 0, 'all'], { rows: [item], count: 1 });
  const header = { offsetHeight: 160 };
  const calls: string[] = [];
  const panel = {
    style: { scrollMarginTop: '' },
    focus: (options: FocusOptions) => { if (options.preventScroll) calls.push('foco'); },
    scrollIntoView: (options: ScrollIntoViewOptions) => {
      if (options.block === 'start') calls.push(panel.style.scrollMarginTop);
    },
  };
  const open = (tree: ReactNode) => controls(tree, Bandeja)[0]!.onSelect(item.id);
  exercise(() => Workspace({ company: firm, manage: true }), [open, tree => {
    visit(tree, 'div', props => {
      if (props.role === 'region' && props.ref) Object.assign(props.ref, { current: panel });
    });
    const restore = replace(globalThis, 'document', { getElementById: (id: string) => id === 'workspace-sticky-header' ? header : null });
    try {
      open(tree);
      header.offsetHeight = 64;
      open(tree);
    } finally { restore(); }
  }], client);
  expect(calls).toEqual(['foco', '172px', 'foco', '76px']);
});

test('una propuesta bloqueada permite rechazar con motivo sin habilitar la vista previa', () => {
  const item = { ...event('purchase_credit'), status: 'blocked' as const, reason: 'Falta el XML.' };
  const reject = (tree: ReactNode) => controls(tree, Button).find(b => b.children === 'Rechazar propuesta')!;
  const typeReason = (tree: ReactNode, value: string) => visit(tree, 'input', props => {
    if (!props.type && typeof props.onChange === 'function') props.onChange({ target: { value } });
  });
  const steps = exercise(() => Revision({ company: firm, p: item, connected: true, close: () => {} }), [
    tree => typeReason(tree, '   '),
    tree => typeReason(tree, 'Comprobante incorrecto'),
    tree => typeReason(tree, ''),
  ]);
  expect(steps.map(tree => reject(tree).disabled)).toEqual([true, true, false, true]);
  for (const tree of steps) {
    expect(controls(tree, Button).find(b => b.children === 'Previsualizar contabilización')?.disabled).toBe(true);
  }
});
