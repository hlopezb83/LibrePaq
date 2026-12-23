import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {accountingRulesApi} from '../src/lib/api/accounting-rules.api';
import {supabaseAccountingRules} from '../src/lib/supabase/supabase-accounting-rules';
import {useCfdiContabilizarRules} from '../src/views/cfdi/useCfdiContabilizarRules';
import {useContabilizarCfdi} from '../src/views/cfdi/CfdiContabilizarModal';
import {useCfdiSimulatorForm} from '../src/views/cfdi/useCfdiSimulatorForm';
import {AddCfdi605View} from '../src/views/cfdi/AddCfdi605View';
import {fiscalClient} from './fiscal-bancos-escenarios';
import {exercise} from './fiscal-bancos-transiciones';
import {render} from './fiscal-bancos-render';
import {reportData} from './reportes-escenarios';
import {modal,common,doc,accounts,previewMovements,makeCfdi} from './cfdi-escenarios';
import {replace} from './recorrido-archivos';

const {current,bank}=reportData();
const affectableAccounts=current.trialBalance.filter(a=>a.isAffectable).map(a=>({...a,companyId:doc.companyId}));
const operationAccountCode=affectableAccounts.find(a=>a.code.startsWith('601-'))!.code;
const counterAccountCode=bank.code;
const options={...accounts,affectableAccounts,counterAccountCode,operationAccountCode,
  fallbackPreviewMovements:previewMovements};
const rule={id:'regla',companyId:doc.companyId,name:'Proveedor',matchRfc:doc.emisorRfc,matchClaveProdServ:null,
  matchUsoCfdi:null,direction:doc.direction,operationAccountCode,counterAccountCode,deductiblePct:50,
  priority:17,autoLearned:false,createdAt:doc.fecha,updatedAt:doc.fecha};

test('La regla del proveedor precarga el gasto y respeta la selección bancaria explícita al editar el porcentaje',async()=>{
  const q=fiscalClient();
  q.setQueryData(['accounting-rules',doc.companyId],[rule]);
  const onRuleApplied=mock(()=>{});
  const [first,loaded,edited]=exercise(()=>useCfdiContabilizarRules({...options,selectedCfdi:doc,onRuleApplied}),[
    ()=>{},s=>{s.setDeductiblePct(25);s.setRememberRule(true);}
  ],q,deps=>deps[0]===doc||deps[0]===doc.id);
  expect(onRuleApplied).toHaveBeenCalledWith({operationAccountCode});
  expect(loaded!.deductiblePct).toBe(50);
  expect(edited!.deductiblePct).toBe(25);
  const rows=edited!.effectivePreviewMovements;
  expect(rows.length).toBeGreaterThan(2);
  expect(rows.reduce((sum,m)=>sum+m.cargo,0)).toBe(1160);
  expect(rows.reduce((sum,m)=>sum+m.abono,0)).toBe(1160);
  expect(rows.some(row=>row.code.startsWith('801-')&&row.cargo>0)).toBe(true);
  const save=mock<typeof accountingRulesApi.upsertAccountingRule>()
    .mockResolvedValueOnce(rule).mockRejectedValueOnce(Error('No autorizado'));
  const spies=[accountingRulesApi,supabaseAccountingRules].map(api=>
    spyOn(api,'upsertAccountingRule').mockImplementation(save));
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const warning=spyOn(toast,'warning').mockReturnValue('alerta');
  try{
    await first!.saveLearnedRuleIfEnabled();
    expect(save).not.toHaveBeenCalled();
    await edited!.saveLearnedRuleIfEnabled();
    expect(save.mock.calls[0]?.[0]).toMatchObject({id:rule.id,companyId:doc.companyId,matchRfc:doc.emisorRfc,
      operationAccountCode,counterAccountCode,deductiblePct:25,priority:17,autoLearned:true});
    expect(success.mock.calls[0]?.[0]).toContain(doc.emisorRfc);
    await edited!.saveLearnedRuleIfEnabled();
    expect(warning.mock.calls[0]?.[0]).toContain('No autorizado');
    expect(success).toHaveBeenCalledTimes(1);
  }finally{for(const spy of [...spies,success,warning])spy.mockRestore();}
});

test('La nota PPD hereda deducibilidad, descarta banco y requiere confirmar la cancelación del original',()=>{
  const original=makeCfdi({metodoPago:'PPD',deductiblePct:53,statusSat:'CANCELADO'});
  const selectedCfdi=makeCfdi({id:'nota',uuid:'22222222-2222-4222-8222-222222222222',
    tipoComprobante:'E',uuidRelacionado:original.uuid});
  const q=fiscalClient();
  q.setQueryData(['cfdis',doc.companyId],[original,selectedCfdi]);
  const setCounterAccountCode=mock((_code:string)=>{});
  const onClose=mock(()=>{});
  const [first,guarded,accepted,dirty]=exercise(()=>useContabilizarCfdi({...modal,...options,
    onClose,selectedCfdi,setCounterAccountCode,previewMovements}),[
    ()=>{},s=>s.setCancelWarningConfirmed(true),s=>s.handleRequestClose()
  ],q,deps=>deps[0]===selectedCfdi||deps[0]===true);
  expect(setCounterAccountCode).toHaveBeenCalledWith('');
  expect(first!.dropBankCounter).toBe(true);
  expect(guarded!.deductiblePct).toBe(53);
  expect(guarded!.isCancelConfirmBlocked).toBe(true);
  expect(guarded!.relatedCancelledPpd).toEqual([original]);
  expect(accepted!.isCancelConfirmBlocked).toBe(false);
  expect(dirty!.confirmDiscard).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  dirty!.forceClose();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('La captura extranjera sin XML exige datos, conserva periodo y paridad, y reinicia impuestos al pasar a nacional',()=>{
  const onSubmit=mock<Parameters<typeof useCfdiSimulatorForm>[0]['onSubmit']>();
  const preventDefault=mock(()=>{});
  const submit=(s:ReturnType<typeof useCfdiSimulatorForm>)=>Reflect.apply(s.handleSubmit,undefined,[{preventDefault}]);
  const focus=mock(()=>{});
  const getElementById=mock((_id:string)=>({focus}));
  const states=exercise(()=>useCfdiSimulatorForm({...common,onSubmit}),[
    s=>{
      const restore=replace(globalThis,'document',{getElementById});
      try{submit(s);}finally{restore();}
    },
    s=>{
      expect(onSubmit).not.toHaveBeenCalled();
      s.setNumFactExt(' EXT-15 ');s.setTaxId(' eu123 ');s.setCountry(' deu ');s.setFecha('2025-09-30');
      s.setCounterpartyName(' Operador ');s.setConcepto(' Flete ');s.handleMonedaChange('EUR');
      s.handleDecimalChange('tc','21.5051');s.handleDecimalChange('subtotal','41.32');
      s.handleDecimalChange('iva','6.61');s.setMetodoPago('PPD');
    },
    s=>{submit(s);s.handleModeChange('GASTO_SIN_CFDI');s.setTaxId('');},
    submit
  ]);
  expect(states[1]!.fieldErrors.taxId).toContain('Tax ID');
  expect(getElementById).toHaveBeenCalledWith('foreign-folio');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(states[2]!.derivedPeriod).toMatchObject({year:2025,period:9,isDifferentFromActive:true});
  expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({companyId:doc.companyId,mode:'EXTRANJERO',country:'DEU',
    numFactExt:'EXT-15',counterpartyName:'Operador',conceptoPrincipal:'Flete',counterpartyRfc:'XEXX010101000',
    taxId:'EU123',fecha:'2025-09-30',moneda:'EUR',tipoCambio:21.5051,subtotal:41.32,ivaTrasladado:6.61,metodoPago:'PPD'});
  expect(onSubmit.mock.calls[1]?.[0]).toMatchObject({mode:'GASTO_SIN_CFDI',country:'MEX',
    counterpartyRfc:'XAXX010101000',moneda:'MXN',tipoCambio:1,ivaTrasladado:0,deductiblePct:0});
  expect(preventDefault).toHaveBeenCalledTimes(3);
});

test('La Bóveda 605 toma el año de pago, clasifica deducciones y abre en recibos de nómina',()=>{
  const q=fiscalClient();
  q.setQueryData(['cfdis',doc.companyId],[
    doc,makeCfdi({id:'deduccion',usoCfdi:'D10',emisorNombre:'Colegiatura'}),
    makeCfdi({id:'nomina',tipoComprobante:'N',fecha:'2024-12-31',fechaPago:'2025-01-01',emisorNombre:'Patrón vigente'}),
    makeCfdi({id:'pasado',tipoComprobante:'N',fechaPago:'2024-12-15',emisorNombre:'Otro ejercicio'})
  ]);
  const html=render(<AddCfdi605View/>,false,q);
  for(const text of ['Nómina (1)','Deducciones D01–D10 (1)','Otros (1)','Todos (3)','Patrón vigente']){
    expect(html).toContain(text);
  }
  expect(html).not.toContain('Colegiatura');
  expect(html).not.toContain('Otro ejercicio');
});
