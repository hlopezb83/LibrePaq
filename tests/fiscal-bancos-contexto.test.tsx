import { expect, test, spyOn } from 'bun:test';
import * as React from 'react';
import { render } from './fiscal-bancos-render';
import { base, company, fiscalClient } from './fiscal-bancos-escenarios';
import { SAMPLE_ACCOUNT, SAMPLE_ASSET, SAMPLE_RECON } from './fiscal-bancos-datos';
import { useActivosFijos } from '../src/views/fiscal-bancos/useActivosFijos';
import { useSeleccionConciliacion } from '../src/views/fiscal-bancos/useSeleccionConciliacion';
import { useDatosDia17 } from '../src/views/fiscal-bancos/useDatosDia17';
import { useDirectorioTerceros } from '../src/views/fiscal-bancos/useDirectorioTerceros';
import { useSaldosInventario } from '../src/views/fiscal-bancos/useSaldosInventario';

// El render de servidor omite los efectos. Simulamos sólo los cambios de contexto
// indicados por la prueba. React procesa el estado y los actualizadores funcionales.
function exercise<T>(hook:()=>T,steps:Array<(state:T)=>void>,client=fiscalClient(),
  onMount?:(deps:React.DependencyList)=>boolean) {
  const snapshots:T[]=[];
  function Subject() {
    const [index,next]=React.useState(0);
    const effects:React.EffectCallback[]=[];
    function run() {
      if(index!==0 || !onMount) return hook();
      const effect=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
        if(deps && onMount(deps))effects.push(fn);
      });
      try { return hook(); } finally { effect.mockRestore(); }
    }
    const state=run();
    snapshots.push(state);
    for(const effect of effects)effect();
    const callback=steps[index];
    if(callback){
      callback(state);
      next(index+1);
    }
    return null;
  }
  render(<Subject/>,false,client);
  expect(snapshots.length).toBe(steps.length+1);
  return snapshots;
}

const {companyId,year,period}=base;
const context=[companyId,year,period];
const noop=()=>{};
const journal={id:'p1',concepto:'Cierre de octubre',movements:[{
  referencia:'TC-DOF-01',accountId:SAMPLE_ACCOUNT.id,cargo:150,abono:0,
}]};

test('Activos permite editar INPC, retomar el valor de la fecha y cancelar sin conservar la baja',()=>{
  const states=exercise(()=>useActivosFijos(base),[
    noop,
    s=>s.startEditAsset(SAMPLE_ASSET),
    s=>{s.setAssetInpcAdq('133.345');s.setAssetInpcUso('146.5');},
    s=>s.handleDateChange('2025-03-21'),
    s=>s.cancelEditAsset(),
  ],fiscalClient(),deps=>deps[0]===companyId&&deps[1]===year&&deps[2]===period);
  expect(states[2]!.editingAssetId).toBe(SAMPLE_ASSET.id);
  expect(states[3]!.assetInpcAdq).toBe('133.345');
  expect(states[3]!.assetInpcUso).toBe('146.5');
  expect(states[4]!.assetDate).toBe('2025-03-21');
  expect(states[5]!.assetName).toBe('');
  expect(states[5]!.editingAssetId).toBeNull();
});

test('Los cambios de rol conservan las cuentas personalizadas y la búsqueda abarca el nombre',()=>{
  const client=fiscalClient();
  client.setQueryData(['third-parties',companyId],[{rfc:company.rfc,nombre:'Almacenes',cuentaOperacionCode:'600-01'}]);
  const states=exercise(()=>useDirectorioTerceros(base),[
    s=>s.handleRolChange('CLIENTE'),
    s=>{s.setTpContrapartidaAcc('105-88');s.setTpExpenseAcc('401-88');},
    s=>{s.handleRolChange('PROVEEDOR');s.setSearchQuery('almacen');},
    s=>s.setSearchQuery('sin coincidencias'),
  ],client);
  expect(states[1]!.tpRol).toBe('CLIENTE');
  expect(states[3]!.tpRol).toBe('PROVEEDOR');
  expect(states[3]!.tpContrapartidaAcc).toBe('105-88');
  expect(states[3]!.tpExpenseAcc).toBe('401-88');
  expect(states[3]!.filteredThirdParties).toHaveLength(1);
  expect(states[4]!.filteredThirdParties).toHaveLength(0);
});

test('Conciliación alterna cargos y movimientos del libro sin duplicar identificadores',()=>{
  const bank=SAMPLE_ACCOUNT.id;
  const states=exercise(()=>useSeleccionConciliacion({...base,companyName:company.name,companyRfc:company.rfc,
    effectiveBankId:bank,isWriteLocked:false,reconData:SAMPLE_RECON,reconFormula:null}),[
      noop,
      s=>s.setSelectedLineId('b1'),
      s=>{s.toggleLineId('b2');s.toggleBookMovId('libro');},
      s=>{s.toggleLineId('b1');s.toggleBookMovId('libro');},
      s=>s.setSelectedLineId(prev=>prev==='b2'?null:'incorrecto'),
    ],fiscalClient(),deps=>deps[0]===companyId&&deps[1]===bank&&deps[2]===year);
  expect(states[2]!.selectedLineId).toBe('b1');
  expect(states[3]!.selectedLineIds).toEqual(['b1','b2']);
  expect(states[3]!.selectedBookMovIds).toEqual(['libro']);
  expect(states[4]!.selectedLineIds).toEqual(['b2']);
  expect(states[4]!.selectedBookMovIds).toEqual([]);
  expect(states[5]!.selectedLineId).toBeNull();
});

test('Inventario carga los saldos de apertura y el ajuste de compras de la empresa y periodo',()=>{
  const client=fiscalClient();
  const key=['inventory-cost',...context];
  const preload=client.getQueryData<Record<string,unknown>>(key);
  client.setQueryData(key,{...preload,initialInventory:32.22,finalInventory:9,purchasesOverride:210});
  client.setQueryData(['polizas',...context],[journal]);
  const [,s]=exercise(()=>useSaldosInventario({targetCompanyId:companyId,targetYear:year,targetPeriod:period,
    periodLabel:'Octubre',accountsProp:base.accounts,isLocked:false,notify:noop}),[noop],client,
    deps=>deps[0]===context.join('::'));
  expect(s!.initialInput).toBe('32.22');
  expect(s!.finalInput).toBe('9');
  expect(s!.purchasesInput).toBe('210');
  expect(s!.isDirty).toBe(false);
});

test('Día 17 respeta la fecha del REP y excluye cancelados, crédito y documentos ya contabilizados',()=>{
  const client=fiscalClient();
  const cfdi={statusSat:'VIGENTE',tipoComprobante:'I',fecha:'2025-10-05',total:35,metodoPago:'PUE'};
  client.setQueryData(['polizas',...context],[journal]);
  client.setQueryData(['cfdis',companyId],[cfdi,{...cfdi,metodoPago:'PPD'},{...cfdi,statusSat:'CANCELADO'},
    {...cfdi,polizaId:'p1'},{...cfdi,total:0},{...cfdi,tipoComprobante:'P',fecha:'2025-09-10',total:0,fechaPago:'2025-10-03'}]);
  const [,s]=exercise(()=>useDatosDia17(base),[state=>state.syncFromWorkpaper()],client);
  expect(s!.draftParams.coefUtilidad).toBe('0.2');
  expect(s!.draftParams.tcCierreUsd).toBe('17.23');
  expect(s!.unpostedPaidCfdisCount).toBe(2);
  expect(s!.existingExchangePoliza?.id).toBe('p1');
});
