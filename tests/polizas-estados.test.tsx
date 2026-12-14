import { expect, spyOn, test } from 'bun:test';
import * as React from 'react';
import * as companyHooks from '../src/context/CompanyContext';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { reportData } from './reportes-escenarios';
import { InlineConfirm } from '../src/components/ui';
import { ResultadosPolizas } from '../src/views/ResultadosPolizas';
import { usePolizasManager } from '../src/views/polizas/usePolizasManager';
import { useEstadoListadoPolizas } from '../src/views/polizas/useEstadoListadoPolizas';
import { useAccionesListado } from '../src/views/polizas/PolizasHeaderActions';
import { AccionesListado } from '../src/views/polizas/AccionesListado';

const { client,polizas } = reportData();
const noop=()=>{};

test('El listado separa errores, periodo vacío, filtro sin resultados y grupos históricos',()=>{
  const [m] = exercise(usePolizasManager,[],client());
  if (!m) throw Error('Sin listado');
  const view = (overrides:Partial<typeof m>) => render(<ResultadosPolizas
    m={{...m, isLoading:false,polizas:[],filteredPolizas:[],...overrides}} openLedger={noop} handlePrintPdf={noop}/>);
  expect(view({isError:true})).toContain('Reintentar');
  expect(view({isLoading:true})).not.toContain('No se encontraron');
  expect(view({isReadOnlyClient:true})).toContain('Tu rol Cliente');
  expect(view({})).toContain('Ir a Bóveda ADD');
  expect(view({polizas,isPeriodLocked:true})).toContain('Limpiar filtros');
  const history=view({polizas,filteredPolizas:polizas,periodScope:'YTD'});
  for (const text of ['P09','P10','Servicio de transporte']) expect(history).toContain(text);
});

test('La confirmación del cierre despacha una sola solicitud',async ()=>{
  let calls=0;
  const [state] = exercise(()=>useAccionesListado({
    currentYear:2026,currentPeriod:12,isPeriodLocked:false,isPeriod13Locked:false,
    isReadOnlyClient:false,canManageFiscalConfig:true,isCloseYearPending:false,
    onNewPoliza:noop,onExportCsv:noop,onCloseYear:async()=>{calls++;},
  }),[],client());
  if (!state) throw Error('Sin acciones');
  const tree=AccionesListado({...state,confirmCloseYear:true});
  const confirm=controls(tree,InlineConfirm)[0]!;
  confirm.onConfirm();
  confirm.onConfirm();
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(calls).toBe(1);
});

test('Al cambiar de empresa se restablece la búsqueda de pólizas',()=>{
  let next=false;
  const hook=()=>{
    const current=companyHooks.useCompany();
    if (next) spyOn(companyHooks,'useCompany').mockReturnValue({...current,activeCompanyId:'otra-empresa'});
    const effects:React.EffectCallback[]=[];
    const watch = spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
      if(deps?.length===2 && deps[0]==='otra-empresa') effects.push(fn);
    });
    try {
      const result=useEstadoListadoPolizas();
      for (const effect of effects) effect();
      return result;
    } finally { watch.mockRestore(); }
  };
  const observed: string[] = [];
  function Subject() {
    const [index,setIndex]=React.useState(0);
    const s=hook();
    observed.push(s.searchQuery);
    if(index===0) {
      s.searchFilters.setSearchQuery('folio');
      setIndex(1);
    }
    if(index===1) {
      next=true;
      setIndex(2);
    }
    return null;
  }
  render(<Subject/>,false,client());
  expect(observed).toContain('folio');
  expect(observed.at(-1)).toBe('');
});
