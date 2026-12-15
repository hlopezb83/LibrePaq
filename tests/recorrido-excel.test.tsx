import {expect,test} from 'bun:test';
import {exportBalanzaXlsx} from '../src/views/reportes/balanzaExcelExport';
import {exportDeclaracionAnualXlsx} from '../src/views/reportes/declaracionAnualExcelExport';
import {exportDeclaracionAnual605Excel} from '../src/views/reportes/declaracionAnual605Excel';
import {DeclaracionAnual605View} from '../src/views/reportes/DeclaracionAnual605View';
import {computeSueldos605AnnualSummary} from '../src/shared/engine/sueldos-605.engine';
import {
  exportDiarioGeneralXlsx,exportAuxiliaresRangeXlsx,buildAuxiliarAccountBlocks
} from '../src/views/reportes/auxiliaresDiarioExport';
import {reportData} from './reportes-escenarios';
import {company,fiscalClient} from './fiscal-bancos-escenarios';
import {makeCfdi} from './cfdi-escenarios';
import {render} from './fiscal-bancos-render';
import {workbook} from './recorrido-archivos';

const {common,annual,losses,polizas,current,bank}=reportData();
const period={...common,periodFrom:10,periodTo:10,dateFrom:'2026-10-01',dateTo:'2026-10-31',
  polizas:polizas.filter(p=>p.periodo===10)};

test('El diario muestra cargos y abonos iguales con centavos y protege referencias de fórmula',async()=>{
  const docs=period.polizas.map(p=>({...p,cfdiUuid:'UUID-DE-PRUEBA',
    movements:p.movements.map(m=>({...m,referencia:'=5+3'}))}));
  const x=await workbook(()=>exportDiarioGeneralXlsx({...period,polizas:docs}));
  expect(x.name).toBe('Diario_General_'+common.company.rfc+'_2026_P10-P10.xlsx');
  expect(x.meta).toContain('Diario General');
  const sheet=x.sheet();
  expect(sheet).toContain('2026-10-01 a 2026-10-31');
  expect(sheet).toContain('SUMAS IGUALES');
  expect(sheet.match(/<v>2360.27<\/v>/g)).toHaveLength(2);
  expect(sheet.match(/UUID-DE-PRUEBA/g)).toHaveLength(4);
  expect(sheet).not.toContain('<f>');
  expect(sheet).toMatch(/(?:'|&apos;|&#39;)=5\+3/);
});

test('El auxiliar bancario parte del mes previo y la balanza de afectables coincide al cierre',async()=>{
  const blocks=buildAuxiliarAccountBlocks({...period,accountsStart:current.trialBalance,
    onlyWithActivity:true,codeFrom:bank.code,codeTo:bank.code});
  const x=await workbook(()=>exportAuxiliaresRangeXlsx({...period,blocks}));
  expect(x.meta).toContain('Auxiliar de Movimientos');
  expect(x.sheet()).toContain('Subtotal '+bank.code);
  expect(x.sheet()).toContain('<v>401.05</v>');
  expect(x.sheet().match(/<v>1721.24<\/v>/g)).toHaveLength(2);
  const y=await workbook(()=>exportBalanzaXlsx({...common,trialBalance:current.trialBalance,
    options:{omitZeroAccounts:true,levelScope:'AFECTABLES'}}));
  expect(y.name).toBe('Balanza_'+common.company.rfc+'_2026_P10.xlsx');
  expect(y.result).toBe(3);
  expect(y.sheet()).toContain('Sin cuentas en $0.00');
  expect(y.sheet()).toContain('<v>1721.24</v>');
  expect(y.sheet()).toContain(bank.code);
});

test('La declaración anual separa remanentes vigentes de expirados y la base de cada régimen',async()=>{
  const x=await workbook(()=>exportDeclaracionAnualXlsx(annual,[...losses,{...losses[0]!,lossYear:2015}]));
  expect(x.name).toBe('Declaracion_Anual_'+common.company.rfc+'_2026.xlsx');
  expect(x.sheet()).toContain('Conciliación Contable-Fiscal');
  expect(x.sheet()).toContain('Vigente (8 años rest.)');
  expect(x.sheet()).toContain('Expirada');
  expect(x.sheet()).toContain('<v>169.88</v>');
  for(const tipoRegimenAnual of ['PF_ART152','PF_RESICO','PM_RESICO'] as const){
    const y=await workbook(()=>exportDeclaracionAnualXlsx({...annual,
      determination:{...annual.determination,tipoRegimenAnual,isrAnualCargoFavor:-97.18,isrAFavor:97.18}}));
    expect(y.sheet()).toContain('Saldo a Favor ISR');
    expect(y.sheet()).toContain('<v>97.18</v>');
    expect(y.sheet().includes('Deducciones Personales')).toBe(tipoRegimenAnual==='PF_ART152');
    expect(y.sheet().includes('CUCA / CUFIN')).toBe(tipoRegimenAnual==='PM_RESICO');
    expect(y.sheet().includes('Efectivamente Cobrados')).toBe(tipoRegimenAnual==='PM_RESICO');
  }
});

test('Los recibos 605 y las deducciones médicas llegan al papel de trabajo y las tres hojas',async()=>{
  const cfdis=[
    makeCfdi({tipoComprobante:'N',emisorNombre:'Patrón de prueba',
      xmlRaw:'<nomina:Percepciones TotalGravado="18500.87" TotalExento="500"/>'+
        '<nomina:Deduccion TipoDeduccion="002" Importe="1278.76"/>'}),
    makeCfdi({id:'medico',usoCfdi:'D01',formaPago:'03'}),
    makeCfdi({id:'efectivo',usoCfdi:'D01',formaPago:'01',total:500.21}),
    makeCfdi({id:'cancelado',tipoComprobante:'N',emisorNombre:'Patrón descartado',statusSat:'CANCELADO'})
  ];
  const q=fiscalClient();
  q.setQueryData(['cfdis',company.id],cfdis);
  const html=render(<DeclaracionAnual605View/>,false,q);
  expect(html).toContain('Régimen 605');
  expect(html).toContain('18,500.87');
  expect(html).toContain('D01');
  expect(html).toContain('500.21');
  const summary=computeSueldos605AnnualSummary({ejercicio:2025,cfdis});
  const x=await workbook(()=>exportDeclaracionAnual605Excel(company,summary));
  expect(x.name).toBe('Declaracion_Anual_605_AAA010101AAA_2025.xlsx');
  expect(x.sheet()).toContain('<v>-1278.76</v>');
  expect(x.sheet(2)).toContain('Patrón de prueba');
  expect(x.sheet(2)).not.toContain('Patrón descartado');
  expect(x.sheet(3)).toContain('<v>500.21</v>');
  expect(x.sheet(3)).toContain('<v>1160</v>');
});
