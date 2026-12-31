import { conPantalla } from './piloto-dom';
import { DespachoMonitorMobileList } from '../src/views/ajustes/DespachoMonitorMobileList';
import { DespachoMonitorTable } from '../src/views/ajustes/DespachoMonitorTable';
import { MonitorDespacho } from '../src/views/ajustes/MonitorDespacho';
import { expect, mock, test } from 'bun:test';
import { company } from './fiscal-bancos-escenarios';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { queryKeys } from '../src/lib/query-keys';
import { DespachoMonitorPanel, useMonitorDespacho } from '../src/views/ajustes/DespachoMonitorPanel';
import { AjustesDirectorioTab } from '../src/views/ajustes/AjustesDirectorioTab';
import type { DespachoClientHealthRow } from '../src/lib/despacho-monitor.types';
import { usePreviaPolizasHistoricas } from '../src/views/ajustes/usePreviaPolizasHistoricas';
import { useDialogoMigracion } from '../src/views/ajustes/ContpaqMigrationWizardModal';
import { DialogoMigracion } from '../src/views/ajustes/DialogoMigracion';

const { current, client, bank }=reportData();
const noop=()=>{};
const monitorRows:DespachoClientHealthRow[] = (['VIGENTE','POR_VENCER','VENCIDA','SIN_FIEL'] as const)
  .map((fielStatus,i)=>({
    companyId:'id'+i,companyName:'Empresa '+i,rfc:'AAA010101AAA',regimenFiscal:'601',
    ejercicio:2025,periodo:10,periodLockStatus:'ABIERTO',pendingCfdisCount:i,monthCfdisCount:3,
    efosAlertsCount:i,pendingBankLinesCount:i,hasSavedTaxParams:true,ivaNetoAPagar:1.14,isrNetoAPagar:2.01,
    dia17Ready:i===0,fielStatus,fielValidTo:null,fielDaysRemaining:[77,15,-5,null][i]??null,
    overallTrafficLight:i===0?'VERDE':i===1?'AMARILLO':'ROJO',
  }));
const companies=monitorRows.map(row=>({...company,id:row.companyId,name:row.companyName}));
const monitorKey=['despacho-monitor',companies.map(c=>c.id+':2025:10').join('|')];
const props={companies,activeCompanyId:'id0',onSelectCompany:mock(noop),onOpenEfirma:mock(noop)};
function book(){
  const q=client();
  q.setQueryData(monitorKey,monitorRows);
  return q;
}

test('Directorio sin asignaciones ni acceso a altas',()=>{
  for(const canCreateCompany of [false,true]){
    const html=render(<AjustesDirectorioTab companies={[]} activeCompany={null} setActiveCompanyId={noop}
      deleteCompanyMutation={{mutate:noop,isPending:false}} confirmDeleteCompany={false}
      setConfirmDeleteCompany={noop} onConfigureFicha={noop} canCreateCompany={canCreateCompany}
      toast={{success:noop,error:noop}}/>);
    expect(html).toContain(canCreateCompany?'Da de alta tu primera empresa':'Aún no tienes empresas asignadas');
  }
});

test('Monitor, prioridad de riesgos, búsqueda y recuperación de todos los clientes',()=>{
  const q=book();
  const html=render(<DespachoMonitorPanel {...props}/>,false,q,'/despacho');
  for(const word of ['Empresa 0','Empresa 1','Empresa 2','Vigente','Por vencer','Vencida','Sin FIEL','Críticas','Al día']){
    expect(html).toContain(word);
  }
  const [all,high,recovered]=exercise(()=>useMonitorDespacho(props),[
    s=>s.toggleFilter('ROJO'),s=>s.toggleFilter('ROJO')
  ],book());
  expect(render(<MonitorDespacho {...all!} isError/>)).toContain('No se pudo consolidar');
  expect(render(<MonitorDespacho {...high!} filteredRows={[]}/>)).toContain('Mostrar todas (4)');
  expect(render(<MonitorDespacho {...all!} filteredRows={[]} rows={[]}/>)).toContain('No hay empresas visibles');
  expect(all!.filteredRows.map(r=>r.companyId)).toEqual(['id2','id3','id1','id0']);
  expect(high!.filteredRows.map(r=>r.companyId)).toEqual(['id2','id3']);
  expect(recovered!.filteredRows).toEqual(all!.filteredRows);
  high!.handleDrillDown(high!.filteredRows[0]!,'EFIRMA');
  expect(props.onOpenEfirma).toHaveBeenCalledTimes(1);
  expect(props.onSelectCompany).toHaveBeenCalledWith('id2','Empresa 2','AAA010101AAA');
  expect(render(<DespachoMonitorPanel {...props}/>,false,client())).toContain('Tablero Semáforo');
});

test('La importación comprueba los candados del año de cada póliza antes de ofrecerla',()=>{
  const accounts=current.trialBalance;
  const sales=accounts.find(a=>a.isAffectable && a.code.startsWith('401'))!;
  const textContent=[
    'fecha,tipo,concepto,cuenta,referencia,concepto_mov,cargo,abono,uuid',
    ...[2025,2026].flatMap(year=>[
      year+'-10-15,INGRESO,Cobro '+year+','+bank.code+',A,Cobro,145.17,0,',
      year+'-10-15,INGRESO,Cobro '+year+','+sales.code+',A,Ingreso,0,145.17,',
    ]),
  ].join('\n');
  const q=client();
  for(const year of [2025,2026])q.setQueryData(queryKeys.periodLocksByYear(company.id,year),
    [{companyId:company.id,ejercicio:year,periodo:10,isLocked:year===2025}]);
  const source={fileName:'prueba.csv',textContent};
  const [s]=exercise(()=>usePreviaPolizasHistoricas(true,company.id,2026,2,accounts,source),[],q);
  expect(s!.polizaPreview?.lockedCount).toBe(1);
  expect(s!.polizaPreview?.validCount).toBe(1);
  expect(s!.polizaPreview?.polizas.filter(p=>p.canImport).map(p=>p.ejercicio)).toEqual([2026]);
  const [state]=exercise(()=>useDialogoMigracion({isOpen:true,onClose:noop,companyName:company.name,
    companyId:company.id,currentYear:2026,currentPeriod:10}),[],client());
  const w={...state!.w,polizaSource:source,polizaPreview:s!.polizaPreview,polizaImportErrors:['Error de prueba']};
  const preview=render(<DialogoMigracion {...state!} w={{...w,step:2}}/>);
  expect(preview).toContain('Bloqueadas: 1');
  expect(preview).toContain('Error de prueba');
  expect(render(<DialogoMigracion {...state!} w={{...w,step:3}}/>)).toContain('Cuadre');
});

test('Monitor del despacho en celular y escritorio conserva importes, periodo y destinos por empresa', () =>
  conPantalla(async ({ render, click, root }) => {
    const row: DespachoClientHealthRow = {
      ...monitorRows[0]!, periodo: 3, periodLockStatus: 'BLOQUEADO_SAT',
      isrRetenidoPorPagar: 14.10, ivaRetenidoPorPagar: 5.09,
    };
    type Monitor = React.ComponentProps<typeof DespachoMonitorTable>;
    const onDrillDown = mock<Monitor['onDrillDown']>(noop);
    const onSelectCompany = mock<Monitor['onSelectCompany']>(noop);
    const listado = {
      rows: [row], activeCompanyId: 'otra', onDrillDown, onSelectCompany,
      renderOverallPill: () => null, renderFielBadge: () => null,
    };
    for (const Vista of [DespachoMonitorMobileList, DespachoMonitorTable]) {
      const movil = Vista === DespachoMonitorMobileList;
      await render(<Vista {...listado} />);
      expect(root.textContent).toContain('P03/2025');
      expect(root.textContent).toContain('Bloqueado SAT');
      if (movil) {
        expect(root.textContent).toContain('Día 17 estimado$22.34');
      } else {
        const detalle = root.querySelector('[title^="ISR "]')!;
        expect(detalle.textContent).toBe('ISR $2.01 · IVA $1.14 · Ret $19.19');
        expect(detalle.getAttribute('title')).toBe(detalle.textContent);
        for (const clase of ['truncate', 'text-slate-600', 'text-[11px]']) expect(detalle.classList.contains(clase)).toBe(true);
      }
      const boton = (texto: string) => [...root.querySelectorAll('button')].find(b => b.textContent === texto)!;
      for (const nombre of ['CFDIs', movil ? 'Bancos / Día 17' : 'Día 17', 'e.firma']) await click(boton(nombre));
      expect(onDrillDown.mock.calls).toEqual([[row, 'ADD'], [row, 'DIA17'], [row, 'EFIRMA']]);
      expect(onSelectCompany).not.toHaveBeenCalled();
      await click(boton('Abrir'));
      expect(onSelectCompany.mock.calls).toEqual([['id0', 'Empresa 0', 'AAA010101AAA']]);
      await render(<Vista {...listado} activeCompanyId="id0" rows={monitorRows.slice(0, 1)} />);
      expect(root.textContent).toContain('Abierto');
      expect(root.textContent).not.toContain('Ret $');
      if (movil) expect(root.textContent).toContain('Día 17 estimado$3.15');
      expect(boton('En uso').disabled).toBe(!movil);
      onDrillDown.mockClear();
      onSelectCompany.mockClear();
    }
  }));
