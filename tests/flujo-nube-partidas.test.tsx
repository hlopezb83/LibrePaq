import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {usePolizaBancaria} from '../src/views/fiscal-bancos/BankLinePolizaModal';
import {useEstadoCuentaPdf} from '../src/views/fiscal-bancos/BankPdfImportModal';
import {bankN1Api} from '../src/lib/api/bank-n1.api';
import {supabaseBankN1} from '../src/lib/supabase/supabase-bank-n1';
import {exercise} from './fiscal-bancos-transiciones';
import {SAMPLE_ACCOUNT as bank,SAMPLE_RECON} from './fiscal-bancos-datos';

const accounts=[bank,...[
  ['601-01','Comisiones bancarias'],['702-01','Productos financieros'],['102-02','Banco distinto'],
  ['213-01-002','ISR'],['213-01-001','IVA'],['201-01-001','Proveedor'],['105-01-001','Cliente'],
  ['118-01-001','IVA acreditable'],['119-01-001','IVA pendiente'],['209-01-001','IVA pendiente'],
  ['208-01-001','IVA cobrado']
].map(([code,name],n)=>({...bank,id:'cuenta'+n,code:code!,name:name!}))];

for(const withdrawal of [true,false]){
  test('El desglose de '+(withdrawal?'pagos':'cobros')+' PPD compensa el IVA y cuadra al centavo',()=>{
    const line={...SAMPLE_RECON.statementLines[0]!,cargoBanco:withdrawal?116.01:0,abonoBanco:withdrawal?0:116.01};
    const close=mock(()=>{});
    const hook=()=>usePolizaBancaria({line,accounts,currentBankAccountId:bank.id,isSubmitting:false,onSubmit:()=>{},onClose:close});
    const steps=exercise(hook,[
      s=>s.applyPreset('COMISION'),
      s=>{
        expect(s.counterCode).toBe('601-01');
        expect([s.baseAmt,s.ivaAmt]).toEqual([100.01,16]);
        s.applyPreset('INTERES');
      },
      s=>{
        expect(s.counterCode).toBe('702-01');
        expect(s.ivaAmt).toBe(0);
        s.applyPreset('TRASPASO');
      },
      s=>{
        expect(s.counterCode).toBe('102-02');
        s.applyPreset('IMPUESTOS');
      },
      s=>{
        expect(s.multiRows.map(row=>row.amount)).toEqual([58,58.01]);
        expect(s.isMultiBalanced).toBe(true);
        s.applyPreset('PPD_IVA');
      },
      s=>{
        expect(s.multiRows.map(row=>[row.accountCode,row.side,row.amount])).toEqual(withdrawal?[
          ['201-01-001','CARGO',116.01],['118-01-001','CARGO',16],['119-01-001','ABONO',16]
        ]:[
          ['105-01-001','ABONO',116.01],['209-01-001','CARGO',16],['208-01-001','ABONO',16]
        ]);
        expect(s.isMultiBalanced).toBe(true);
        s.setMultiRows(s.multiRows.slice(0,2));
      },
      s=>{
        expect(s.isMultiBalanced).toBe(false);
        s.handleSafeClose();
      },
      s=>{
        expect(s.confirmDiscard).toBe(true);
        expect(close).not.toHaveBeenCalled();
        s.handleSafeClose();
      }
    ],undefined,deps=>deps.length===1&&deps[0]===line.id);
    expect(steps.at(-1)?.confirmDiscard).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });
}

test('Importar el PDF exige confirmación, respeta permisos y admite reintentos sin duplicados',async()=>{
  const rows=[{fecha:'2026-10-01',descripcion:'Prueba',referencia:'A',cargo:100,abono:0}];
  const extract=mock<typeof bankN1Api.extractBankPdfStatement>().mockResolvedValue({ok:true,movimientos:rows});
  const save=mock<typeof bankN1Api.importBankPdfLines>().mockResolvedValue(SAMPLE_RECON);
  const spies=[bankN1Api,supabaseBankN1].flatMap(api=>[
    spyOn(api,'extractBankPdfStatement').mockImplementation(extract),
    spyOn(api,'importBankPdfLines').mockImplementation(save)
  ]);
  const errorSpy=spyOn(toast,'error').mockReturnValue('pdf-err');
  const imported=mock((_id:string)=>{});
  const close=mock(()=>{});
  const hook=(isReadOnlyClient=false)=>useEstadoCuentaPdf({
    isOpen:true,dialogRef:{current:null},companyId:bank.companyId,accountId:bank.id,isPeriodLocked:false,
    isReadOnlyClient,onClose:close,onImported:imported
  });
  try{
    const [locked]=exercise(()=>hook(true),[]);
    const file=new File(['%PDF-fixture'],'estado.pdf',{type:'application/pdf'});
    const target={files:[file],value:'previo'};
    await Reflect.apply(locked!.handleFileChange,undefined,[{target}]);
    expect(target.value).toBe('');
    expect(extract).not.toHaveBeenCalled();
    const states=exercise(hook,[
      s=>s.setRows([{...rows[0]!,_rowId:'r1',cargoDraft:'100',abonoDraft:''}]),
      s=>{s.updateRow('r1','referencia','Corregida');s.updateRowAmount('r1','cargo','$1,532.45');},
    ]);
    const state=states.at(-1)!;
    await Reflect.apply(state.handleFileChange,undefined,[{target}]);
    expect(extract).toHaveBeenCalledWith(bank.companyId,btoa('%PDF-fixture'),'application/pdf');
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error('Error de prueba'));
    await state.handleConfirmImport();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(imported).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    await Promise.all([state.handleConfirmImport(),state.handleConfirmImport()]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(bank.companyId,bank.id,[{
      fecha:'2026-10-01',descripcion:'Prueba',referencia:'Corregida',cargoBanco:1532.45,abonoBanco:0
    }]);
    expect(imported).toHaveBeenCalledWith(bank.companyId);
    expect(close).toHaveBeenCalledTimes(1);
  }finally{errorSpy.mockRestore();for(const spy of spies)spy.mockRestore();}
});
