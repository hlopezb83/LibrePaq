import type { AccountingRuleRecord } from '../src/shared/types/accounting-rules.types';
import { expect, test } from 'bun:test';
import { cfdi, context, day, event } from './librecarga-fixtures';
import type { AccountWithBalance, Company, FixedAssetRecord } from '../src/shared/types';
import { computeFixedAssetWithDepreciation, computeFixedAssetDisposalSummary } from '../src/shared/engine/fixed-assets.engine';
import { computeAnnualFixedAssetFiscalDeduction } from '../src/shared/engine/annual-tax-assets.helper';
import { computeArt57LossCarryforwards } from '../src/shared/engine/annual-tax-balances.helper';
import { truncate4 } from '../src/shared/engine/annual-tax-inflation.helper';
import { computeAnnualTaxSummary } from '../src/shared/engine/annual-tax.engine';
import { analyzeAsambleaTraspaso } from '../src/shared/engine/asamblea-traspaso.engine';
import { resolveMatchingAccountingRule } from '../src/shared/engine/auto-poliza-account-resolver';
import { computeRepDocBreakdown, resolveDrMxnAmounts, type ComputedRepBreakdown, type ComputedRepDocEntry } from '../src/shared/engine/auto-poliza-related';
import { toMxnCents } from '../src/shared/engine/auto-poliza-movement';
import { buildCreditNoteEgresoMovements } from '../src/shared/engine/auto-poliza-rules';
import { validateBankLineAmounts } from '../src/shared/engine/bank-reconciliation-validation.engine';
import { extractNominaSubsidioCents, computeNominaDeductibleCents, resolveRecibidoDeductiblePct } from '../src/shared/engine/cash-basis-fiscal.helper';
import { computeCostOfSales, isPurchaseCostAccount, isInventoryAssetAccount, type ComputeCostOfSalesInput } from '../src/shared/engine/cost-of-sales.engine';
import { resolveDrPaymentInfo } from '../src/shared/engine/cxc-cxp-helpers';
import { computeDashboardCashCoverage } from '../src/shared/engine/dashboard.engine';
import { buildFinancialStatementsFromTrialBalance } from '../src/shared/engine/financial-reports.engine';
import { buildBalanzaCsvRows, buildEstadoResultadosCsvRows } from '../src/shared/engine/deliverables-summary.helper';

const firm: Company = { id:'comp-test',name:'Ejemplo',rfc:'AAA010101AAA',regimenFiscal:'601',codigoPostal:'01000',
  maskFormat:'',currentPeriod:12,currentYear:2025,createdAt:day };

const vehiculo: FixedAssetRecord = {
  id:'fa',companyId:firm.id,codigo:'U1',nombre:'Vehículo',categoria:'TRANSPORTE_25',
  fechaAdquisicion:'2025-01-01',cfdiUuid:'A',montoOriginalInversion:500000,tasaAnualPct:25,
  mesesDepreciadosPrevios:0,inpcAdquisicion:138.726,inpcMedioPeriodo:140.405,cuentaActivoCode:'156-01-001',
  cuentaDepAcumCode:'171-01-001',cuentaGastoDepCode:'601-01-006',estatus:'ACTIVO',createdAt:day,
};

test('vehículos de igual costo conservan su clasificación explícita y el tratamiento por nombre',()=>{
  const value=(opts: Partial<FixedAssetRecord>)=>computeAnnualFixedAssetFiscalDeduction([{...vehiculo,...opts}],2025);
  const truck=value({vehicleCapType:'CARGA_EXENTO'}), electric=value({vehicleCapType:'AUTO_ELECTRICO'});
  expect(truck).toBeGreaterThan(electric);
  expect(electric).toBeGreaterThan(value({vehicleCapType:'AUTO_COMBUSTION'}));
  expect(value({nombre:'Camión de reparto'})).toBe(truck);
  expect(value({nombre:'Auto híbrido'})).toBe(electric);
  expect(value({nombre:'Sedán'})).toBe(value({vehicleCapType:'AUTO_COMBUSTION'}));
  expect(computeAnnualFixedAssetFiscalDeduction([vehiculo],2025,undefined,new Set(['A']))).toBe(0);
});

test('el último mes agota los centavos pendientes en libros, en la baja y en la deducción anual', () => {
  const inpc = [{ year: 2025, month: 6, inpcValue: 100 }];
  const enero = { ejercicio: 2025, periodo: 1, customInpcEntries: inpc };
  for (const [nombre, tope, saldo, vehicleCapType] of [
    ['Camión eléctrico', 500000.01, 10416.67], ['Auto híbrido', 250000, 5208.33], ['Sedán', 175000, 3645.83],
    ['Sedán', 250000, 5208.33, 'AUTO_ELECTRICO'], ['Camión', 175000, 3645.83, 'AUTO_COMBUSTION']
  ] as const) {
    const activo = { ...vehiculo, nombre, vehicleCapType, fechaAdquisicion: '2021-01-01', inpcAdquisicion: 100,
      montoOriginalInversion: 500000.01, mesesDepreciadosPrevios: 47 };
    expect(computeFixedAssetDisposalSummary(activo, '2025-01-01', 0, 100)).toMatchObject({
      valorNetoContable: 10416.67, fiscalMoiTope: tope, saldoPendienteFiscal: saldo
    });
    expect(computeFixedAssetWithDepreciation(activo, enero)).toMatchObject({
      depreciacionMensualContable: 10416.67, depreciacionMensualFiscalActualizada: saldo,
      depreciacionAcumuladaTotal: 500000.01, valorNetoEnLibros: 0
    });
    expect(computeAnnualFixedAssetFiscalDeduction([activo], 2025, inpc)).toBe(saldo);
    expect(computeFixedAssetWithDepreciation(activo, { ...enero, periodo: 13 })).toMatchObject({
      depreciacionMensualContable: 0, depreciacionMensualFiscalActualizada: 0, valorNetoEnLibros: 10416.67
    });
  }
});

test('ejercicio vacío no inventa pérdidas, pagos ni saldo de asamblea',()=>{
  expect(computeArt57LossCarryforwards([],2025,10000).aplicadasCents).toBe(0);
  expect(truncate4(1.23459)).toBe(1.2345);
  const annual=computeAnnualTaxSummary({company:firm,ejercicio:2025,trialBalance:[],monthlyBalancesByPeriod:[],
    fixedAssetsFiscalDeduction:0,paymentsProvisioned:0,inputs:{}});
  expect(annual).toMatchObject({ejercicio:2025});
  const params={companyId:firm.id,ejercicio:2025,periodo:1,polizasInYear:[]};
  const first=analyzeAsambleaTraspaso({...params,accounts:[]});
  expect(first.sourceAccount).toBeNull();
  expect(first.canGenerate).toBe(false);
  const account={...context().accounts[0]!,code:'305-02-001',satGroupCode:'305.02',initialBalance:10,isAffectable:true};
  const second=analyzeAsambleaTraspaso({...params,accounts:[account]});
  expect(second.sourceAccount?.code).toBe(account.code);
});

test('la regla por RFC y prioridad coincide con la deducibilidad sobre flujo',()=>{
  const doc=cfdi(event('purchase'));
  const rule:AccountingRuleRecord={ id:'R',companyId:firm.id,name:'R',matchRfc:doc.emisorRfc,
    matchClaveProdServ:doc.claveProdServ,matchUsoCfdi:doc.usoCfdi,direction:'RECIBIDO',operationAccountCode:'601-01-003',
    counterAccountCode:null,deductiblePct:65,priority:2,autoLearned:false,createdAt:day,updatedAt:day };
  const list=[{...rule,id:'R3',priority:3,deductiblePct:35},{...rule,id:'R1',matchRfc:'OTRA',priority:1},rule];
  expect(resolveRecibidoDeductiblePct(doc,list)).toBe(65);
  expect(resolveMatchingAccountingRule(doc,list)?.id).toBe('R');
  const payroll={...doc,xmlRaw:'<Nomina TotalPercepciones="100"><Percepciones TotalExento="20"/></Nomina>'};
  expect(computeNominaDeductibleCents(payroll,1)).toBe(9060);
});

test('REP conserva los valores al pago y al devengo en dos monedas',()=>{
  const row={idDocumento:'D',numParcialidad:1,impSaldoAnt:100,impPagado:50,impSaldoInsoluto:50,monedaDr:'USD'};
  const payment=cfdi(event('rep'),{moneda:'MXN',total:900});
  const target=cfdi(event('sale'),{moneda:'USD',tipoCambio:17});
  expect(toMxnCents(50,target)).toBe(85000);
  expect(resolveDrMxnAmounts(row,'USD',18,17)).toMatchObject({payMxnCents:90000,histMxnCents:85000});
  expect(resolveDrPaymentInfo(payment,row,target,true).paidMxn).toBe(900);
  expect(resolveDrPaymentInfo(payment,row,target,false).paidMxn).toBe(850);
  expect(resolveDrPaymentInfo(payment,{...row,equivalenciaDr:0.05},target,false).paidMxn).toBe(1000);
});

test('una nota con retenciones no genera una segunda partida de banco',()=>{
  const doc=cfdi(event('sale_credit'),{tipoComprobante:'E',ivaRetenido:4,isrRetenido:10,total:102});
  const {accounts}=context();
  expect(()=>buildCreditNoteEgresoMovements(doc,accounts,{relatedIsPpd:true})).toThrow('ISR_RETENIDO');
  for (const [code,name] of [['113-02-003','ISR retenido pendiente'],['113-01-003','IVA retenido pendiente']] as const) {
    accounts.push({...accounts[0]!,id:code,code,name,satGroupCode:code.slice(0,6).replace('-','.'),type:'ACTIVO',isAffectable:true});
  }
  const {movements}=buildCreditNoteEgresoMovements(doc,accounts,{relatedIsPpd:true});
  expect(movements.some(row=>row.accountId==='acc-bancos')).toBe(false);
  expect(movements.reduce((sum,row)=>sum+row.cargo-row.abono,0)).toBe(0);
  expect(movements.filter(m=>m.abono>0).map(m=>m.abono).sort((a,b)=>a-b)).toEqual([4,10,102]);
});

test('banco, inventario y resumen conservan sus unidades mínimas',()=>{
  expect(validateBankLineAmounts('0.01',null)).toEqual({cargo:0.01,abono:0});
  expect(()=>validateBankLineAmounts(10,10)).toThrow();
  expect(computeCostOfSales({initialInventory:0.10,purchasesPeriod:0.20,finalInventory:0.29}).costOfSales).toBe(0.01);
  expect(computeDashboardCashCoverage(12,0)).toBe('S/D');
  expect(computeDashboardCashCoverage(12,4)).toBe('3.00');
});

test('ocultar ceros conserva una venta que sólo tuvo actividad en el comparativo',()=>{
  const sales=context().accounts.find(a=>a.id==='acc-ventas')!;
  const account=(amount:number):AccountWithBalance=>({...sales,initialBalanceComputed:0,
    periodCharges:0,periodCredits:amount,finalBalance:amount});
  const current=account(0),before=account(100);
  expect(buildBalanzaCsvRows([current,before],true)).toHaveLength(1);
  const reportsData=buildFinancialStatementsFromTrialBalance(firm,[current],2025,2);
  const prior=buildFinancialStatementsFromTrialBalance(firm,[before],2025,1);
  const rows=buildEstadoResultadosCsvRows({reportsData,prevMonthIncomeStatement:prior.incomeStatement,period:2,hideZeroAccounts:true});
  expect(JSON.stringify(rows)).toContain(sales.name);
});

test('catálogos de inventario, compras, subsidio y auxiliares del REP',()=>{
  const inventory={code:'115-01-001',satGroupCode:'115.01',isAffectable:true};
  expect(isInventoryAssetAccount(inventory)).toBe(true);
  expect(isPurchaseCostAccount({...inventory,type:'ACTIVO'})).toBe(false);
  const costs:ComputeCostOfSalesInput={initialInventory:11,purchasesPeriod:9.01,finalInventory:2};
  expect(computeCostOfSales(costs).costOfSales).toBe(18.01);
  const xml='<Nomina><OtroPago TipoOtroPago="002" Importe="9.03"/><OtroPago TipoOtroPago="001" Importe="100"/></Nomina>';
  expect(extractNominaSubsidioCents(xml,1)).toBe(903);
  const payment=cfdi(event('rep'),{tipoComprobante:'P',total:116,relatedDocs:[
    {idDocumento:'F',numParcialidad:1,impSaldoAnt:116,impPagado:116,impSaldoInsoluto:0,monedaDr:'MXN'},
  ]});
  const detail: ComputedRepBreakdown=computeRepDocBreakdown(payment,11600,1600);
  const entries: ComputedRepDocEntry[]=detail.entries;
  expect(entries.map(r=>[r.docUuid,r.payMxnCents,r.histMxnCents])).toEqual([['F',11600,11600]]);
});
