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
