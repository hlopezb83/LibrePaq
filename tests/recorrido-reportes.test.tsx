import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {useAuxiliaresDiario} from '../src/views/reportes/AuxiliaresDiarioTab';
import {useResultadosMensuales} from '../src/views/reportes/EstadoResultados12ColView';
import {useBalanza} from '../src/views/reportes/BalanzaTab';
import {
  buildFallbackReportResponse,buildPrevAccMap,fmtPct,fmtVarPct,hasSummary12Activity,signedMes,signedYtd
} from '../src/views/reportes/estadoResultadosHelpers';
import {exercise} from './fiscal-bancos-transiciones';
import {reportData} from './reportes-escenarios';
import {download,replace,workbook} from './recorrido-archivos';

const {common,current,prev,client,bank}=reportData();
const params={...common,trialBalance:current.trialBalance};
const rfc=common.company.rfc;

test('Del diario al auxiliar el rango toma saldos anteriores, bloquea fechas invertidas y exporta lo mostrado',async()=>{
  const [month,invalid,range,account]=exercise(()=>useAuxiliaresDiario(params),[
    s=>{s.setDateFrom('2026-10-15');s.setDateTo('2026-10-01');},
    s=>{s.setDateFrom('2026-10-01');s.setDateTo('2026-10-31');s.setPeriodTo(9);},
    s=>{s.setCodeFrom(bank.code);s.setCodeTo(bank.code);s.setMode('AUXILIAR');}
  ],client(),deps=>deps[0]===common.company.id);
  expect(month!.diarioTotals).toEqual({cargos:2360.27,abonos:2360.27});
  expect(invalid!.isDateRangeInvalid).toBe(true);
  expect(invalid!.hasContent).toBe(false);
  expect(invalid!.polizas).toEqual([]);
  expect(invalid!.auxiliarBlocks).toEqual([]);
  expect(range!.polizas.map(p=>p.periodo)).toEqual([10,10]);
  expect(account!.auxiliarBlocks).toHaveLength(1);
  expect(account!.auxiliarBlocks[0]).toMatchObject({initialBalance:401.05,finalBalance:1721.24});
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const warning=spyOn(toast,'warning').mockReturnValue('warning');
  try{
    await invalid!.handleExportXlsx();
    expect(success).not.toHaveBeenCalled();
    const diario=await workbook(range!.handleExportXlsx);
    expect(diario.name).toBe('Diario_General_'+rfc+'_2026_P09-P10.xlsx');
    expect(diario.sheet()).not.toContain('2026-09-08');
    const auxiliar=await workbook(account!.handleExportXlsx);
    expect(auxiliar.sheet()).toContain('Subtotal '+bank.code);
    expect(auxiliar.sheet()).toContain('<v>1721.24</v>');
    expect(success).toHaveBeenCalledTimes(2);
    const open=mock(()=>null);
    const restore=replace(globalThis,'window',{open});
    try{invalid!.handlePrint();account!.handlePrint();}finally{restore();}
    expect(open).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls[0]?.[0]).toContain('bloqueada');
    expect((warning.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('emergentes');
  }finally{success.mockRestore();warning.mockRestore();}
});

test('En la balanza el filtro de nivel y ceros se aplica a las dos descargas y Limpiar restaura las cuentas',async()=>{
  const changed=mock(()=>{});
  const [initial,filtered,restored]=exercise(()=>useBalanza({...params,onFilterOptionsChange:changed}),[
    s=>{s.setHideZeroBalances(true);s.setLevelScope('AFECTABLES');},
    s=>s.handleClearFilters()
  ],client(),deps=>deps[0]===common.company.id||deps.includes(changed));
  expect(changed).toHaveBeenCalledWith({levelScope:'ALL',omitZeroAccounts:false});
  expect(filtered!.rows.length).toBeLessThan(initial!.rows.length);
  expect(restored!.rows).toHaveLength(initial!.rows.length);
  expect(restored!.levelScope).toBe('ALL');
  expect(restored!.hideZeroBalances).toBe(false);
  const success=spyOn(toast,'success').mockReturnValue('ok');
  try{
    const csv=await download(filtered!.handleExportCsv);
    expect(csv.name).toBe('Balanza_'+rfc+'_2026_P10.csv');
    const text=await csv.blob.text();
    expect(text.trim().split('\n')).toHaveLength(4);
    expect(text).toContain(bank.code);
    const x=await workbook(filtered!.handleExportXlsx);
    expect(x.sheet()).toContain(bank.code);
    expect(success.mock.calls[1]?.[0]).toContain('3 cuentas');
  }finally{success.mockRestore();}
});

test('Resultados de doce meses conserva montos mensuales y acumulado en Excel y CSV',async()=>{
  const [state]=exercise(()=>useResultadosMensuales({...common,segmentLabel:' Operación / Norte '}),[],client());
  expect(state!.data12).not.toBeNull();
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const name='Estado_Resultados_12M_'+rfc+'_2026_Operaci_n_Norte';
  try{
    const csv=await download(state!.handleExportCsv);
    expect(csv.name).toBe(name+'.csv');
    const text=await csv.blob.text();
    const x=await workbook(state!.handleExportXlsx);
    expect(x.name).toBe(name+'.xlsx');
    for(const amount of ['1840.23','420.15','1721.24']){
      expect(text).toContain(amount);
      expect(x.sheet()).toContain('<v>'+amount+'</v>');
    }
    expect(success).toHaveBeenCalledTimes(2);
  }finally{success.mockRestore();}
});

test('Resultados distingue pérdida, cambio de signo, base cero, cierre y actividad que se compensa en el año',()=>{
  const result=buildFallbackReportResponse(common.company,2026,10,current.incomeStatement);
  expect(result.balanceSheet.utilidadEjercicio).toBe(current.incomeStatement.utilidadNeta);
  expect(result.trialBalance).toEqual([]);
  expect(result.incomeStatement).toBe(current.incomeStatement);
  expect(buildPrevAccMap(prev.incomeStatement).size).toBeGreaterThan(0);
  const balance=current.trialBalance.find(a=>a.id===bank.id)!;
  expect(signedYtd(balance,'ACREEDORA')).toBe(-1721.24);
  expect(signedMes(balance,'DEUDORA')).toBeCloseTo(1320.19,6);
  expect(fmtPct(-10,40)).toBe('-25.0%');
  expect(fmtVarPct(30,-10,10)).toBe('+400.0%');
  expect(fmtVarPct(30,0,10)).toBe('N/A');
  expect(fmtVarPct(30,25,13)).toBe('—');
  expect(fmtVarPct(30,25,10,true)).toBe('—');
  const line={months:[0.01,-0.01,...Array<number>(10).fill(0)],annualTotal:0,pctOfSales:0};
  expect(hasSummary12Activity(line)).toBe(true);
  expect(hasSummary12Activity({...line,months:Array<number>(12).fill(0)})).toBe(false);
});
