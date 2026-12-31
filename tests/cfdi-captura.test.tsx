import { conPantalla } from './piloto-dom';
import { CfdiSimulatorAmountsSection } from '../src/views/cfdi/CfdiSimulatorAmountsSection';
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

test('Los importes del simulador conservan sus campos, decimales y opciones según la modalidad', () =>
  conPantalla(async ({ render, root, cambiar, click }) => {
    const cambios: unknown[] = [];
    const importes = {
      tipoCambio: 18, tipoCambioDisplay: '18.0000', subtotalDisplay: '15.30', ivaDisplay: '1.20',
      dofRateInfo: { source: 'DOF_DIARIO' as const, rate: 18.5, referenceLabel: 'DOF marzo' },
      onApplyDofRate: () => cambios.push('DOF'), onMonedaChange: (m: string) => cambios.push(m),
      deductiblePct: 50, onDeductiblePctChange: (n: number) => cambios.push(n),
      onDecimalChange: (f: string, v: string) => cambios.push([f, v]),
      onDecimalBlur: (f: string) => cambios.push(f),
      fieldErrors: { tipoCambio: 'Paridad', subtotal: 'Importe', ivaTrasladado: 'Aduana' },
      requiresReview: false,
    };
    const opciones = () => [...root.querySelectorAll('#foreign-deductible option')].map(o => o.textContent);
    await render(<CfdiSimulatorAmountsSection {...importes} moneda="USD" mode="EXTRANJERO" />);
    expect(opciones()).toEqual(['100%', '50%', '0% (No Ded.)']);
    expect(root.textContent).not.toContain('DOF marzo · editable');
    await click(root.querySelector('button')!);
    for (const [campo, nombre, valor, error] of [
      ['tc', 'tipoCambio', '18.0000', 'Paridad'], ['subtotal', 'subtotal', '15.30', 'Importe'],
      ['iva', 'ivaTrasladado', '1.20', 'Aduana'],
    ] as const) {
      const input = root.querySelector<HTMLInputElement>('#foreign-' + campo)!;
      expect([input.name, input.value, input.type, input.getAttribute('inputmode')]).toEqual([nombre, valor, 'text', 'decimal']);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector('#' + input.getAttribute('aria-describedby'))?.textContent).toBe(error);
      input.focus();
      await cambiar(input, '7.65');
      input.blur();
    }
    await cambiar(root.querySelector('#foreign-moneda')!, 'EUR');
    await cambiar(root.querySelector('#foreign-deductible')!, '100');
    expect(cambios).toEqual(['DOF', ['tc', '7.65'], 'tc', ['subtotal', '7.65'], 'subtotal', ['iva', '7.65'], 'iva', 'EUR', 100]);
    await render(<CfdiSimulatorAmountsSection {...importes} moneda="USD" mode="EXTRANJERO" fieldErrors={{}} />);
    expect(root.textContent).toContain('DOF marzo · editable');
    await render(<CfdiSimulatorAmountsSection {...importes} moneda="MXN" mode="EXTRANJERO" requiresReview />);
    expect(root.querySelector<HTMLInputElement>('#foreign-tc')?.disabled).toBe(true);
    expect(root.textContent).toContain('Dictamen fiscal pendiente');
    expect(root.querySelector('#foreign-deductible')).toBeNull();
    await render(<CfdiSimulatorAmountsSection {...importes} moneda="MXN" mode="GASTO_SIN_CFDI" fieldErrors={{}} />);
    expect(root.textContent).toContain('Importe Total (MXN)');
    expect(opciones()).toEqual(['0% (No Deducible)', '50%', '100%']);
    expect([...root.querySelectorAll('input')].map(i => i.id)).toEqual(['foreign-subtotal']);
    expect(root.querySelector<HTMLInputElement>('#foreign-subtotal')?.required).toBe(true);
    expect(root.querySelector('#foreign-subtotal')?.hasAttribute('aria-describedby')).toBe(false);
  }));
