import { expect, test } from 'bun:test';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { BankLinePolizaMultiLines, BankLineSinglePreviewTable } from '../src/views/fiscal-bancos/BankLinePolizaMultiLines';
import { CxcCxpTable } from '../src/views/fiscal-bancos/CxcCxpTable';
import { DiotSuppliersTable } from '../src/views/fiscal-bancos/DiotSuppliersTable';

const entries = [
  {id:'gasto',accountCode:'601-01',amount:100.01},
  {id:'iva',accountCode:'118-01',amount:16},
];

test('el reparto de la salida bancaria exige cuadrar hasta el último centavo', () => {
  const table = (amount:number) => render(<BankLinePolizaMultiLines rows={entries}
    bankAmount={amount} affectable={[]} isWithdrawal onChange={() => {}} />);
  expect(table(116.01)).toContain('Partida doble cuadrada');
  expect(table(116)).toContain('Descuadre');
  for (const isWithdrawal of [true,false]) {
    const html = render(<BankLineSinglePreviewTable isWithdrawal={isWithdrawal}
      counterCode="601-01" bankCode="102-01" baseAmt={100.01} ivaAmt={16} amount={116.01} desglosarIva />);
    expect(html).toContain('102-01');
    expect(html).toContain('601-01');
    expect(html).toContain('116.01');
    expect(html).toContain('16.00');
  }
});

test('la cartera muestra las parcialidades con el saldo insoluto en ambos sentidos', () => {
  for (const mode of ['CXC','CXP'] as const) {
    const html = render(<CxcCxpTable mode={mode}
      items={[{
        cfdiId:'doc',uuid:'11111111-1111-1111-1111-111111111111',direction:mode==='CXC'?'EMITIDO':'RECIBIDO',
        rfc:'AAA010101AAA',nombre:'Operador',serieFolio:'A-21',fecha:'2026-12-01',
        moneda:'MXN',tipoCambio:1,totalOriginalMxn:101.02,totalPagadoMxn:20.01,
        saldoInsolutoMxn:81.01,daysPast:10,bucket:'0_30',
        parcialidades:[{paymentUuid:'22222222-2222-2222-2222-222222222222',fechaPago:'2026-12-11',numParcialidad:1,impPagadoMxn:20.01}],
      }]}
      expandedIds={new Set(['doc'])} onToggleExpanded={() => {}}
      bucketMeta={[{key:'0_30', label:'Al corriente',badgeClass:'vigente'}]} />);
    expect(html).toContain(mode === 'CXC' ? 'por cobrar' : 'por pagar');
    expect(html).toContain('parcialidades-doc');
    expect(html).toContain('20.01');
    expect(html).toContain('81.01');
  }
});

test('la DIOT acumula importaciones y tasas distintas y conserva el estado del tercero', () => {
  const totals = {actosPagados16:200.01,actosPagados8:40.09,ivaAcreditable16:32,ivaRetenido:1.11,isrRetenido:2};
  const html = render(<DiotSuppliersTable mesName="Diciembre" ejercicio={2026} totals={totals}
    rows={[{...totals,rfc:'AAA010101AAA',nombre:'Importador',tipoTercero:'04',tipoOperacion:'02',cfdiCount:1,
      importacionesTangibles16:12.08, importacionesIntangibles16:2.14, batchLine:'04|02|AAA010101AAA',
      isEfos:true,efosStatus:'PRESUNTO_EFOS'}]} onClassifySupplier={() => {}} />);
  expect(html).toContain('254.32');
  expect(html).toContain('Presunto EFOS');
  expect(html).toContain('1.11');
});
