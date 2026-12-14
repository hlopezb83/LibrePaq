import {test,expect,spyOn} from 'bun:test';
import {catalogViews,catalogClient,ledger,ledgerKey,noop} from './catalogo-escenarios';
import {render} from './fiscal-bancos-render';
import {company} from './fiscal-bancos-escenarios';
import {useAccountLedger} from '../src/components/account-ledger/useAccountLedger';
import * as formatters from '../src/lib/formatters';
import * as excel from '../src/lib/excel-export';

test('El catálogo conserva alta, edición, selector, reclasificación, importación y auxiliar',()=>{
  for(const [name,v] of Object.entries(catalogViews)){
    const html=render(v,false,catalogClient(),'/cuentas');
    expect(html.length).toBeGreaterThan(100);
    expect(html).not.toContain('NaN');
    if(name==='alta')expect(html).toContain('Nueva Cuenta Contable');
    if(name==='cambios')expect(html).toContain('Editar Cuenta Contable');
    if(name==='cuentas')expect(html).toContain('Anexo 24');
    if(name==='auxiliar')expect(html).toContain('Prueba auxiliar');
    if(name==='selector')expect(html).toContain(ledger.account.name);
    if(name==='lectura')expect(html).toContain('solo lectura');
    if(name==='archivo')expect(html).toContain('catalogo.csv');
  }
});

async function exportar(respuesta:typeof ledger){
  const q=catalogClient(respuesta);
  const states:ReturnType<typeof useAccountLedger>[]=[];
  function Probe(){states.push(useAccountLedger(company.id,ledger.account.id,noop));return null;}
  const csv=spyOn(formatters,'downloadCsvFile').mockImplementation(noop);
  const libro=spyOn(excel,'exportAccountLedgerXlsx').mockResolvedValue(undefined);
  const retain=spyOn(q,'clear').mockImplementation(noop);
  try{
    render(<Probe/>,false,q);
    const view=states[0]!;
    view.handleExportCsv();
    await view.handleExportXlsx();
    const html=render(catalogViews.auxiliar,false,q);
    return {view,html,csv:csv.mock.calls.slice(),libro:libro.mock.calls.slice(),
      placeholder:q.getQueryCache().find({queryKey:ledgerKey})?.options};
  }finally{csv.mockRestore();libro.mockRestore();retain.mockRestore();q.clear();}
}
test('El auxiliar conserva empresa, periodo y saldo al exportar ambos formatos',async()=>{
  const {csv,libro,view}=await exportar(ledger);
  expect(view.data?.entries[0]?.runningBalance).toBe(1300);
  expect(csv[0]?.[0]).toContain('P10');
  expect(libro[0]?.[2]).toBe(company.rfc);
});

for(const [name,respuesta] of Object.entries({
  empresa:{...ledger,account:{...ledger.account,companyId:'otra'}},
  cuenta:{...ledger,account:{...ledger.account,id:'otra'}},
  ejercicio:{...ledger,ejercicio:2023},
  periodo:{...ledger,periodo:9},
  movimiento:{...ledger,entries:ledger.entries.map(e=>({...e,periodo:11}))}
})){
  test('Bloquea la lectura y exportación del auxiliar que no corresponde por '+name,async()=>{
    const {csv,libro,html,view}=await exportar(respuesta);
    expect(csv).toHaveLength(0);
    expect(libro).toHaveLength(0);
    expect(view.isError).toBe(true);
    expect(html).not.toContain('Prueba auxiliar');
  });
}
test('Al cambiar el rango del auxiliar no ofrece los saldos del periodo anterior',async()=>{
  const {placeholder}=await exportar(ledger);
  expect(placeholder).not.toHaveProperty('placeholderData',expect.any(Function));
});
