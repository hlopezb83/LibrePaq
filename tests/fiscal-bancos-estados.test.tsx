import { expect, test } from 'bun:test';
import { render, screenState, bankProps } from './fiscal-bancos-render';
import { base, company, diot } from './fiscal-bancos-escenarios';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import { usePanelActivosFijos } from '../src/views/fiscal-bancos/ActivosFijosTab';
import { ActivosFijosContenido } from '../src/views/fiscal-bancos/ActivosFijosContenido';
import { usePanelConciliacion } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { ConciliacionContenido } from '../src/views/fiscal-bancos/ConciliacionContenido';
import { usePanelCartera } from '../src/views/fiscal-bancos/CxcCxpTab';
import { CarteraContenido } from '../src/views/fiscal-bancos/CarteraContenido';
import { useDeclaracionDiot } from '../src/views/fiscal-bancos/DiotDeclaracionTab';
import { DiotContenido } from '../src/views/fiscal-bancos/DiotContenido';
import { useCatalogoInpc } from '../src/views/fiscal-bancos/InpcCatalogModal';
import { InpcContenido } from '../src/views/fiscal-bancos/InpcContenido';
import { usePanelInventario } from '../src/views/fiscal-bancos/InventarioCostoTab';
import { InventarioCostoContenido } from '../src/views/fiscal-bancos/InventarioCostoContenido';
import { usePanelNomina } from '../src/views/fiscal-bancos/NominaImssTab';
import { NominaImssContenido } from '../src/views/fiscal-bancos/NominaImssContenido';
import { usePanelPadron } from '../src/views/fiscal-bancos/PadronProveedoresTab';
import { PadronProveedoresContenido } from '../src/views/fiscal-bancos/PadronProveedoresContenido';
import { usePanelDia17 } from '../src/views/fiscal-bancos/PapelDia17Tab';
import { PapelDia17Contenido } from '../src/views/fiscal-bancos/PapelDia17Contenido';
import { DiotExportacion } from '../src/views/fiscal-bancos/DiotExportacion';

const { companyId, year, period } = base;
const fiscalPeriod = {activeCompanyId:companyId,currentYear:year,currentPeriod:period};
const noop = () => {};

test('los errores y la carga en curso sustituyen los controles de activos', () => {
  const panel = screenState(() => usePanelActivosFijos(base));
  const failed = render(<ActivosFijosContenido {...panel} fa={{...panel.fa,isErrorAssets:true}}/>);
  const waiting = render(<ActivosFijosContenido {...panel} fa={{...panel.fa,loadingAssets:true}}/>);
  expect(failed).toContain('Error al cargar los activos fijos');
  expect(waiting).toContain('Calculando depreciación mensual');
  for(const html of [failed,waiting]) expect(html).not.toContain('Agregar Activo');
  const confirm = render(<ActivosFijosContenido {...panel} confirmDepPoliza/>);
  expect(confirm).toContain('Confirmación de póliza de depreciación');
  expect(confirm).toContain('171-01-001');
});

test('la selección bancaria distingue las dos etapas, importes iguales, sentidos mixtos y consulta bloqueada', () => {
  const panel = screenState(() => usePanelConciliacion(bankProps()));
  expect(render(<ConciliacionContenido {...panel} isErrorRecon />)).toContain('Error al cargar la conciliación bancaria');
  expect(render(<ConciliacionContenido {...panel} isLoadingRecon />)).toContain('Cargando estado de cuenta bancario');
  const line = SAMPLE_RECON.statementLines[0]!;
  const movement = SAMPLE_RECON.bookMovements[0]!;
  const selected = {...panel,selectedLine:line,selectedLines:[line],selectedLinesTotalCents:25000,highlightAmount:250};
  const both = {...selected,selectedBookMov:movement,selectedBookMovs:[movement],selectedBooksSum:250,manualDiff:0};
  expect(render(<ConciliacionContenido {...selected}/>)).toContain('Paso 1 de 2');
  expect(render(<ConciliacionContenido {...both}/>)).toContain('Conciliar Seleccionados');
  expect(render(<ConciliacionContenido {...both} hasMixedBankDirections/>)).toContain('No mezcles cargos y abonos bancarios');
  expect(render(<ConciliacionContenido {...both} isWriteLocked/>)).not.toContain('Conciliar Seleccionados');
});

test('la cartera permite exportar los pendientes y avisa cuando la consulta no está disponible', () => {
  const panel=screenState(() => usePanelCartera(fiscalPeriod));
  expect(render(<CarteraContenido {...panel} isError />)).toContain('Error al consultar antigüedad');
  expect(render(<CarteraContenido {...panel} isLoading />)).toContain('Calculando antigüedad');
  const items=[{cfdiId:'id',uuid:'a-1',direction:'EMITIDO' as const,rfc:company.rfc,nombre:company.name,serieFolio:'C01',
    fecha:'2025-10-31',moneda:'MXN',tipoCambio:1,totalOriginalMxn:100,totalPagadoMxn:50,saldoInsolutoMxn:50,
    daysPast:0,bucket:'0_30' as const,parcialidades:[]}];
  const visible={...panel,items,filteredItems:items,searchQuery:'C01'};
  const html=render(<CarteraContenido {...visible}/>);
  expect(html).toContain('Excel (.XLSX)');
  expect(html).toContain('50.00');
  expect(render(<CarteraContenido {...visible} filteredItems={[]}/>)).toContain('Sin comprobantes PPD');
});

test('la DIOT distingue una muestra del padrón completo y de una coincidencia en la lista', () => {
  const panel = screenState(() => useDeclaracionDiot({
    diotData:diot,isLoadingDiot:false,onExportDiotCsv:noop,onDownloadDiotTxt:noop,
  }));
  expect(render(<DiotContenido {...panel} isErrorDiot/>)).toContain('Error al generar la Declaración DIOT');
  expect(render(<DiotContenido {...panel} isLoadingDiot/>)).toContain('Calculando operaciones con terceros');
  const data={estado:panel, diotData:diot, mesName:'Octubre', db69BCount:50, hasRows:true, noRowsTitle:'Sin filas'};
  const clean=render(<DiotExportacion {...data} efosCount={0} isSampleOnly69B={false} isCloud69BVerified/>);
  expect(clean).toContain('0 EFOS 69-B');
  const flagged=render(<DiotExportacion {...data} efosCount={1} isSampleOnly69B={false} isCloud69BVerified/>);
  expect(flagged).toContain('Proveedor(es) en Lista 69-B');
  const sample=render(<DiotExportacion {...data} efosCount={0} isSampleOnly69B isCloud69BVerified={false}/>);
  expect(sample).toContain('Importar CSV 69-B');
  expect(sample).not.toContain('0 EFOS 69-B');
});

test('INPC requiere confirmación al borrar una captura o descartar cambios', () => {
  const panel=screenState(() => useCatalogoInpc({isOpen:true, companyId, activeYear:year, onClose:noop}));
  const entry={companyId,year,month:10,inpcValue:128.451};
  const draft={...panel,canManageInpc:true,customEntries:[entry],editValue:'128.501'};
  expect(render(<InpcContenido {...draft} />)).toContain('128.451');
  const html=render(<InpcContenido {...draft} confirmDeleteInpc={entry} confirmDiscard/>);
  expect(html).toContain('¿Eliminar Oct 2025?');
  expect(html).toContain('Descartar y cerrar');
});

test('inventario, nómina y padrón informan fallos y evitan mostrar resultados parciales', () => {
  const inventory = screenState(() => usePanelInventario(base));
  expect(render(<InventarioCostoContenido {...inventory} isError/>)).toContain('Error al cargar Inventarios');
  expect(render(<InventarioCostoContenido {...inventory} isLoading/>)).toContain('Calculando inventarios');
  const providers = screenState(() => usePanelPadron(base));
  expect(render(<PadronProveedoresContenido {...providers} isErrorTp/>)).toContain('Error al cargar el padrón');
  const payroll = screenState(() => usePanelNomina({...fiscalPeriod,company}));
  expect(render(<NominaImssContenido {...payroll} isErrCfdis/>)).toContain('Error al cargar datos de Nómina');
  expect(render(<NominaImssContenido {...payroll} loadingRep/>)).toContain('Consolidando CFDIs');
  const provision={stateCode:'JAL',stateName:'Jalisco',tasaIsnPct:3,baseGravableNomina:1000,isnEstatal:30,
    imssPatronal:42,rcv:10,infonavit:20,totalSuaPatronal:72,totalProvision:102,totalCargos:102,totalAbonos:102,
    isBalanced:true,polizaTipo:'DIARIO' as const,polizaConcept:'Provisión mensual',polizaMovements:[]};
  const html=render(<NominaImssContenido {...payroll} provision={provision} confirmPoliza/>);
  expect(html).toContain('Se generará una póliza de DIARIO');
  expect(html).toContain('102.00');
});

test('el día 17 se presentan las alertas fiscales antes de confirmar la provisión', () => {
  const panel=screenState(() => usePanelDia17({...base,onOpenDeliverable:noop}));
  expect(render(<PapelDia17Contenido {...panel} isErrorWp/>)).toContain('Error al calcular Papel de Trabajo');
  expect(render(<PapelDia17Contenido {...panel} loadingWp/>)).toContain('Calculando Papel de Trabajo');
  const workpaper={...panel.workpaper!,efos69bWarnings:Array.from({length:6},(_,i)=>({
    rfc:company.rfc,uuid:'proveedor-'+i,severity:'PRESUNTO',fecha:'2025-10-01',total:100,message:'Soporte '+i,
  })),resicoPmCapWarning:'Revisar monto anual'};
  const confirm={...panel,workpaper,unpostedPaidCfdisCount:2,confirmProvision:true};
  const html=render(<PapelDia17Contenido {...confirm}/>);
  expect(html).toContain('Confirmar póliza de provisión');
  expect(html).toContain('2 CFDI(s) pagado(s)');
  expect(html).toContain('Revisar monto anual');
  expect(html).not.toContain('Soporte 5');
  expect(render(<PapelDia17Contenido {...confirm} showAllEfos/>)).toContain('Soporte 5');
  expect(render(<PapelDia17Contenido {...confirm} isReadOnly/>)).not.toContain('Confirmar póliza de provisión');
});
