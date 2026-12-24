import { expect, mock, spyOn, test } from 'bun:test';
import type { BankStatementLine, CxcCxpDocumentRow } from '../src/shared/types';
import type { CxcCxpBankMatchInfo } from '../src/shared/engine/cxc-cxp-bank-match';
import { groupCxcCxpByCounterparty } from '../src/shared/engine/cxc-cxp-party-statements';
import { localApiClient } from '../src/lib/api-client';
import { usePanelCartera } from '../src/views/fiscal-bancos/CxcCxpTab';
import { CxcCxpStatementView } from '../src/views/fiscal-bancos/CxcCxpStatementView';
import { CxcCxpTable } from '../src/views/fiscal-bancos/CxcCxpTable';
import { FiscalInbox } from '../src/views/fiscal-bancos/FiscalInbox';
import { ConciliacionContenido } from '../src/views/fiscal-bancos/ConciliacionContenido';
import { usePanelConciliacion } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { SelectorCuentaBancaria } from '../src/views/fiscal-bancos/SelectorCuentaBancaria';
import { bankProps, render, screenState } from './fiscal-bancos-render';
import { base, fiscalClient } from './fiscal-bancos-escenarios';
import { SAMPLE_RECON, SAMPLE_ACCOUNT } from './fiscal-bancos-datos';
import { exercise } from './fiscal-bancos-transiciones';
import { conPantalla } from './piloto-dom';

const noop = () => {};
const { companyId, year, period } = base;
const usd = { ...SAMPLE_ACCOUNT, id:'usd', code:'102-01-004', currency:'USD' as const,
  bankEligibility:'verified' as const, bankValidFrom:'2025-10-08', bankValidTo:'2025-10-30' };

test('Sin bancos vigentes se explica cómo acreditarlos y sin selección se ocultan movimientos previos', () => {
  const state = screenState(() => usePanelConciliacion(bankProps()));
  const empty = render(<ConciliacionContenido {...state} effectiveBankId="" bankAccounts={[]}/>);
  expect(empty).toContain('Sin cuentas bancarias disponibles para este periodo');
  expect(empty).toContain('Ir a Catálogo de Cuentas');
  const select = render(<SelectorCuentaBancaria bankAccounts={[]} effectiveBankId="" setSelectedBankId={noop}/>);
  expect(select).toContain('Sin cuentas disponibles. Revisa el catálogo y la vigencia.');
  expect(select).toContain('disabled');
  const choose = render(<ConciliacionContenido {...state} effectiveBankId="" bankAccounts={[usd]}/>);
  expect(choose).toContain('Elige una cuenta para ver su estado');
  for (const html of [empty,choose]) expect(html).not.toContain(SAMPLE_RECON.statementLines[0]!.referencia);
});

test('La cartera descarta fuera de vigencia y rechaza respuestas de otro cliente, banco o divisa', async () => {
  const client = fiscalClient();
  const account = { ...usd,bankValidTo:'2025-11-15' };
  const makeLine = (fecha:string) => ({
    ...SAMPLE_RECON.statementLines[0]!, accountId:account.id, ejercicio:year, periodo:period, fecha,
  });
  const lines = ['2025-10-07','2025-10-08','2025-10-31','2025-11-01'].map(makeLine);
  client.setQueryData(['reports',companyId,year,period],{trialBalance:[
    account, {...account,companyId:'ajeno',id:'ajeno'}, {...account,id:'viejo',code:'102-01-001'}
  ]});
  const read = spyOn(localApiClient,'getBankReconciliation').mockResolvedValue({...SAMPLE_RECON,account,statementLines:lines});
  try {
    // Recuperar la consulta creada por la propia vista, sin montar el árbol completo del ERP.
    const [query] = exercise(() => {
      usePanelCartera({activeCompanyId:companyId,currentYear:year,currentPeriod:period});
      return client.getQueryCache().find<BankStatementLine[]>({queryKey:['cxc-cxp-bank-lines'],exact:false});
    }, [], client);
    if(!query) throw Error('No se registró la consulta de cartera');
    expect(await query.fetch()).toEqual(lines.slice(1,3).map(l=>({...l,currency:'USD'})));
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(companyId,account.id,year,period);
    for(const conflict of [{companyId:'ajena'}, {accountId:'otra'}, {currency:'MXN' as const}]){
      read.mockResolvedValueOnce({...SAMPLE_RECON,account,statementLines:[{...lines[1]!,...conflict}]});
      await expect(query.fetch()).rejects.toThrow('Cuenta bancaria inconsistente.');
    }
    read.mockResolvedValueOnce({...SAMPLE_RECON,account:{...account,id:'sustituida'},statementLines:[]});
    await expect(query.fetch()).rejects.toThrow('Cuenta bancaria inconsistente.');
  } finally {read.mockRestore();}
});

test('El aviso de pago sin REP conserva importe, moneda y referencia en la tabla y el estado por cliente', async () => {
  const row:CxcCxpDocumentRow = {cfdiId:'doc',uuid:'11111111-1111-1111-1111-111111111111',direction:'EMITIDO',
    rfc:'AAA010101AAA',nombre:'Cliente de prueba',serieFolio:'A-21',fecha:'2026-12-01',moneda:'USD',tipoCambio:20,
    totalOriginalMxn:500,totalPagadoMxn:0,saldoInsolutoMxn:500,bucket:'0_30',daysPast:1,parcialidades:[]};
  const match:CxcCxpBankMatchInfo = {bankLineId:'ln1',fecha:'2026-12-02',referencia:'REF-USD',
    descripcion:'Depósito en dólares',amount:25,currency:'USD',matchReason:'MONTO_EXACTO'};
  const matches = new Map([[row.cfdiId,[match]]]);
  const html = render(<CxcCxpTable mode="CXC" items={[row]} bankMatchesByCfdiId={matches}
    bucketMeta={[{key:'0_30',label:'0-30',badgeClass:''}]} expandedIds={new Set()} onToggleExpanded={noop}/>);
  expect(html).toContain('REF-USD');
  expect(html).toContain('25.00 USD');
  await conPantalla(async p => {
    await p.render(<CxcCxpStatementView mode="CXC" groups={groupCxcCxpByCounterparty([row])}
      bankMatchesByCfdiId={matches} onExportPartyXlsx={noop} onPrintPartyPdf={noop}/>);
    await p.click(p.root.querySelector('button[aria-expanded="false"]')!);
    expect(p.root.textContent).toContain('Posible pago en banco sin REP');
    expect(p.root.textContent).toContain('25.00 USD');
    expect(p.root.querySelector('[title*="REF-USD"]')?.getAttribute('title')).toContain('Depósito en dólares');
  });
});

test('Una compra del libro de prueba conserva la alerta fiscal y previene duplicar la póliza', async () => {
  await conPantalla(async p => {
    const scope={company:companyId,year,month:period};
    p.client.setDefaultOptions({queries:{enabled:false,gcTime:0}});
    p.client.setQueryData(['erp27-fiscal',scope],[{document:'invoice',version:'v1',folio:'INV-01',
      emisor_nombre:'Proveedor',moneda:'USD',total:100,poliza_id:'PRUEBA-01',versioned:true,decision:'Pendiente',
      percentage:null,nature:'Servicio',reason:'Revisión'}]);
    const refresh=mock(noop);
    await p.render(<FiscalInbox scope={scope} refresh={refresh}/>);
    await p.click(p.root.querySelector('button')!);
    expect(p.root.textContent).toContain('Póliza del libro de prueba PRUEBA-01');
    expect(p.root.textContent).toContain('sin volver a registrar la compra');
    expect(p.root.textContent).toContain('Cierre fiscal bloqueado');
    expect(refresh).not.toHaveBeenCalled();
  });
});
