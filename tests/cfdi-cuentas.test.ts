import { expect, test } from 'bun:test';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { makeCfdi } from './cfdi-escenarios';
import { resolveDefaultAccountsForCfdi, buildContabilizarPreviewMovements } from '../src/views/cfdi/cfdiXmlUploadHelpers';
const accounts=BASE_COMPANY_ACCOUNTS.map(a=>({
  ...a,id:'id-'+a.code,companyId:'comp-1',initialBalance:a.initialBalance??0,initialBalanceComputed:a.initialBalance??0,
  periodCharges:0,periodCredits:0,finalBalance:a.initialBalance??0,
}));

for(const direction of ['EMITIDO','RECIBIDO'] as const){
  for(const metodoPago of ['PUE','PPD'] as const){
    test('Propuesta '+direction+' '+metodoPago+' cuadra al centavo y separa el impuesto',()=>{
      const doc=makeCfdi({direction,metodoPago});
      const {operationAccountCode,counterAccountCode}=resolveDefaultAccountsForCfdi(doc,accounts);
      expect(operationAccountCode).toStartWith(direction==='EMITIDO'?'401-':'601-');
      if (metodoPago==='PUE') {
        expect(counterAccountCode).toBe('');
        expect(buildContabilizarPreviewMovements(doc,accounts,operationAccountCode,'')).toEqual([]);
      } else expect(counterAccountCode).toStartWith(direction==='EMITIDO'?'105-':'201-');
      const rows=buildContabilizarPreviewMovements(doc,accounts,operationAccountCode,counterAccountCode||'102-01-001');
      expect(rows.reduce((sum,row)=>sum+Math.round(row.cargo*100),0)).toBe(116000);
      expect(rows.reduce((sum,row)=>sum+Math.round(row.abono*100),0)).toBe(116000);
      expect(rows.some(row=>row.cargo+row.abono===160)).toBe(true);
    });
  }
}

test('Una nota de crédito sobre una compra PPD evita banco aunque se haya recibido una forma de pago',()=>{
  const note=makeCfdi({tipoComprobante:'E',metodoPago:'PPD'});
  const result=resolveDefaultAccountsForCfdi(note,accounts,{relatedIsPpd:true});
  expect(result.counterAccountCode).toStartWith('201-');
  expect(buildContabilizarPreviewMovements(null,accounts,'','')).toEqual([]);
  expect(resolveDefaultAccountsForCfdi(note,[])).toEqual({operationAccountCode:'',counterAccountCode:''});
  const original=buildContabilizarPreviewMovements(note,accounts,'','');
  expect(original[0]?.code).toBe(result.counterAccountCode);
  expect(original[0]?.cargo).toBe(1160);
  expect(buildContabilizarPreviewMovements(note,accounts,'inexistente','desconocida')).toEqual(original);
  const cancelled=makeCfdi({statusSat:'CANCELADO'});
  expect(buildContabilizarPreviewMovements(cancelled,accounts,'','')).toEqual([]);
  expect(resolveDefaultAccountsForCfdi(cancelled,accounts)).toEqual({operationAccountCode:'',counterAccountCode:''});
});
