import { test, expect, spyOn } from 'bun:test';
import { localApiClient } from '../src/lib/api-client';
import { isCloudBackendActive } from '../src/lib/supabase';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { bankProps, screenState, render } from './fiscal-bancos-render';
import { company, base } from './fiscal-bancos-escenarios';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { useBankCsvMapperState } from '../src/views/fiscal-bancos/BankCsvMapperModal';
import { useConciliacionTabActions } from '../src/views/fiscal-bancos/useConciliacionTabActions';
import { useEstadoCuentaPdf } from '../src/views/fiscal-bancos/BankPdfImportModal';
import { EstadoCuentaPdfContenido } from '../src/views/fiscal-bancos/EstadoCuentaPdfContenido';
import * as lib from '../src/views/fiscal-bancos/BankReconciliationExport';

const accountId = SAMPLE_ACCOUNT.id;
const companyId = company.id;
const noop=()=>{};
const pago = {fecha:'2025-10-22',referencia:'B-1',descripcion:'Pago de prueba',cargo:45.67,abono:0};

test('CSV respeta el bloqueo, transporta los signos correctos y permite reintentar un envío fallido', async () => {
  const csv=spyOn(isCloudBackendActive()?supabaseCloudApi:localApiClient,'addBankStatementLines').mockResolvedValue(SAMPLE_RECON);
  const mount=(isWriteLocked:boolean)=>screenState(()=>useBankCsvMapperState({ ...base,accountId,isWriteLocked }));
  try {
    const bank=mount(false);
    await bank.openFile(new File(['fecha,descripcion,monto\n2025-10-22,Pago de prueba,-45.67'],'banco.csv'));
    await bank.openFile(new File([''],'sin-filas.csv'));
    const broken=new File(['Error'],'fallo.csv');
    const read=spyOn(broken,'arrayBuffer').mockRejectedValue(new Error('Fallo de lectura'));
    try {
      await mount(true).openFile(broken);
      expect(read).not.toHaveBeenCalled();
      await bank.openFile(broken);
      expect(read).toHaveBeenCalledTimes(1);
    } finally { read.mockRestore(); }
    const target={files:[],value:'previo'};
    Reflect.apply(bank.handleFileChange,undefined,[{target}]);
    expect(target.value).toBe('');
    bank.closeModal();
    await mount(true).confirmImport([pago]);
    await bank.confirmImport([]);
    expect(csv).not.toHaveBeenCalled();
    csv.mockRejectedValueOnce(new Error('Error de conexión simulado'));
    await bank.confirmImport([pago]);
    await bank.confirmImport([pago]);
    expect(csv).toHaveBeenCalledTimes(2);
    expect(csv.mock.calls[1]?.[0]).toEqual({companyId,accountId,lines:[{
      fecha:pago.fecha,descripcion:pago.descripcion,referencia:pago.referencia,cargoBanco:45.67,abonoBanco:0,
    }]});
  } finally { csv.mockRestore(); }
});

test('Conciliación imprime el mismo saldo que Excel y espera una fórmula calculada', async()=>{
  const props=bankProps();
  const state=screenState(()=>useConciliacionTabActions({...base,companyName:company.name,companyRfc:company.rfc,
    effectiveBankId:accountId,isWriteLocked:false,reconData:SAMPLE_RECON,reconFormula:props.reconFormula}));
  const excel=spyOn(lib,'exportBankReconciliationXlsx').mockResolvedValue(undefined);
  const pdf=spyOn(lib,'printBankReconciliationPdf').mockReturnValue(false);
  try {
    const missing=screenState(()=>useConciliacionTabActions({...base,companyName:company.name,companyRfc:company.rfc,
      effectiveBankId:accountId,isWriteLocked:false,reconData:SAMPLE_RECON,reconFormula:null}));
    missing.handlePrintPdf();
    await missing.handleExportExcel();
    expect(excel).not.toHaveBeenCalled();
    expect(pdf).not.toHaveBeenCalled();
    await state.handleExportExcel();
    state.handlePrintPdf();
    excel.mockRejectedValueOnce(new Error('Fallo de Excel simulado'));
    await state.handleExportExcel();
    expect(excel.mock.calls).toHaveLength(2);
    expect(pdf.mock.calls[0]?.[0]).toEqual(excel.mock.calls[0]?.[0]);
    expect(pdf.mock.calls[0]?.[0].bankStatementFinalBalance).toBe(state.bankStatementBalance);
    expect(pdf.mock.calls[0]?.[0].companyRfc).toBe(company.rfc);
  } finally { excel.mockRestore();pdf.mockRestore(); }
});

test('PDF distingue movimientos válidos, ambos importes, importes vacíos y fechas ausentes',()=>{
  const state=screenState(()=>useEstadoCuentaPdf({isOpen:true,dialogRef:{current:null},companyId,accountId,
    isPeriodLocked:false,onFeedback:noop,onImported:noop,onClose:noop}));
  const rows=[pago,{...pago,abono:1},{...pago,cargo:0},{...pago,fecha:''}].map((r,i)=>({
    ...r,_rowId:String(i),cargoDraft:String(r.cargo),abonoDraft:String(r.abono),
  }));
  const meta={banco:'Banco',cuenta:'40001',moneda:'MXN',periodo:'2025-10'};
  const html=render(<EstadoCuentaPdfContenido {...state} meta={meta} rows={rows}/>);
  expect(html).toContain('3 filas por revisar');
  expect(html).toContain('Pago de prueba');
  const good=render(<EstadoCuentaPdfContenido {...state} meta={meta} rows={rows.slice(0,1)}/>);
  expect(good).not.toContain('por revisar');
  expect(good).toContain('45.67');
});

test('La tolerancia bancaria sólo cubre hasta cinco centavos en ambos sentidos',()=>{
  const formula={cargosBancoNoRegistrados:0,depositosBancoNoRegistrados:0,
    cargosContablesEnTransito:0,abonosContablesEnTransito:0,saldoConciliadoEstimado:1000};
  expect(lib.BANK_ROUNDING_TOLERANCE_CENTS).toBe(5);
  for(const cents of [-6,-5,0,5,6]) {
    const proof=lib.computeBankReconciliationProof(SAMPLE_RECON,formula,1000+cents/100);
    expect(proof.diferenciaCuadre).toBe(cents/100);
    expect(proof.isCuadrada).toBe(Math.abs(cents)<=5);
    expect(proof.redondeo).toBe(Math.abs(cents)<=5?cents/100:0);
  }
});
