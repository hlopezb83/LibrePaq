import { test, expect } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { selectProposal, Workspace } from '../src/views/LibreCargaView';
import { Rentabilidad } from '../src/views/librecarga/Rentabilidad';
import { DetallePropuesta, Relaciones } from '../src/views/librecarga/DetallePropuesta';
import { ConfirmarPropuesta } from '../src/views/librecarga/ConfirmarPropuesta';
import { SaldoApertura } from '../src/views/librecarga/SaldoApertura';
import { company, context, day, event, uuid } from './librecarga-fixtures';
import type { Company } from '../src/shared/types';
import { buildLibreCargaProposal } from '../src/lib/librecarga/propuesta';

const firm: Company = {
  id: company, name: 'Empresa B', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day,
};

function render(node: ReactNode, key: (string|number)[], data?: unknown) {
  const client = new QueryClient({ defaultOptions:{ queries:{ retry:false, gcTime:Infinity } } });
  if (data) client.setQueryData(key, data);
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

test('rentabilidad sólo con el segmento del embarque activo en tabla y tarjetas',()=>{
  const view = <Rentabilidad company={company}/>, key = ['lc',company,'profit',0];
  expect(render(view,key)).toContain('Cargando rentabilidad');
  expect(render(view,key,{rows:[],count:0})).toContain('Sin partidas aprobadas');
  const row = {reference:'EMB-482',mode:'AIR',segment:'Aéreo',ejercicio:2026,periodo:12,revenue:100,costs:60,profit:40};
  const html = render(view,key,{rows:[row],count:1});
  expect(html.match(/EMB-482/g)).toHaveLength(2);
  expect(html.match(/Aéreo/g)).toHaveLength(2);
  expect(html).toContain('40.00');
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
