import {expect,test} from 'bun:test';
import {type AccountLedgerData,type ExecutiveDeliverableKpis,resolveKpisFromReports} from '../src/lib/excel-export';
import {buildLedgerSheet} from '../src/lib/excel-auxiliar';
import {buildTopCounterpartyAging,type TopCounterpartyAgingRow} from '../src/lib/excel-bancarios-cxc-sheets';
import {reportData} from './reportes-escenarios';

test('El mayor protege las referencias y conserva saldos con y sin movimientos',()=>{
  const data:AccountLedgerData={account:{code:'102/01',name:'Cuenta'},periodo:10,ejercicio:2026,initialBalance:900.11,
    entries:[{fecha:'2026-10-01',tipoPoliza:'EGRESO',folioPoliza:4,accountCode:'102/01',accountName:'Cuenta',
      referencia:'=SUM(1)',concepto:'Pago',cfdiUuid:'DOC',cargo:0,abono:101.02,runningBalance:799.09}]};
  const {sheet,fileName}=buildLedgerSheet(data,'Octubre','AAA010101AAA');
  expect(fileName).toBe('Mayor_102_01_2026_P10.xlsx');
  expect(sheet.data.at(-2)?.[4]).toMatchObject({value:"'=SUM(1)"});
  expect(sheet.data.at(-1)?.slice(-3)).toMatchObject([{value:0},{value:101.02},{value:799.09}]);
  const empty=buildLedgerSheet({...data,entries:[]},'Octubre','AAA010101AAA');
  expect(empty.sheet.data.at(-1)?.at(-1)).toMatchObject({value:900.11});
});

test('El resumen conserva los valores proporcionados y la cartera vacía',()=>{
  const {current,fiscalData}=reportData();
  const kpis:ExecutiveDeliverableKpis={saldoBancos:0,ventasMes:245.67};
  const aging:TopCounterpartyAgingRow[]=buildTopCounterpartyAging([]);
  expect(aging).toEqual([]);
  expect(resolveKpisFromReports(current,fiscalData,kpis)).toMatchObject(kpis);
});
