import { consultarDofCaptura, useCapturaExtranjero } from '../src/views/cfdi/useCapturaExtranjero';
import { expect, test } from 'bun:test';
import { exercise } from './fiscal-bancos-transiciones';
import { base, fiscalClient } from './fiscal-bancos-escenarios';
import { makeCfdi } from './cfdi-escenarios';
import { useCfdiSimulatorForm } from '../src/views/cfdi/useCfdiSimulatorForm';
import { useCfdiContabilizarRules } from '../src/views/cfdi/useCfdiContabilizarRules';

const noop=()=>{};
const params={activeCompanyId:base.companyId,currentYear:base.year,currentPeriod:base.period,onSubmit:noop,isOpen:true};

test('Factura internacional retiene cuatro decimales de paridad y dos de montos antes del cambio de modalidad',()=>{
  const states=exercise(()=>useCfdiSimulatorForm(params),[
    s=>{s.setNumFactExt('F-123');s.setTaxId('T-1');s.setCounterpartyName('Proveedor');
      s.setConcepto('Servicio');s.setFecha('2025-10-05');s.handleMonedaChange('EUR');},
    s=>{s.handleDecimalChange('tc','18.3678');s.handleDecimalChange('subtotal','100.35');s.handleDecimalChange('iva','16.06');},
    s=>{s.handleDecimalBlur('tc');s.handleDecimalBlur('subtotal');s.handleDecimalBlur('iva');},
    s=>s.handleModeChange('GASTO_SIN_CFDI'),
    s=>s.handleModeChange('EXTRANJERO'),
    s=>s.applyPreset('FOREIGN_EUR'),
    s=>s.handleMonedaChange('MXN'),
    s=>s.handleMonedaChange('EUR'),
    s=>s.handleMonedaChange('USD'),
    s=>s.applyDofRate(),
    s=>s.resetForm(),
  ]);
  expect(states[1]!.numFactExt).toBe('F-123');
  expect(states[3]!.moneda).toBe('EUR');
  expect(states[3]!.tipoCambio).toBe(18.3678);
  expect(states[3]!.subtotal).toBe(100.35);
  expect(states[3]!.ivaTrasladado).toBe(16.06);
  expect(states[4]!.moneda).toBe('MXN');
  expect(states[4]!.tipoCambio).toBe(1);
  expect(states[4]!.ivaTrasladado).toBe(0);
  expect(states[4]!.deductiblePct).toBe(0);
  expect(states[5]!.moneda).toBe('USD');
  expect(states[6]!.moneda).toBe('EUR');
  expect(states[7]!.tipoCambio).toBe(1);
  expect(states[8]!.tipoCambio).toBeGreaterThan(1);
  expect(states[11]!.isDirty).toBe(false);
});

test('Nota de crédito conserva el PPD del original y desambigua proveedores extranjeros con el mismo RFC',()=>{
  const client=fiscalClient();
  const original=makeCfdi({metodoPago:'PPD'});
  const rfc='XEXX010101000';
  const nota=makeCfdi({id:'nc',uuid:'22222222-2222-4222-A222-222222222222',tipoComprobante:'E',
    uuidRelacionado:original.uuid,emisorRfc:rfc,emisorNombre:'Freight'});
  client.setQueryData(['cfdis',base.companyId],[original,nota]);
  client.setQueryData(['third-parties',base.companyId],[{id:'p1',rfc,nombre:'Otro'},{id:'p2',rfc,nombre:'Freight'}]);
  const [state,edited]=exercise(()=>useCfdiContabilizarRules({selectedCfdi:nota,affectableAccounts:base.accounts,
    operationAccountCode:'601-01',setOperationAccountCode:noop,counterAccountCode:'102-01',setCounterAccountCode:noop,
    fallbackPreviewMovements:[]}),[s=>s.setDeductiblePct(50)],client);
  expect(state!.matchedThirdParty?.id).toBe('p2');
  expect(state!.relatedIsPpd).toBe(true);
  expect(state!.dropBankCounter).toBe(true);
  expect(edited!.deductiblePct).toBe(50);
});

test('La consulta USD usa la fecha de captura y admite edición mientras espera al DOF',async()=>{
  const dates:string[]=[];
  const client={fetchDofUsdRateForDate:async(date:string)=>{
    dates.push(date);
    return {rate:18.2198,source:'DOF_DIARIO' as const,referenceLabel:'Referencia simulada',publishedDate:date};
  }};
  for(const edited of [false,true]){
    const states=exercise(()=>useCapturaExtranjero(params,client),[
      s=>{s.userEditedTcRef.current=edited;if(edited)s.setTipoCambio(19.2222);},
    ],fiscalClient(),deps=>deps[0]===true || deps[0]===base.year);
    await Promise.resolve();
    expect(dates.at(-1)).toBe(states[0]!.fecha);
    if(edited)expect(states.at(-1)!.tipoCambio).toBe(19.2222);
  }
  expect(dates).toHaveLength(2);
});

test('El DOF tardío respeta la edición manual y descarta las respuestas de la fecha anterior',async()=>{
  const updated:number[]=[],displayed:number[]=[];
  const edited={current:false};
  const lookup=(rate:number)=>consultarDofCaptura(
    Promise.resolve({rate,source:'DOF_DIARIO',referenceLabel:'Octubre'}),
    edited,info=>displayed.push(info.rate),value=>updated.push(value),
  );
  const cancel=lookup(18.1234);
  cancel();
  lookup(18.2345);
  await Promise.resolve();
  lookup(19.4567);
  edited.current=true;
  await Promise.resolve();
  expect(displayed).toEqual([18.2345,19.4567]);
  expect(updated).toEqual([18.2345]);
});
